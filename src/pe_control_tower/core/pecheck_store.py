"""Local SQLite `.pecheck` multi-quarter state store (strict TEXT-only Decimal columns)."""

from __future__ import annotations

import json
import sqlite3
from decimal import Decimal
from pathlib import Path
from typing import Any

from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.schemas.verification import FeeVerificationReport


class PeCheckStore:
    """Persist multi-quarter fee verification runs and per-partner offset carryforwards."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(str(self.db_path))

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS fee_runs (
                    run_id TEXT PRIMARY KEY,
                    fund_id TEXT NOT NULL,
                    period_label TEXT NOT NULL,
                    perspective TEXT NOT NULL,
                    amendment_status TEXT NOT NULL,
                    items_checked INTEGER NOT NULL,
                    disagreement_count INTEGER NOT NULL,
                    total_reported TEXT NOT NULL,
                    total_expected TEXT NOT NULL,
                    total_material_variance TEXT NOT NULL,
                    manifest_sha256 TEXT NOT NULL,
                    report_json TEXT NOT NULL,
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

    def save_report(self, report: FeeVerificationReport) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO fee_runs (
                    run_id, fund_id, period_label, perspective, amendment_status,
                    items_checked, disagreement_count, total_reported, total_expected,
                    total_material_variance, manifest_sha256, report_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    report.run_id,
                    report.fund_id,
                    report.period_label,
                    report.perspective,
                    report.amendment_status.value,
                    report.items_checked,
                    report.disagreement_count,
                    str(q_cents(report.total_reported)),
                    str(q_cents(report.total_expected)),
                    str(q_cents(report.total_material_variance)),
                    report.manifest_sha256,
                    report.model_dump_json(),
                ),
            )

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
                    SELECT run_id, fund_id, period_label, disagreement_count,
                           total_material_variance, manifest_sha256
                    FROM fee_runs WHERE fund_id = ? ORDER BY created_at DESC
                    """,
                    (fund_id,),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT run_id, fund_id, period_label, disagreement_count,
                           total_material_variance, manifest_sha256
                    FROM fee_runs ORDER BY created_at DESC
                    """
                ).fetchall()
        return [
            {
                "run_id": r[0],
                "fund_id": r[1],
                "period_label": r[2],
                "disagreement_count": r[3],
                "total_material_variance": r[4],
                "manifest_sha256": r[5],
            }
            for r in rows
        ]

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
