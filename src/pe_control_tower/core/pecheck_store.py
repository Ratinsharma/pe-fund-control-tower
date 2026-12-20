"""Local SQLite `.pecheck` multi-quarter state store with PRAGMA user_version migrations."""

from __future__ import annotations

import json
import sqlite3
from decimal import Decimal
from pathlib import Path
from typing import Any

from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.schemas.fee_terms import FeeTermSheet
from pe_control_tower.schemas.verification import FeeVerificationReport


class PeCheckStore:
    """Persist funds, multi-quarter fee verification runs, and per-partner carryforwards."""

    SCHEMA_VERSION = 3

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_and_migrate()

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(str(self.db_path))

    def _init_and_migrate(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS fee_runs (
                    run_id TEXT PRIMARY KEY,
                    fund_id TEXT NOT NULL,
                    period_label TEXT NOT NULL,
                    currency TEXT NOT NULL DEFAULT 'USD',
                    perspective TEXT NOT NULL,
                    amendment_status TEXT NOT NULL,
                    items_checked INTEGER NOT NULL,
                    disagreement_count INTEGER NOT NULL,
                    total_reported TEXT NOT NULL,
                    total_expected TEXT NOT NULL,
                    total_material_variance TEXT NOT NULL,
                    manifest_sha256 TEXT NOT NULL,
                    report_json TEXT NOT NULL,
                    term_sheet_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS partner_carryforwards (
                    fund_id TEXT NOT NULL,
                    partner_id TEXT NOT NULL,
                    period_label TEXT NOT NULL,
                    carryforward_usd TEXT NOT NULL,
                    PRIMARY KEY (fund_id, partner_id, period_label)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS funds (
                    fund_id TEXT PRIMARY KEY,
                    fund_name TEXT NOT NULL,
                    currency TEXT NOT NULL DEFAULT 'USD',
                    term_sheet_json TEXT NOT NULL,
                    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
                """
            )
            # Idempotent migration for v0.2.0 .pecheck databases
            existing_cols = {
                row[1] for row in conn.execute("PRAGMA table_info(fee_runs)").fetchall()
            }
            if "currency" not in existing_cols:
                conn.execute(
                    "ALTER TABLE fee_runs ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD'"
                )
            if "term_sheet_json" not in existing_cols:
                conn.execute(
                    "ALTER TABLE fee_runs ADD COLUMN term_sheet_json TEXT NOT NULL DEFAULT '{}'"
                )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS inbox_jobs (
                    job_id TEXT PRIMARY KEY,
                    file_sha256 TEXT NOT NULL,
                    file_name TEXT NOT NULL,
                    matched_fund_id TEXT NOT NULL DEFAULT '',
                    run_id TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL,
                    currency TEXT NOT NULL DEFAULT 'USD',
                    total_variance TEXT NOT NULL DEFAULT '0.00',
                    outbox_path TEXT NOT NULL DEFAULT '',
                    webhook_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_inbox_sha256 ON inbox_jobs (file_sha256)"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS exception_signoffs (
                    signoff_id TEXT PRIMARY KEY,
                    run_id TEXT NOT NULL,
                    item_id TEXT NOT NULL,
                    fund_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    preparer TEXT NOT NULL,
                    reviewer TEXT NOT NULL,
                    note TEXT NOT NULL DEFAULT '',
                    signed_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS local_value_metrics (
                    metric_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_type TEXT NOT NULL,
                    fund_id TEXT NOT NULL DEFAULT '',
                    elapsed_seconds INTEGER NOT NULL,
                    manual_baseline_minutes INTEGER NOT NULL DEFAULT 0,
                    confirmed_breaks INTEGER NOT NULL DEFAULT 0,
                    recorded_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
                """
            )
            conn.execute(f"PRAGMA user_version = {self.SCHEMA_VERSION}")

    def schema_version(self) -> int:
        with self._connect() as conn:
            return int(conn.execute("PRAGMA user_version").fetchone()[0])

    # --- Funds CRUD ---
    def save_fund(self, terms: FeeTermSheet) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO funds (
                    fund_id, fund_name, currency, term_sheet_json, updated_at
                ) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
                """,
                (terms.fund_id, terms.fund_name, terms.currency, terms.model_dump_json()),
            )

    def list_funds(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT fund_id, fund_name, currency, term_sheet_json, updated_at
                FROM funds ORDER BY updated_at DESC
                """
            ).fetchall()
        return [
            {
                "fund_id": r[0],
                "fund_name": r[1],
                "currency": r[2],
                "term_sheet": json.loads(r[3]),
                "updated_at": r[4],
            }
            for r in rows
        ]

    def get_fund(self, fund_id: str) -> FeeTermSheet | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT term_sheet_json FROM funds WHERE fund_id = ?", (fund_id,)
            ).fetchone()
        return FeeTermSheet.model_validate_json(row[0]) if row else None

    def delete_fund(self, fund_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM funds WHERE fund_id = ?", (fund_id,))
            return cur.rowcount > 0

    # --- Reports & Carryforwards ---
    def save_report(
        self,
        report: FeeVerificationReport,
        term_sheet: FeeTermSheet | None = None,
    ) -> None:
        ts_json = term_sheet.model_dump_json() if term_sheet else "{}"
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO fee_runs (
                    run_id, fund_id, period_label, currency, perspective, amendment_status,
                    items_checked, disagreement_count, total_reported, total_expected,
                    total_material_variance, manifest_sha256, report_json, term_sheet_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    report.run_id,
                    report.fund_id,
                    report.period_label,
                    report.currency,
                    report.perspective,
                    report.amendment_status.value,
                    report.items_checked,
                    report.disagreement_count,
                    str(q_cents(report.total_reported)),
                    str(q_cents(report.total_expected)),
                    str(q_cents(report.total_material_variance)),
                    report.manifest_sha256,
                    report.model_dump_json(),
                    ts_json,
                ),
            )
            # Persist partner ending carryforwards for automatic QoQ rollover
            for item in report.items:
                if item.calculation_proof is not None:
                    conn.execute(
                        """
                        INSERT OR REPLACE INTO partner_carryforwards (
                            fund_id, partner_id, period_label, carryforward_usd
                        ) VALUES (?, ?, ?, ?)
                        """,
                        (
                            report.fund_id,
                            item.partner_id,
                            report.period_label,
                            str(q_cents(item.calculation_proof.carryforward_out)),
                        ),
                    )

    def get_report_record(
        self, run_id: str
    ) -> tuple[FeeVerificationReport, dict[str, Any] | None] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT report_json, term_sheet_json FROM fee_runs WHERE run_id = ?",
                (run_id,),
            ).fetchone()
        if not row:
            return None
        rep = FeeVerificationReport.model_validate_json(row[0])
        ts_raw = json.loads(row[1]) if row[1] and row[1] != "{}" else None
        return rep, ts_raw

    def save_carryforward(
        self,
        fund_id: str,
        partner_id: str,
        period_label: str,
        amount: Decimal,
    ) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO partner_carryforwards (
                    fund_id, partner_id, period_label, carryforward_usd
                ) VALUES (?, ?, ?, ?)
                """,
                (fund_id, partner_id, period_label, str(q_cents(amount))),
            )

    def get_carryforward(self, fund_id: str, partner_id: str, period_label: str) -> Decimal:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT carryforward_usd FROM partner_carryforwards
                WHERE fund_id = ? AND partner_id = ? AND period_label = ?
                """,
                (fund_id, partner_id, period_label),
            ).fetchone()
        return q_cents(Decimal(row[0])) if row else ZERO

    def list_runs(self, fund_id: str | None = None) -> list[dict[str, Any]]:
        with self._connect() as conn:
            if fund_id:
                rows = conn.execute(
                    """
                    SELECT run_id, fund_id, period_label, currency, disagreement_count,
                           total_material_variance, manifest_sha256, created_at
                    FROM fee_runs WHERE fund_id = ? ORDER BY created_at DESC, rowid DESC
                    """,
                    (fund_id,),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT run_id, fund_id, period_label, currency, disagreement_count,
                           total_material_variance, manifest_sha256, created_at
                    FROM fee_runs ORDER BY created_at DESC, rowid DESC
                    """
                ).fetchall()
        return [
            {
                "run_id": r[0],
                "fund_id": r[1],
                "period_label": r[2],
                "currency": r[3],
                "disagreement_count": r[4],
                "total_material_variance": r[5],
                "manifest_sha256": r[6],
                "created_at": r[7],
            }
            for r in rows
        ]

    def get_qoq_bridge(self, fund_id: str) -> dict[str, Any]:
        """Compute Quarter-over-Quarter variance & carryforward bridge for a fund."""
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT run_id, period_label, currency, total_reported, total_expected,
                       total_material_variance, disagreement_count
                FROM fee_runs WHERE fund_id = ? ORDER BY created_at ASC, rowid ASC
                """,
                (fund_id,),
            ).fetchall()
            cf_rows = conn.execute(
                """
                SELECT partner_id, period_label, carryforward_usd
                FROM partner_carryforwards WHERE fund_id = ?
                """,
                (fund_id,),
            ).fetchall()

        periods = [
            {
                "run_id": r[0],
                "period_label": r[1],
                "currency": r[2],
                "total_reported": r[3],
                "total_expected": r[4],
                "total_material_variance": r[5],
                "disagreement_count": r[6],
            }
            for r in rows
        ]
        delta_expected = "0.00"
        if len(periods) >= 2:
            prev_exp = Decimal(periods[-2]["total_expected"])
            curr_exp = Decimal(periods[-1]["total_expected"])
            delta_expected = str(q_cents(curr_exp - prev_exp))

        latest_cf: dict[str, str] = {}
        for pid, _, amt in cf_rows:
            latest_cf[pid] = amt

        return {
            "fund_id": fund_id,
            "period_count": len(periods),
            "periods": periods,
            "latest_expected_delta": delta_expected,
            "latest_partner_carryforwards": latest_cf,
        }

    def export_year_end_audit_pack(self, fund_id: str) -> dict[str, Any]:
        """Export full multi-quarter audit pack for a fund."""
        with self._connect() as conn:
            run_rows = conn.execute(
                "SELECT report_json FROM fee_runs WHERE fund_id = ? ORDER BY created_at ASC",
                (fund_id,),
            ).fetchall()
            cf_rows = conn.execute(
                "SELECT partner_id, period_label, carryforward_usd FROM partner_carryforwards WHERE fund_id = ?",
                (fund_id,),
            ).fetchall()
        return {
            "fund_id": fund_id,
            "run_count": len(run_rows),
            "runs": [json.loads(r[0]) for r in run_rows],
            "partner_carryforwards": [
                {"partner_id": c[0], "period_label": c[1], "carryforward_usd": c[2]}
                for c in cf_rows
            ],
        }

    def export_workspace_bundle(self) -> dict[str, Any]:
        """Export portable .pecheck JSON backup of all funds, runs, and carryforwards."""
        with self._connect() as conn:
            funds = conn.execute("SELECT term_sheet_json FROM funds").fetchall()
            runs = conn.execute(
                "SELECT report_json, term_sheet_json FROM fee_runs ORDER BY rowid ASC"
            ).fetchall()
            cfs = conn.execute(
                "SELECT fund_id, partner_id, period_label, carryforward_usd FROM partner_carryforwards"
            ).fetchall()
        return {
            "schema_version": self.SCHEMA_VERSION,
            "funds": [json.loads(f[0]) for f in funds],
            "runs": [
                {
                    "report": json.loads(r[0]),
                    "term_sheet": json.loads(r[1]) if r[1] and r[1] != "{}" else None,
                }
                for r in runs
            ],
            "carryforwards": [
                {
                    "fund_id": c[0],
                    "partner_id": c[1],
                    "period_label": c[2],
                    "carryforward_usd": c[3],
                }
                for c in cfs
            ],
        }

    def import_workspace_bundle(self, bundle: dict[str, Any]) -> dict[str, int]:
        """Restore a portable .pecheck JSON backup cleanly."""
        funds_imported = 0
        runs_imported = 0
        for f_raw in bundle.get("funds", []):
            self.save_fund(FeeTermSheet.model_validate(f_raw))
            funds_imported += 1
        for r_raw in bundle.get("runs", []):
            rep = FeeVerificationReport.model_validate(r_raw["report"])
            ts = (
                FeeTermSheet.model_validate(r_raw["term_sheet"])
                if r_raw.get("term_sheet")
                else None
            )
            self.save_report(rep, term_sheet=ts)
            runs_imported += 1
        for cf in bundle.get("carryforwards", []):
            self.save_carryforward(
                cf["fund_id"], cf["partner_id"], cf["period_label"], Decimal(cf["carryforward_usd"])
            )
        return {"funds_imported": funds_imported, "runs_imported": runs_imported}

    # --- Inbox Jobs (SHA-256 Deduplication) ---
    def find_inbox_job_by_sha(self, file_sha256: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT job_id, file_sha256, file_name, matched_fund_id, run_id, status, currency, total_variance, outbox_path
                FROM inbox_jobs WHERE file_sha256 = ? AND status != 'QUARANTINED'
                ORDER BY rowid DESC LIMIT 1
                """,
                (file_sha256,),
            ).fetchone()
        if not row:
            return None
        return {
            "job_id": row[0],
            "file_sha256": row[1],
            "file_name": row[2],
            "matched_fund_id": row[3],
            "run_id": row[4],
            "status": row[5],
            "currency": row[6],
            "total_variance": row[7],
            "outbox_path": row[8],
        }

    def save_inbox_job(self, job: dict[str, Any]) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO inbox_jobs (
                    job_id, file_sha256, file_name, matched_fund_id, run_id,
                    status, currency, total_variance, outbox_path, webhook_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    job["job_id"],
                    job["file_sha256"],
                    job["file_name"],
                    job.get("matched_fund_id", ""),
                    job.get("run_id", ""),
                    job["status"],
                    job.get("currency", "USD"),
                    str(q_cents(Decimal(str(job.get("total_variance", "0.00"))))),
                    job.get("outbox_path", ""),
                    json.dumps(job.get("webhook_payload", {})),
                ),
            )

    def list_inbox_jobs(self, limit: int = 50) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT job_id, file_sha256, file_name, matched_fund_id, run_id,
                       status, currency, total_variance, outbox_path, created_at
                FROM inbox_jobs ORDER BY rowid DESC LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [
            {
                "job_id": r[0],
                "file_sha256": r[1],
                "file_name": r[2],
                "matched_fund_id": r[3],
                "run_id": r[4],
                "status": r[5],
                "currency": r[6],
                "total_variance": r[7],
                "outbox_path": r[8],
                "created_at": r[9],
            }
            for r in rows
        ]

    # --- Four-Eyes Exception Register ---
    def record_exception_signoff(
        self,
        *,
        run_id: str,
        item_id: str,
        fund_id: str,
        status: str,
        preparer: str,
        reviewer: str,
        note: str = "",
    ) -> dict[str, str]:
        if not reviewer.strip():
            raise ValueError("Reviewer identifier is required for exception sign-off.")
        if reviewer.strip().lower() == preparer.strip().lower():
            raise ValueError(
                f"Four-eyes segregation violation: reviewer ({reviewer}) cannot equal preparer ({preparer})."
            )
        sid = f"SIG-{run_id}-{item_id}"
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO exception_signoffs (
                    signoff_id, run_id, item_id, fund_id, status, preparer, reviewer, note
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (sid, run_id, item_id, fund_id, status, preparer, reviewer, note),
            )
        return {
            "signoff_id": sid,
            "run_id": run_id,
            "item_id": item_id,
            "status": status,
            "preparer": preparer,
            "reviewer": reviewer,
        }

    def list_exception_signoffs(self) -> list[dict[str, str]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT signoff_id, run_id, item_id, fund_id, status, preparer, reviewer, note, signed_at
                FROM exception_signoffs ORDER BY rowid DESC LIMIT 100
                """
            ).fetchall()
        return [
            {
                "signoff_id": r[0],
                "run_id": r[1],
                "item_id": r[2],
                "fund_id": r[3],
                "status": r[4],
                "preparer": r[5],
                "reviewer": r[6],
                "note": r[7],
                "signed_at": r[8],
            }
            for r in rows
        ]

    # --- Opt-in Local Value Metrics ---
    def record_local_metric(
        self,
        *,
        event_type: str,
        fund_id: str,
        elapsed_seconds: int,
        manual_baseline_minutes: int = 45,
        confirmed_breaks: int = 0,
    ) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO local_value_metrics (
                    event_type, fund_id, elapsed_seconds, manual_baseline_minutes, confirmed_breaks
                ) VALUES (?, ?, ?, ?, ?)
                """,
                (event_type, fund_id, int(elapsed_seconds), int(manual_baseline_minutes), int(confirmed_breaks)),
            )

    def get_portfolio_rollup(self, available_cash: Decimal = ZERO) -> dict[str, Any]:
        """Aggregate lifetime fees, open disagreements, and Next-4Q liquidity across saved funds."""
        from pe_control_tower.core.forecast import (
            build_portfolio_liquidity_view,
            forecast_lifetime_fees,
            forecast_takahashi_alexander,
        )

        funds = self.list_funds()
        runs = self.list_runs()
        signoffs = {(s["run_id"], s["item_id"]): s for s in self.list_exception_signoffs()}

        total_fees_verified = ZERO
        total_open_variance = ZERO
        open_exceptions_count = 0
        for r in runs:
            rec = self.get_report_record(r["run_id"])
            if rec:
                rep, _ = rec
                total_fees_verified = q_cents(total_fees_verified + rep.total_reported)
                if r["disagreement_count"] > 0:
                    for it in rep.items:
                        if it.variance_bucket.value == "MATERIAL_DISAGREEMENT" and (r["run_id"], it.item_id) not in signoffs:
                            open_exceptions_count += 1
                            total_open_variance = q_cents(total_open_variance + (it.abs_variance or ZERO))

        cf_forecasts = []
        projected_remaining_fees = ZERO
        for f in funds:
            ts = FeeTermSheet.model_validate(f["term_sheet"])
            comm = sum((p.commitment_usd for p in ts.partners), ZERO)
            itd_c = sum((p.itd_contributions for p in ts.partners), ZERO)
            unfunded = q_cents(max(comm - itd_c, q_cents(comm * Decimal("0.45"))))
            nav_est = q_cents(comm * Decimal("0.60"))
            fee_fc = forecast_lifetime_fees(ts)
            projected_remaining_fees = q_cents(projected_remaining_fees + fee_fc.total_net_fees)
            cf_forecasts.append(
                forecast_takahashi_alexander(ts, starting_unfunded=unfunded, starting_nav=nav_est)
            )

        liq = build_portfolio_liquidity_view(cf_forecasts, available_cash=available_cash)
        return {
            "saved_funds_count": len(funds),
            "stored_runs_count": len(runs),
            "total_fees_checked": str(total_fees_verified),
            "projected_remaining_fees": str(projected_remaining_fees),
            "open_exceptions_count": open_exceptions_count,
            "open_exceptions_variance": str(total_open_variance),
            "liquidity": liq,
        }
