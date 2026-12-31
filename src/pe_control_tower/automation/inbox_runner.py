"""Job 5 (Control): Idempotent Multi-Fund Batch Inbox & Outbox Router."""

from __future__ import annotations

import json
import shutil
import uuid
from decimal import Decimal
from pathlib import Path
from typing import Any, Sequence

from pe_control_tower.agents.break_detective import investigate_fee_breaks
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.manifest import sha256_file
from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.core.pecheck_store import PeCheckStore
from pe_control_tower.fixtures.sec_cases import get_sec_fixture, list_sec_fixtures
from pe_control_tower.importers.excel_csv_importer import import_notice_file
from pe_control_tower.reporting.exception_report import (
    build_fee_exception_excel,
    build_fee_exception_pdf,
)
from pe_control_tower.schemas.fee_terms import FeeTermSheet
from pe_control_tower.schemas.verification import NoticeLineItem


_STOP_TOKENS = {"SYNTH", "FUND", "LP", "GP", "LLC", "INC", "NOTICE", "TEST", "Q1", "Q2", "Q3", "Q4"}


def _resolve_fund_for_notice(
    file_path: Path,
    items: list[NoticeLineItem],
    candidates: Sequence[FeeTermSheet],
) -> FeeTermSheet | None:
    """Match a notice file to a FeeTermSheet by fund_id, distinctive token, or partner overlap."""
    fname = file_path.stem.upper()
    for ts in candidates:
        if ts.fund_id.upper() in fname:
            return ts

    best_tok_ts: FeeTermSheet | None = None
    best_tok_score = 0
    for ts in candidates:
        tokens = [
            tok
            for tok in ts.fund_id.upper().replace("_", "-").split("-")
            if len(tok) >= 3 and tok not in _STOP_TOKENS and not tok.isdigit()
        ]
        hits = sum(1 for tok in tokens if tok in fname)
        if hits > best_tok_score:
            best_tok_score = hits
            best_tok_ts = ts
    if best_tok_ts is not None and best_tok_score > 0:
        return best_tok_ts

    notice_pids = {it.partner_id for it in items if it.partner_id}
    if not notice_pids:
        return None

    best_ts: FeeTermSheet | None = None
    best_score = 0.0
    for ts in candidates:
        ts_pids = {p.partner_id for p in ts.partners}
        if not ts_pids:
            continue
        inter = len(notice_pids & ts_pids)
        union = len(notice_pids | ts_pids)
        score = inter / union if union else 0.0
        if score > best_score:
            best_score = score
            best_ts = ts
    return best_ts if best_score >= 0.50 else None


def run_inbox_batch(
    inbox_files: Sequence[Path],
    store: PeCheckStore,
    outbox_dir: Path,
    *,
    force: bool = False,
    extra_term_sheets: Sequence[FeeTermSheet] = (),
) -> dict[str, Any]:
    """Process a batch of notice files with SHA-256 deduplication and quarantine routing."""
    outbox_dir = Path(outbox_dir)
    verified_dir = outbox_dir / "verified"
    exc_dir = outbox_dir / "exceptions"
    quarantine_dir = outbox_dir / "quarantine"
    for d in (verified_dir, exc_dir, quarantine_dir):
        d.mkdir(parents=True, exist_ok=True)

    saved_funds = [FeeTermSheet.model_validate(f["term_sheet"]) for f in store.list_funds()]
    bench_funds = [fx.term_sheet for fx in list_sec_fixtures()]
    candidates = list(extra_term_sheets) + saved_funds + bench_funds

    jobs: list[dict[str, Any]] = []
    counts = {"VERIFIED": 0, "EXCEPTIONS": 0, "QUARANTINED": 0, "SKIPPED_DUPLICATE": 0}
    variance_by_currency: dict[str, Decimal] = {}

    for fpath in inbox_files:
        p = Path(fpath)
        job_id = f"JOB-{uuid.uuid4().hex[:10]}"
        if not p.exists() or p.stat().st_size == 0:
            counts["QUARANTINED"] += 1
            jobs.append(
                {
                    "job_id": job_id,
                    "file_name": p.name,
                    "file_sha256": "",
                    "status": "QUARANTINED",
                    "reason": "Missing or empty file.",
                }
            )
            continue

        file_hash = sha256_file(p)
        if not force:
            prior = store.find_inbox_job_by_sha(file_hash)
            if prior is not None:
                counts["SKIPPED_DUPLICATE"] += 1
                dup_job = {
                    "job_id": job_id,
                    "file_sha256": file_hash,
                    "file_name": p.name,
                    "matched_fund_id": prior["matched_fund_id"],
                    "run_id": prior["run_id"],
                    "status": "SKIPPED_DUPLICATE",
                    "currency": prior["currency"],
                    "total_variance": prior["total_variance"],
                    "outbox_path": prior["outbox_path"],
                }
                store.save_inbox_job(dup_job)
                jobs.append(dup_job)
                continue

        try:
            imp = import_notice_file(p)
        except Exception as exc:
            q_dest = quarantine_dir / p.name
            shutil.copy2(p, q_dest)
            counts["QUARANTINED"] += 1
            q_job = {
                "job_id": job_id,
                "file_sha256": file_hash,
                "file_name": p.name,
                "matched_fund_id": "",
                "run_id": "",
                "status": "QUARANTINED",
                "currency": "USD",
                "total_variance": "0.00",
                "outbox_path": str(q_dest),
                "reason": f"Import error: {exc}",
            }
            store.save_inbox_job(q_job)
            jobs.append(q_job)
            continue

        if not imp.subtotal_tied or not imp.items:
            q_dest = quarantine_dir / p.name
            shutil.copy2(p, q_dest)
            counts["QUARANTINED"] += 1
            q_job = {
                "job_id": job_id,
                "file_sha256": file_hash,
                "file_name": p.name,
                "matched_fund_id": "",
                "run_id": "",
                "status": "QUARANTINED",
                "currency": "USD",
                "total_variance": "0.00",
                "outbox_path": str(q_dest),
                "reason": "Subtotal cross-foot failed or zero line items extracted.",
            }
            store.save_inbox_job(q_job)
            jobs.append(q_job)
            continue

        matched_ts = _resolve_fund_for_notice(p, imp.items, candidates)
        if matched_ts is None:
            q_dest = quarantine_dir / p.name
            shutil.copy2(p, q_dest)
            counts["QUARANTINED"] += 1
            q_job = {
                "job_id": job_id,
                "file_sha256": file_hash,
                "file_name": p.name,
                "matched_fund_id": "",
                "run_id": "",
                "status": "QUARANTINED",
                "currency": "USD",
                "total_variance": "0.00",
                "outbox_path": str(q_dest),
                "reason": "No matching Fund Term Sheet in .pecheck Fund Library.",
            }
            store.save_inbox_job(q_job)
            jobs.append(q_job)
            continue

        report = verify_fee_notice(matched_ts, imp.items, input_files=[p])
        hyps = investigate_fee_breaks(matched_ts, imp.items, report)
        store.save_fund(matched_ts)
        store.save_report(report, term_sheet=matched_ts)

        has_exc = report.disagreement_count > 0 or report.blocking_flag_count > 0
        target_root = (exc_dir if has_exc else verified_dir) / report.run_id
        target_root.mkdir(parents=True, exist_ok=True)
        build_fee_exception_excel(report, target_root / f"{report.run_id}_report.xlsx")
        build_fee_exception_pdf(report, target_root / f"{report.run_id}_report.pdf")

        status = "EXCEPTIONS" if has_exc else "VERIFIED"
        counts[status] += 1
        variance_by_currency[report.currency] = q_cents(
            variance_by_currency.get(report.currency, ZERO) + report.total_material_variance
        )

        webhook_payload = {
            "event": "caliper.batch.notice_processed",
            "status": status,
            "run_id": report.run_id,
            "fund_id": report.fund_id,
            "fund_name": report.fund_name,
            "currency": report.currency,
            "disagreements": report.disagreement_count,
            "blocking_flags": report.blocking_flag_count,
            "material_variance": str(report.total_material_variance),
            "top_explanation": hyps[0].title if hyps else "No disagreements",
            "manifest_sha256": report.manifest_sha256,
        }
        (target_root / "webhook_alert.json").write_text(
            json.dumps(webhook_payload, indent=2), encoding="utf-8"
        )

        job_rec = {
            "job_id": job_id,
            "file_sha256": file_hash,
            "file_name": p.name,
            "matched_fund_id": matched_ts.fund_id,
            "run_id": report.run_id,
            "status": status,
            "currency": report.currency,
            "total_variance": str(report.total_material_variance),
            "outbox_path": str(target_root),
            "webhook_payload": webhook_payload,
        }
        store.save_inbox_job(job_rec)
        jobs.append(job_rec)

    return {
        "processed_total": len(inbox_files),
        "counts": counts,
        "variance_by_currency": {k: str(v) for k, v in variance_by_currency.items()},
        "jobs": jobs,
    }
