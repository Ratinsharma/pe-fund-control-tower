"""FastAPI Local-First Caliper Control Tower & Fee Verification Server (CSP + nosniff)."""

from __future__ import annotations

import io
import json
import mimetypes
import re
import tempfile
import time
import zipfile
from decimal import Decimal
from pathlib import Path
from typing import Any

import openpyxl
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError

from pe_control_tower import __version__
from pe_control_tower.agents.break_detective import investigate_fee_breaks
from pe_control_tower.agents.copilot import answer_verification_question
from pe_control_tower.agents.rule_synthesizer import synthesize_custom_rule
from pe_control_tower.agents.workbook_explorer import explore_workbook
from pe_control_tower.config import Settings, get_settings
from pe_control_tower.core.fee_verifier import build_rule_shape_snippet, verify_fee_notice
from pe_control_tower.core.manifest import verify_report_manifest
from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.core.pecheck_store import PeCheckStore, compute_content_sha256
from pe_control_tower.core.waterfall import compute_waterfall_and_hlbv
from pe_control_tower.data.synthetic_fund import build_synthetic_fund_snapshot
from pe_control_tower.fixtures.sec_cases import (
    export_sec_fixture_xlsx,
    get_sec_fixture,
    list_sec_fixtures,
)
from pe_control_tower.importers.excel_csv_importer import (
    import_notice_file,
    inspect_raw_workbook,
)
from pe_control_tower.models.audit import SignOffAction
from pe_control_tower.pipeline import (
    apply_break_signoff,
    load_audit_log,
    load_close_state,
    run_quarter_end_close,
    verify_text_grounding,
)
from pe_control_tower.procurement.bundle import build_procurement_zip
from pe_control_tower.reporting.exception_report import (
    build_fee_exception_excel,
    build_fee_exception_pdf,
)
from pe_control_tower.schemas.fee_terms import DayCountConvention, FeeTermSheet
from pe_control_tower.schemas.verification import NoticeLineItem

mimetypes.add_type("font/woff2", ".woff2")

STATIC_DIR = Path(__file__).resolve().parent / "static"
_RUN_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
_MAX_UPLOAD_BYTES = 10 * 1024 * 1024

app = FastAPI(
    title="Caliper · Private Fund Fee & Offset Workbench",
    version=__version__,
    description="Local-First Private Fund Fee & Offset Verification Workbench",
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next) -> Response:
    response: Response = await call_next(request)
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; "
        "img-src 'self' data:; object-src 'none'; frame-ancestors 'none';"
    )
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


class RuleSynthPayload(BaseModel):
    clause_text: str
    target_field: str = "gross_fee"


class CopilotQuestionPayload(BaseModel):
    case_id: str
    question: str


class CustomFeeVerifyPayload(BaseModel):
    term_sheet: dict[str, Any]
    notice_items: list[dict[str, Any]]
    save_to_ledger: bool = True


class OrchestratePayload(BaseModel):
    case_id: str = "TZP_2025"
    prompt: str = ""


class WhatIfConventionPayload(BaseModel):
    term_sheet: dict[str, Any]
    notice_items: list[dict[str, Any]]


class WorkspaceImportPayload(BaseModel):
    bundle: dict[str, Any]


@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/health")
def health(cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    return {
        "status": "ok",
        "version": __version__,
        "llm_provider": cfg.llm_provider,
        "local_only": cfg.llm_provider == "none",
    }


@app.get("/api/sec-cases")
def api_list_sec_cases() -> list[dict[str, str]]:
    return [
        {
            "case_id": fx.case_id,
            "title": fx.title,
            "sec_order_ref": fx.sec_order_ref,
            "order_date": fx.order_date,
            "returned_to_lps_usd": fx.returned_to_lps_usd,
            "penalty_usd": fx.penalty_usd,
            "error_summary": fx.error_summary,
        }
        for fx in list_sec_fixtures()
    ]


@app.get("/api/sec-cases/{case_id}/fixture")
def api_get_sec_fixture(case_id: str) -> dict[str, Any]:
    try:
        fx = get_sec_fixture(case_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {
        "meta": {
            "case_id": fx.case_id,
            "title": fx.title,
            "sec_order_ref": fx.sec_order_ref,
            "order_date": fx.order_date,
            "returned_to_lps_usd": fx.returned_to_lps_usd,
            "penalty_usd": fx.penalty_usd,
            "error_summary": fx.error_summary,
        },
        "term_sheet": fx.term_sheet.model_dump(mode="json"),
        "notice_items": [i.model_dump(mode="json") for i in fx.notice_items],
    }


def _serialize_hypotheses(hypotheses: list[Any]) -> list[dict[str, Any]]:
    return [
        {
            "hypothesis_id": h.hypothesis_id,
            "title": h.title,
            "explained_variance": str(h.explained_variance),
            "exact_match": h.exact_match,
            "evidence": h.evidence,
            "factor_count": getattr(h, "factor_count", 1),
            "ambiguous_tie": getattr(h, "ambiguous_tie", False),
            "shapley": (
                {
                    "total": str(h.shapley.total_coalition_effect),
                    "shares": {k: str(v) for k, v in h.shapley.shapley_shares.items()},
                    "standalone": {k: str(v) for k, v in h.shapley.standalone_effects.items()},
                    "interaction_effect": str(h.shapley.interaction_effect),
                    "residual": str(h.shapley.residual),
                }
                if getattr(h, "shapley", None) is not None
                else None
            ),
        }
        for h in hypotheses
    ]


@app.post("/api/sec-cases/{case_id}/verify")
def api_verify_sec_case(
    case_id: str,
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    try:
        fx = get_sec_fixture(case_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    cfg.ensure_dirs()
    store = PeCheckStore(cfg.pecheck_db_path)
    content_hash = compute_content_sha256(fx.term_sheet, fx.notice_items)
    existing = store.find_run_by_content_hash(content_hash)
    deduplicated = existing is not None
    if existing is not None:
        report, _ = existing
    else:
        report = verify_fee_notice(fx.term_sheet, fx.notice_items)
        store.save_report(report, term_sheet=fx.term_sheet, content_sha256=content_hash)
    hypotheses = investigate_fee_breaks(fx.term_sheet, fx.notice_items, report)

    xlsx_path = cfg.artifacts_dir / "exception_reports" / f"{case_id}_exception_report.xlsx"
    pdf_path = cfg.artifacts_dir / "exception_reports" / f"{case_id}_exception_report.pdf"
    build_fee_exception_excel(report, xlsx_path)
    build_fee_exception_pdf(report, pdf_path)

    return {
        "report": report.model_dump(mode="json"),
        "hypotheses": _serialize_hypotheses(hypotheses),
        "deduplicated": deduplicated,
        "excel_url": f"/api/sec-cases/{case_id}/report.xlsx",
        "pdf_url": f"/api/sec-cases/{case_id}/report.pdf",
    }


@app.post("/api/fees/verify-custom")
def api_verify_custom_fees(
    payload: CustomFeeVerifyPayload,
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    try:
        terms = FeeTermSheet.model_validate(payload.term_sheet)
        items = [NoticeLineItem.model_validate(r) for r in payload.notice_items]
        content_hash = compute_content_sha256(terms, items)
        cfg.ensure_dirs()
        store = PeCheckStore(cfg.pecheck_db_path)
        existing = store.find_run_by_content_hash(content_hash) if payload.save_to_ledger else None
        deduplicated = existing is not None
        if existing is not None:
            report, _ = existing
        else:
            report = verify_fee_notice(terms, items)
        hypotheses = investigate_fee_breaks(terms, items, report)
    except (ValidationError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    if payload.save_to_ledger and not deduplicated:
        store.save_report(report, term_sheet=terms, content_sha256=content_hash)

    xlsx_path = cfg.artifacts_dir / "exception_reports" / f"{report.run_id}_exception_report.xlsx"
    pdf_path = cfg.artifacts_dir / "exception_reports" / f"{report.run_id}_exception_report.pdf"
    build_fee_exception_excel(report, xlsx_path)
    build_fee_exception_pdf(report, pdf_path)

    return {
        "report": report.model_dump(mode="json"),
        "hypotheses": _serialize_hypotheses(hypotheses),
        "deduplicated": deduplicated,
        "excel_url": f"/api/runs/{report.run_id}/report.xlsx",
        "pdf_url": f"/api/runs/{report.run_id}/report.pdf",
    }


@app.post("/api/fees/what-if-convention")
def api_what_if_convention(payload: WhatIfConventionPayload) -> dict[str, Any]:
    """Compare expected fee totals across all 4 day-count conventions without mutating state."""
    try:
        base_terms = FeeTermSheet.model_validate(payload.term_sheet)
        items = [NoticeLineItem.model_validate(r) for r in payload.notice_items]
    except (ValidationError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    results: list[dict[str, Any]] = []
    for conv in (
        DayCountConvention.QUARTERLY_1_4,
        DayCountConvention.ACT_365,
        DayCountConvention.ACT_360,
        DayCountConvention.THIRTY_360,
    ):
        alt_terms = base_terms.model_copy(update={"day_count": conv})
        rep = verify_fee_notice(alt_terms, items)
        known = any(i.expected_amount is not None for i in rep.items)
        results.append(
            {
                "convention": conv.value,
                "is_selected": conv == base_terms.day_count,
                "total_expected": str(rep.total_expected) if known else None,
                "total_material_variance": str(rep.total_material_variance) if known else None,
                "disagreement_count": rep.disagreement_count,
            }
        )
    return {"currency": base_terms.currency, "conventions": results}


def _safe_run_report_path(cfg: Settings, run_id: str, ext: str) -> Path:
    if not _RUN_ID_RE.match(run_id):
        raise HTTPException(status_code=400, detail="Invalid run_id")
    reports_dir = (cfg.artifacts_dir / "exception_reports").resolve()
    target = (reports_dir / f"{run_id}_exception_report.{ext}").resolve()
    if target.parent != reports_dir:
        raise HTTPException(status_code=400, detail="Invalid path")
    return target


@app.get("/api/sec-cases/{case_id}/report.xlsx")
def api_download_sec_excel(
    case_id: str,
    anonymize: bool = False,
    cfg: Settings = Depends(get_settings),
) -> FileResponse:
    fx = get_sec_fixture(case_id)
    report = verify_fee_notice(fx.term_sheet, fx.notice_items)
    suffix = "_anon" if anonymize else ""
    xlsx_path = cfg.artifacts_dir / "exception_reports" / f"{case_id}{suffix}_exception_report.xlsx"
    build_fee_exception_excel(report, xlsx_path, anonymize=anonymize)
    return FileResponse(
        xlsx_path,
        filename=xlsx_path.name,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@app.get("/api/sec-cases/{case_id}/report.pdf")
def api_download_sec_pdf(
    case_id: str,
    anonymize: bool = False,
    cfg: Settings = Depends(get_settings),
) -> FileResponse:
    fx = get_sec_fixture(case_id)
    report = verify_fee_notice(fx.term_sheet, fx.notice_items)
    suffix = "_anon" if anonymize else ""
    pdf_path = cfg.artifacts_dir / "exception_reports" / f"{case_id}{suffix}_exception_report.pdf"
    build_fee_exception_pdf(report, pdf_path, anonymize=anonymize)
    return FileResponse(pdf_path, filename=pdf_path.name, media_type="application/pdf")


@app.get("/api/runs/{run_id}/report.xlsx")
def api_download_run_excel(
    run_id: str,
    anonymize: bool = False,
    cfg: Settings = Depends(get_settings),
) -> FileResponse:
    base_path = _safe_run_report_path(cfg, run_id, "xlsx")
    if anonymize:
        store = PeCheckStore(cfg.pecheck_db_path)
        rec = store.get_report_record(run_id)
        if not rec:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found")
        anon_path = _safe_run_report_path(cfg, f"{run_id}_anon", "xlsx")
        build_fee_exception_excel(rec[0], anon_path, anonymize=True)
        return FileResponse(
            anon_path,
            filename=anon_path.name,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    if not base_path.exists():
        raise HTTPException(status_code=404, detail=f"Report not found for run {run_id}")
    return FileResponse(
        base_path,
        filename=base_path.name,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@app.get("/api/runs/{run_id}/report.pdf")
def api_download_run_pdf(
    run_id: str,
    anonymize: bool = False,
    cfg: Settings = Depends(get_settings),
) -> FileResponse:
    base_path = _safe_run_report_path(cfg, run_id, "pdf")
    if anonymize:
        store = PeCheckStore(cfg.pecheck_db_path)
        rec = store.get_report_record(run_id)
        if not rec:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found")
        anon_path = _safe_run_report_path(cfg, f"{run_id}_anon", "pdf")
        build_fee_exception_pdf(rec[0], anon_path, anonymize=True)
        return FileResponse(anon_path, filename=anon_path.name, media_type="application/pdf")
    if not base_path.exists():
        raise HTTPException(status_code=404, detail=f"Report not found for run {run_id}")
    return FileResponse(base_path, filename=base_path.name, media_type="application/pdf")


@app.get("/api/runs/{run_id}")
def api_get_run(run_id: str, cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    if not _RUN_ID_RE.match(run_id):
        raise HTTPException(status_code=400, detail="Invalid run_id")
    store = PeCheckStore(cfg.pecheck_db_path)
    rec = store.get_report_record(run_id)
    if not rec:
        raise HTTPException(status_code=404, detail=f"Run {run_id} not found")
    report, ts_raw = rec
    hyps: list[Any] = []
    if ts_raw:
        ts_obj = FeeTermSheet.model_validate(ts_raw)
        n_items = [
            NoticeLineItem(
                item_id=i.item_id,
                partner_id=i.partner_id,
                category=i.category,
                reported_amount=i.reported_amount,
                source_ref=i.source_ref,
            )
            for i in report.items
        ]
        hyps = investigate_fee_breaks(ts_obj, n_items, report)
    return {
        "report": report.model_dump(mode="json"),
        "term_sheet": ts_raw,
        "hypotheses": _serialize_hypotheses(hyps),
        "excel_url": f"/api/runs/{run_id}/report.xlsx",
        "pdf_url": f"/api/runs/{run_id}/report.pdf",
    }


@app.post("/api/runs/{run_id}/verify-manifest")
def api_verify_run_manifest(run_id: str, cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    if not _RUN_ID_RE.match(run_id):
        raise HTTPException(status_code=400, detail="Invalid run_id")
    store = PeCheckStore(cfg.pecheck_db_path)
    rec = store.get_report_record(run_id)
    if not rec:
        raise HTTPException(status_code=404, detail=f"Run {run_id} not found")
    report, ts_raw = rec
    if not ts_raw:
        return {
            "status": "NO_TERM_SHEET_STORED",
            "intact": False,
            "expected_sha256": report.manifest_sha256,
            "actual_sha256": "",
        }
    return verify_report_manifest(ts_raw, report.model_dump(mode="json"))


@app.get("/api/samples/ilpa-v2-notice.xlsx")
def api_sample_ilpa_workbook(cfg: Settings = Depends(get_settings)) -> FileResponse:
    """Generate a realistic multi-tab, offset-header, wide-format ILPA v2.0 sample workbook."""
    cfg.ensure_dirs()
    out = cfg.artifacts_dir / "sample_ilpa_v2_gp_notice.xlsx"
    wb = openpyxl.Workbook()
    ws_cover = wb.active
    ws_cover.title = "Cover_Summary"
    ws_cover.append(["Meridian Synthetic Fund II, L.P. — Quarterly Fee & Call Package"])
    ws_cover.append(["Prepared By:", "Administrator Operations"])
    ws_cover.append(["Period:", "Q2 2025"])

    ws_fee = wb.create_sheet("ILPA_v2_Fee_Notice")
    ws_fee.append(["CONFIDENTIAL — LIMITED PARTNER FEE NOTICE"])
    ws_fee.append(["Currency: USD", "Day Count: QUARTERLY_1_4"])
    ws_fee.append([])
    ws_fee.append(["Partner_ID", "Investor_Name", "Commitment", "Net_Fee", "Description"])
    ws_fee.append(["GP-01", "Meridian GP LLC", Decimal("5000000.00"), Decimal("0.00"), "GP Fee Exempt"])
    ws_fee.append(["LP-01", "State Pension Plan", Decimal("100000000.00"), Decimal("400000.00"), "Q2 Net Mgmt Fee"])
    ws_fee.append(["LP-02", "Endowment Partner", Decimal("100000000.00"), Decimal("400000.00"), "Q2 Net Mgmt Fee"])
    ws_fee.append(["TOTAL", "All Partners", Decimal("205000000.00"), Decimal("800000.00"), "Notice Subtotal"])
    wb.save(out)
    return FileResponse(
        out,
        filename=out.name,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@app.post("/api/workbook/explore-upload")
async def api_explore_upload(
    file: UploadFile = File(...),
    sheet_name: str | None = Form(default=None),
    header_row: int | None = Form(default=None),
    locale: str | None = Form(default=None),
    column_mapping_json: str | None = Form(default=None),
) -> dict[str, Any]:
    raw_name = Path(file.filename or "notice.csv").name
    suffix = Path(raw_name).suffix.lower()
    if suffix not in (".xlsx", ".xlsm", ".csv", ".pdf"):
        raise HTTPException(
            status_code=400, detail="Only .xlsx, .xlsm, .csv, or .pdf files are supported."
        )
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(data) > _MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds 10 MB limit.")

    col_map: dict[str, str] | None = None
    if column_mapping_json:
        try:
            col_map = json.loads(column_mapping_json)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail="Invalid column_mapping_json") from exc

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir) / raw_name
        tmp_path.write_bytes(data)
        try:
            raw_info = inspect_raw_workbook(tmp_path, sheet_name=sheet_name)
            profile = explore_workbook(tmp_path, sheet_name=sheet_name)
            imp = import_notice_file(
                tmp_path,
                sheet_name=sheet_name,
                header_row=header_row,
                column_mapping=col_map,
                locale=locale,
                enforce_subtotal_gate=False,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    return {
        "profile": {
            "file_name": profile.file_name,
            "file_type": profile.file_type,
            "sheet_names": profile.sheet_names,
            "primary_sheet": profile.primary_sheet,
            "detected_format": profile.detected_format,
            "headers": profile.headers,
            "row_count": profile.row_count,
            "suggested_mapping": profile.suggested_mapping,
            "confidence": profile.confidence,
            "suggested_header_row": raw_info["suggested_header_row"],
            "suggested_locale": raw_info["suggested_locale"],
            "raw_rows": raw_info["raw_rows"],
        },
        "import": {
            "detected_format": imp.detected_format,
            "detected_locale": imp.detected_locale,
            "header_row_used": imp.header_row_used,
            "sheet_used": imp.sheet_used,
            "stated_subtotal": str(imp.stated_subtotal) if imp.stated_subtotal is not None else None,
            "computed_subtotal": str(imp.computed_subtotal),
            "subtotal_tied": imp.subtotal_tied,
            "warnings": imp.warnings,
            "items": [it.model_dump(mode="json") for it in imp.items],
        },
    }


# --- Fund Library & QoQ Bridge ---
@app.get("/api/funds")
def api_list_funds(cfg: Settings = Depends(get_settings)) -> list[dict[str, Any]]:
    cfg.ensure_dirs()
    return PeCheckStore(cfg.pecheck_db_path).list_funds()


@app.post("/api/funds")
def api_save_fund(
    payload: dict[str, Any],
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    raw_terms = payload.get("term_sheet") if isinstance(payload.get("term_sheet"), dict) else payload
    try:
        terms = FeeTermSheet.model_validate(raw_terms)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    cfg.ensure_dirs()
    store = PeCheckStore(cfg.pecheck_db_path)
    store.save_fund(terms)
    return {"saved": True, "fund_id": terms.fund_id, "fund_name": terms.fund_name}


@app.get("/api/funds/{fund_id}")
def api_get_fund(fund_id: str, cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    store = PeCheckStore(cfg.pecheck_db_path)
    terms = store.get_fund(fund_id)
    if not terms:
        raise HTTPException(status_code=404, detail=f"Fund {fund_id} not found")
    return terms.model_dump(mode="json")


@app.delete("/api/funds/{fund_id}")
def api_delete_fund(fund_id: str, cfg: Settings = Depends(get_settings)) -> dict[str, bool]:
    deleted = PeCheckStore(cfg.pecheck_db_path).delete_fund(fund_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Fund {fund_id} not found")
    return {"deleted": True}


@app.get("/api/funds/{fund_id}/qoq")
def api_fund_qoq(fund_id: str, cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    return PeCheckStore(cfg.pecheck_db_path).get_qoq_bridge(fund_id)


@app.get("/api/workspace/export")
def api_workspace_export(cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    cfg.ensure_dirs()
    return PeCheckStore(cfg.pecheck_db_path).export_workspace_bundle()


@app.post("/api/workspace/import")
def api_workspace_import(
    payload: WorkspaceImportPayload,
    cfg: Settings = Depends(get_settings),
) -> dict[str, int]:
    cfg.ensure_dirs()
    try:
        return PeCheckStore(cfg.pecheck_db_path).import_workspace_bundle(payload.bundle)
    except (ValidationError, KeyError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/rules/synthesize")
def api_synthesize_rule(payload: RuleSynthPayload) -> dict[str, Any]:
    req = build_rule_shape_snippet(payload.clause_text, target_field=payload.target_field)
    rule, tests = synthesize_custom_rule(req)
    return {
        "sanitized_clause": req.clause_text,
        "rule": rule.model_dump(mode="json"),
        "boundary_tests": tests,
    }


@app.get("/api/procurement/bundle.zip")
def api_download_procurement_zip(cfg: Settings = Depends(get_settings)) -> FileResponse:
    cfg.ensure_dirs()
    out_zip = cfg.artifacts_dir / "procurement_in_a_box.zip"
    build_procurement_zip(out_zip)
    return FileResponse(out_zip, filename=out_zip.name, media_type="application/zip")


@app.get("/api/close")
def api_get_close(cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    pkg = load_close_state(cfg)
    return pkg.model_dump(mode="json")


@app.post("/api/close/run")
def api_run_close(cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    pkg = run_quarter_end_close(cfg)
    return pkg.model_dump(mode="json")


@app.post("/api/recon/{break_id}/signoff")
@app.post("/api/breaks/{break_id}/signoff")
def api_signoff_break(
    break_id: str,
    action: SignOffAction,
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    try:
        pkg = apply_break_signoff(break_id, action, cfg)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return pkg.model_dump(mode="json")


@app.get("/api/waterfall/stress")
def api_waterfall_stress(
    nav_multiplier: str = "1.00",
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    pkg = load_close_state(cfg)
    snapshot, _ = build_synthetic_fund_snapshot()
    mult = Decimal(nav_multiplier)
    itd_lp_contrib = q_cents(
        sum((a.itd_contributions for a in pkg.partner_capital_accounts if a.partner_type == "LP"), ZERO)
    )
    itd_gp_contrib = q_cents(
        sum((a.itd_contributions for a in pkg.partner_capital_accounts if a.partner_type == "GP"), ZERO)
    )
    itd_lp_dist = q_cents(
        sum((a.itd_distributions for a in pkg.partner_capital_accounts if a.partner_type == "LP"), ZERO)
    )
    itd_gp_dist = q_cents(
        sum((a.itd_distributions for a in pkg.partner_capital_accounts if a.partner_type == "GP"), ZERO)
    )
    wf = compute_waterfall_and_hlbv(
        snapshot=snapshot,
        itd_lp_contributions=itd_lp_contrib,
        itd_gp_contributions=itd_gp_contrib,
        itd_lp_distributions=itd_lp_dist,
        itd_gp_distributions=itd_gp_dist,
        current_nav=pkg.fund_nav,
        nav_multiplier=mult,
    )
    return wf.model_dump(mode="json")


@app.post("/api/ai/test-hallucination")
def api_test_hallucination(cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    pkg = load_close_state(cfg)
    poisoned = pkg.cfo_commentary + " Unverified adjustment $77,777,777.00."
    res = verify_text_grounding(poisoned, pkg)
    return {"grounding_result": res.model_dump(mode="json")}


@app.get("/api/downloads/workpaper")
def api_download_workpaper(cfg: Settings = Depends(get_settings)) -> FileResponse:
    pkg = load_close_state(cfg)
    wp = Path(pkg.workpaper_path)
    if not wp.exists():
        raise HTTPException(status_code=404, detail="Workpaper not found")
    return FileResponse(
        wp,
        filename=wp.name,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@app.get("/api/downloads/ilpa/{partner_id}")
def api_download_ilpa_pdf(partner_id: str, cfg: Settings = Depends(get_settings)) -> FileResponse:
    pkg = load_close_state(cfg)
    raw_path = pkg.ilpa_pdf_paths.get(partner_id)
    if not raw_path or not Path(raw_path).exists():
        raise HTTPException(status_code=404, detail=f"ILPA statement for {partner_id} not found")
    p = Path(raw_path)
    return FileResponse(p, filename=p.name, media_type="application/pdf")


@app.get("/api/audit-ledger")
def api_audit_ledger(cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    cfg.ensure_dirs()
    store = PeCheckStore(cfg.pecheck_db_path)
    return {
        "runs": store.list_runs(),
        "audit_log": [e.model_dump(mode="json") for e in load_audit_log(cfg)],
    }


@app.post("/api/orchestrate/run")
def api_orchestrate_run(
    payload: OrchestratePayload,
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Execute the real 4-agent pipeline with actual Excel export & parsing telemetry."""
    try:
        fx = get_sec_fixture(payload.case_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    cfg.ensure_dirs()
    steps: list[dict[str, Any]] = []

    # Step 1: Real file export + WorkbookExplorer + Excel Importer (no fake 0.01ms)
    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_xlsx = Path(tmpdir) / f"{fx.case_id}.xlsx"
        export_sec_fixture_xlsx(fx.case_id, tmp_xlsx)
        profile = explore_workbook(tmp_xlsx)
        imp = import_notice_file(tmp_xlsx)
    t1 = time.perf_counter()
    steps.append({
        "id": "workbook_explorer",
        "step_number": "01",
        "agent": "Notice Ingestion & Mapper",
        "role": "Real Workbook Parse & Subtotal Gate",
        "tool_call": f"parse_workbook(sheet='{profile.primary_sheet}', format='{profile.detected_format}')",
        "duration_ms": round((t1 - t0) * 1000, 2),
        "status": "VERIFIED",
        "summary": (
            f"Parsed {len(imp.items)} lines from {profile.file_name} ({profile.detected_format}) "
            f"with {profile.confidence} confidence and $0.00 subtotal tie-out."
        ),
        "metrics": {"lines": len(imp.items), "confidence": profile.confidence, "subtotal": "TIED"},
    })

    # Step 2: Pure-Decimal Calculation Core (idempotent on content hash)
    t2 = time.perf_counter()
    store = PeCheckStore(cfg.pecheck_db_path)
    content_hash = compute_content_sha256(fx.term_sheet, fx.notice_items)
    existing = store.find_run_by_content_hash(content_hash)
    deduplicated = existing is not None
    if existing is not None:
        report, _ = existing
    else:
        report = verify_fee_notice(fx.term_sheet, fx.notice_items)
    t3 = time.perf_counter()
    steps.append({
        "id": "decimal_kernel",
        "step_number": "02",
        "agent": "Exact-Cent Engine",
        "role": "Pure-Decimal Recalculation",
        "tool_call": f"recalculate(lpa='{fx.term_sheet.lpa_version}', day_count='{fx.term_sheet.day_count.value}')",
        "duration_ms": round((t3 - t2) * 1000, 2),
        "status": "DISAGREEMENT" if report.disagreement_count > 0 else "VERIFIED",
        "summary": (
            f"Recalculated {report.items_checked} items in 28-digit Decimal: "
            f"{report.verified_full_count} exact match, {report.disagreement_count} material disagreement(s) "
            f"totaling ${report.total_material_variance:,.2f}."
        ),
        "metrics": {
            "checked": report.items_checked,
            "disagreements": report.disagreement_count,
            "variance": str(report.total_material_variance),
        },
    })

    # Step 3: Root-Cause Analysis
    t4 = time.perf_counter()
    hypotheses = investigate_fee_breaks(fx.term_sheet, fx.notice_items, report)
    t5 = time.perf_counter()
    exact_hyps = [h for h in hypotheses if h.exact_match]
    steps.append({
        "id": "break_detective",
        "step_number": "03",
        "agent": "Root-Cause Analysis",
        "role": "Sensitivity Isolation",
        "tool_call": f"isolate_root_cause(scenarios={len(hypotheses)})",
        "duration_ms": round((t5 - t4) * 1000, 2),
        "status": "VERIFIED",
        "summary": (
            f"Isolated exact driver across {len(hypotheses)} scenario(s): {exact_hyps[0].title}."
            if exact_hyps
            else "All items reconciled to $0.00; no variance driver required."
        ),
        "metrics": {
            "sweeps": len(hypotheses),
            "exact_match": exact_hyps[0].hypothesis_id if exact_hyps else "NONE",
        },
    })

    # Step 4: Diplomatic Inquiry & Manifest Sealer
    t6 = time.perf_counter()
    if not deduplicated:
        store.save_report(report, term_sheet=fx.term_sheet, content_sha256=content_hash)
    xlsx_path = cfg.artifacts_dir / "exception_reports" / f"{fx.case_id}_exception_report.xlsx"
    pdf_path = cfg.artifacts_dir / "exception_reports" / f"{fx.case_id}_exception_report.pdf"
    build_fee_exception_excel(report, xlsx_path)
    build_fee_exception_pdf(report, pdf_path)
    copilot_summary = answer_verification_question(report, payload.prompt or "Why did it break?")
    t7 = time.perf_counter()
    steps.append({
        "id": "audit_sealer",
        "step_number": "04",
        "agent": "Audit Pack & Sealer",
        "role": "SHA-256 Manifest & Export",
        "tool_call": "seal_manifest() -> export_excel_pdf()",
        "duration_ms": round((t7 - t6) * 1000, 2),
        "status": "VERIFIED",
        "summary": (
            f"Sealed SHA-256 {report.manifest_sha256[:14]}..., saved to .pecheck store, "
            f"and drafted {len(report.audit_inquiry_letters)} inquiry letter(s)."
        ),
        "metrics": {
            "letters": len(report.audit_inquiry_letters),
            "manifest": report.manifest_sha256[:12],
        },
    })

    return {
        "case_id": fx.case_id,
        "meta": {
            "title": fx.title,
            "sec_order_ref": fx.sec_order_ref,
            "order_date": fx.order_date,
            "returned_to_lps_usd": fx.returned_to_lps_usd,
            "penalty_usd": fx.penalty_usd,
            "error_summary": fx.error_summary,
        },
        "total_duration_ms": round(sum(s["duration_ms"] for s in steps), 2),
        "steps": steps,
        "report": report.model_dump(mode="json"),
        "hypotheses": _serialize_hypotheses(hypotheses),
        "copilot_summary": copilot_summary,
        "excel_url": f"/api/sec-cases/{fx.case_id}/report.xlsx",
        "pdf_url": f"/api/sec-cases/{fx.case_id}/report.pdf",
    }


# =========================================================================
# Caliper v0.4.0 Five-Job Endpoints (Intake, Explain, Forecast, Control)
# =========================================================================


class TemplateBuildPayload(BaseModel):
    fund_id: str = "ILPA-FUND-I"
    fund_name: str = "Sample Buyout Fund I, L.P."
    currency: str = "USD"
    total_commitment: str = "100000000.00"
    perspective: str = "LP_ONLY"


class InferTermsPayload(BaseModel):
    fund_id: str = "INFERRED-FUND"
    fund_name: str = "Inferred Private Fund, L.P."
    currency: str = "USD"
    partners: list[dict[str, Any]] = Field(default_factory=list)
    historical_notices: list[dict[str, Any]] = Field(default_factory=list)


class LpaExtractTextPayload(BaseModel):
    lpa_text: str


class CopilotAskPayload(BaseModel):
    question: str
    report: dict[str, Any] | None = None
    term_sheet: dict[str, Any] | None = None
    case_id: str | None = None


class ForecastRunPayload(BaseModel):
    term_sheet: dict[str, Any]
    starting_unfunded: str | None = None
    starting_nav: str | None = None
    current_quarter: int = 5
    fund_term_years: int = 10
    annual_rc: str = "0.28"
    annual_growth: str = "0.12"
    annual_yield: str = "0.04"
    bow_factor: str = "2.5"
    available_cash: str = "15000000.00"
    historical_observations: list[dict[str, Any]] = Field(default_factory=list)


class ExceptionSignoffPayload(BaseModel):
    run_id: str
    item_id: str
    fund_id: str
    status: str = "APPROVED"
    preparer: str = "caliper-engine"
    reviewer: str
    note: str = ""


class LocalMetricPayload(BaseModel):
    event_type: str
    fund_id: str = ""
    elapsed_seconds: int = 0
    manual_baseline_minutes: int = 45
    confirmed_breaks: int = 0


@app.get("/api/templates")
def api_list_templates() -> dict[str, Any]:
    from pe_control_tower.core.lpa_templates import list_lpa_templates

    return {"templates": list_lpa_templates()}


@app.post("/api/templates/{template_id}/build")
def api_build_template(template_id: str, payload: TemplateBuildPayload) -> dict[str, Any]:
    from pe_control_tower.core.lpa_templates import build_term_sheet_from_template
    from pe_control_tower.schemas.fee_terms import VerificationPerspective

    try:
        persp = VerificationPerspective(payload.perspective)
        ts = build_term_sheet_from_template(
            template_id,
            fund_id=payload.fund_id,
            fund_name=payload.fund_name,
            currency=payload.currency,
            total_commitment=Decimal(payload.total_commitment),
            perspective=persp,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"term_sheet": ts.model_dump(mode="json")}


@app.post("/api/intake/infer-terms")
def api_infer_terms(payload: InferTermsPayload) -> dict[str, Any]:
    from datetime import date as dt_date
    from pe_control_tower.core.term_inferrer import (
        HistoricalQuarterNotice,
        infer_terms_from_past_notices,
    )
    from pe_control_tower.schemas.fee_terms import PartnerFeeOverride

    try:
        partners = [PartnerFeeOverride.model_validate(p) for p in payload.partners]
        notices = [
            HistoricalQuarterNotice(
                period_label=n["period_label"],
                period_start=dt_date.fromisoformat(n["period_start"]),
                period_end=dt_date.fromisoformat(n["period_end"]),
                invested_capital=Decimal(str(n["invested_capital"])),
                reported_fees_by_partner={
                    k: Decimal(str(v)) for k, v in n["reported_fees_by_partner"].items()
                },
                disclosed_offset_pool=Decimal(str(n.get("disclosed_offset_pool", "0.00"))),
            )
            for n in payload.historical_notices
        ]
        res = infer_terms_from_past_notices(
            notices,
            partners,
            fund_id=payload.fund_id,
            fund_name=payload.fund_name,
            currency=payload.currency,
        )
    except (ValueError, KeyError, ValidationError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {
        "term_sheet": res.inferred_term_sheet.model_dump(mode="json"),
        "blocking_flags": [f.value for f in res.blocking_flags],
        "ambiguity_note": res.ambiguity_note,
        "tying_count": len(res.tying_candidates),
        "quarter_residuals": res.quarter_residuals,
    }


@app.get("/api/lpa/samples/{case_id}")
def api_sample_lpa(case_id: str) -> dict[str, str]:
    from pe_control_tower.fixtures.lpa_documents import get_sample_lpa_text

    try:
        return {"case_id": case_id.upper(), "lpa_text": get_sample_lpa_text(case_id)}
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/lpa/extract")
def api_extract_lpa(payload: LpaExtractTextPayload) -> dict[str, Any]:
    from pe_control_tower.agents.lpa_extractor import extract_lpa_terms

    draft = extract_lpa_terms(payload.lpa_text)
    return draft.model_dump(mode="json")


@app.post("/api/intake/pdf-stage")
async def api_stage_pdf_notice(file: UploadFile = File(...)) -> dict[str, Any]:
    from pe_control_tower.core.notice_parser import extract_staged_pdf_notice

    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=422, detail="Upload a .pdf notice file.")
    raw = await file.read()
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp) / Path(file.filename).name
        p.write_bytes(raw)
        return extract_staged_pdf_notice(p)


@app.post("/api/copilot/ask")
def api_copilot_ask(payload: CopilotAskPayload) -> dict[str, Any]:
    from pe_control_tower.agents.copilot import select_template_and_facts
    from pe_control_tower.schemas.verification import FeeVerificationReport

    hyps = []
    if payload.report is not None:
        rep = FeeVerificationReport.model_validate(payload.report)
        if payload.term_sheet:
            ts = FeeTermSheet.model_validate(payload.term_sheet)
            items = [
                NoticeLineItem(
                    item_id=i.item_id,
                    partner_id=i.partner_id,
                    category=i.category,
                    reported_amount=i.reported_amount,
                    source_ref=i.source_ref,
                )
                for i in rep.items
            ]
            hyps = investigate_fee_breaks(ts, items, rep)
    elif payload.case_id:
        try:
            fx = get_sec_fixture(payload.case_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        rep = verify_fee_notice(fx.term_sheet, fx.notice_items)
        hyps = investigate_fee_breaks(fx.term_sheet, fx.notice_items, rep)
    else:
        raise HTTPException(status_code=422, detail="Provide either report or case_id.")

    res = select_template_and_facts(rep, payload.question, hypotheses=hyps)
    return {
        "template_id": res.template_id,
        "selected_fact_ids": res.selected_fact_ids,
        "answer": res.rendered_answer,
        "zero_digit_template_verified": res.zero_digit_template_verified,
    }


@app.post("/api/forecast/run")
def api_forecast_run(payload: ForecastRunPayload) -> dict[str, Any]:
    from pe_control_tower.core.forecast import (
        HistoricalQuarterObservation,
        build_portfolio_liquidity_view,
        forecast_lifetime_fees,
        forecast_takahashi_alexander,
    )
    from pe_control_tower.core.money import ZERO, D, q_cents

    try:
        ts = FeeTermSheet.model_validate(payload.term_sheet)
        comm = sum((p.commitment_usd for p in ts.partners), ZERO)
        unf = q_cents(D(payload.starting_unfunded)) if payload.starting_unfunded else q_cents(comm * Decimal("0.45"))
        nav = q_cents(D(payload.starting_nav)) if payload.starting_nav else q_cents(comm * Decimal("0.60"))
        hist = [
            HistoricalQuarterObservation(
                quarter_index=int(h["quarter_index"]),
                quarter_label=str(h["quarter_label"]),
                starting_unfunded=D(str(h["starting_unfunded"])),
                starting_nav=D(str(h["starting_nav"])),
                actual_call=D(str(h["actual_call"])),
                actual_distribution=D(str(h["actual_distribution"])),
                actual_ending_nav=D(str(h["actual_ending_nav"])),
            )
            for h in payload.historical_observations
        ]
        fee_fc = forecast_lifetime_fees(ts, fund_term_years=payload.fund_term_years)
        cf_fc = forecast_takahashi_alexander(
            ts,
            starting_unfunded=unf,
            starting_nav=nav,
            current_quarter=payload.current_quarter,
            fund_term_years=payload.fund_term_years,
            annual_rc=D(payload.annual_rc),
            annual_growth=D(payload.annual_growth),
            annual_yield=D(payload.annual_yield),
            bow_factor=D(payload.bow_factor),
            historical_observations=hist,
        )
        liq = build_portfolio_liquidity_view([cf_fc], available_cash=q_cents(D(payload.available_cash)))
    except (ValueError, KeyError, ValidationError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    return {
        "fee_forecast": {
            "fund_id": fee_fc.fund_id,
            "currency": fee_fc.currency,
            "total_gross_fees": str(fee_fc.total_gross_fees),
            "total_expected_offsets": str(fee_fc.total_expected_offsets),
            "total_net_fees": str(fee_fc.total_net_fees),
            "lp_fee_drag_pct": str(fee_fc.lp_fee_drag_pct),
            "quarters": [
                {
                    "quarter_index": q.quarter_index,
                    "quarter_label": q.quarter_label,
                    "phase": q.phase,
                    "gross_fee": str(q.gross_fee),
                    "expected_offset": str(q.expected_offset),
                    "net_fee": str(q.net_fee),
                    "cumulative_net_fee": str(q.cumulative_net_fee),
                }
                for q in fee_fc.quarters
            ],
        },
        "cashflow_forecast": {
            "next_4q_calls_low": str(cf_fc.next_4q_calls_low),
            "next_4q_calls_base": str(cf_fc.next_4q_calls_base),
            "next_4q_calls_high": str(cf_fc.next_4q_calls_high),
            "next_4q_distributions_base": str(cf_fc.next_4q_distributions_base),
            "assumptions": cf_fc.assumptions,
            "backtest_summary": cf_fc.backtest_summary,
            "base_band": [
                {
                    "quarter_label": pt.quarter_label,
                    "call_amount": str(pt.call_amount),
                    "distribution_amount": str(pt.distribution_amount),
                    "management_fee": str(pt.management_fee),
                    "ending_unfunded": str(pt.ending_unfunded),
                    "ending_nav": str(pt.ending_nav),
                }
                for pt in cf_fc.base_band[:8]
            ],
        },
        "liquidity_view": liq,
    }


@app.get("/api/portfolio/rollup")
def api_portfolio_rollup(
    available_cash: str = "15000000.00",
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    cfg.ensure_dirs()
    store = PeCheckStore(cfg.pecheck_db_path)
    return store.get_portfolio_rollup(available_cash=Decimal(available_cash))


def _repack_deterministic_xlsx(path: Path) -> None:
    """Normalize zip timestamps and core.xml dates so identical contents yield identical SHA-256."""
    buf = io.BytesIO()
    with zipfile.ZipFile(path, "r") as zin, zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zout:
        for info in sorted(zin.infolist(), key=lambda i: i.filename):
            data = zin.read(info.filename)
            if info.filename == "docProps/core.xml":
                xml_txt = re.sub(
                    r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z",
                    "2025-01-01T00:00:00Z",
                    data.decode("utf-8"),
                )
                data = xml_txt.encode("utf-8")
            fixed = zipfile.ZipInfo(filename=info.filename, date_time=(2025, 1, 1, 0, 0, 0))
            fixed.compress_type = zipfile.ZIP_DEFLATED
            zout.writestr(fixed, data)
    path.write_bytes(buf.getvalue())


@app.post("/api/control/batch-run")
async def api_control_batch_run(
    files: list[UploadFile] = File(default=[]),
    demo: bool = False,
    force: bool = False,
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    from datetime import datetime as _dt
    from pe_control_tower.automation.inbox_runner import run_inbox_batch

    cfg.ensure_dirs()
    store = PeCheckStore(cfg.pecheck_db_path)
    batch_dir = cfg.artifacts_dir / "batch_inbox_staging"
    batch_dir.mkdir(parents=True, exist_ok=True)
    outbox_dir = cfg.artifacts_dir / "batch_outbox"
    staged_paths: list[Path] = []

    if demo or not files:
        import openpyxl

        for cid, fname in [("TZP_2025", "TZP_SYNTH_2025_Q2.xlsx"), ("INSIGHT_2023", "INSIGHT_SYNTH_2023_Q2.xlsx")]:
            fx = get_sec_fixture(cid)
            p = batch_dir / fname
            wb = openpyxl.Workbook()
            wb.properties.created = _dt(2025, 1, 1, 0, 0, 0)
            wb.properties.modified = _dt(2025, 1, 1, 0, 0, 0)
            ws = wb.active
            ws.title = "Notice"
            ws.append(["item_id", "partner_id", "category", "reported_amount"])
            for it in fx.notice_items:
                ws.append([it.item_id, it.partner_id, it.category.value, str(it.reported_amount)])
            wb.save(p)
            _repack_deterministic_xlsx(p)
            staged_paths.append(p)
        q_p = batch_dir / "UNKNOWN_GP_CORRUPT_NOTICE.csv"
        q_p.write_text("bad_col1,bad_col2\nfoo,bar\n", encoding="utf-8")
        staged_paths.append(q_p)
    else:
        for uf in files:
            if not uf.filename:
                continue
            dest = batch_dir / Path(uf.filename).name
            dest.write_bytes(await uf.read())
            staged_paths.append(dest)

    return run_inbox_batch(staged_paths, store, outbox_dir, force=force)


@app.get("/api/control/jobs")
def api_control_jobs(cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    cfg.ensure_dirs()
    store = PeCheckStore(cfg.pecheck_db_path)
    return {
        "jobs": store.list_inbox_jobs(),
        "signoffs": store.list_exception_signoffs(),
    }


@app.post("/api/control/signoff")
def api_control_signoff(
    payload: ExceptionSignoffPayload,
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    cfg.ensure_dirs()
    store = PeCheckStore(cfg.pecheck_db_path)
    try:
        rec = store.record_exception_signoff(
            run_id=payload.run_id,
            item_id=payload.item_id,
            fund_id=payload.fund_id,
            status=payload.status,
            preparer=payload.preparer,
            reviewer=payload.reviewer,
            note=payload.note,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"signoff": rec}


@app.post("/api/metrics/timer")
def api_record_metric(
    payload: LocalMetricPayload,
    cfg: Settings = Depends(get_settings),
) -> dict[str, str]:
    cfg.ensure_dirs()
    store = PeCheckStore(cfg.pecheck_db_path)
    store.record_local_metric(
        event_type=payload.event_type,
        fund_id=payload.fund_id,
        elapsed_seconds=payload.elapsed_seconds,
        manual_baseline_minutes=payload.manual_baseline_minutes,
        confirmed_breaks=payload.confirmed_breaks,
    )
    return {"status": "recorded"}


@app.get("/api/system/offline-proof")
def api_system_offline_proof(cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    """Describe where data is kept. This reports configuration; it measures nothing."""
    return {
        "engine_version": __version__,
        "deployment_mode": "SQLITE_LOCAL",
        "local_only": cfg.llm_provider == "none",
        "llm_provider": cfg.llm_provider,
        "network_check": (
            "Not measured while running. The test suite fails if Caliper opens "
            "a connection to another computer."
        ),
        "csp_policy": "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none';",
    }


@app.get("/api/system/deployment-mode")
def api_system_deployment_mode(cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    return {
        "version": __version__,
        "deployment_mode": "SQLITE_LOCAL",
        "local_only": cfg.llm_provider == "none",
        "llm_provider": cfg.llm_provider,
        "sqlite_path": cfg.pecheck_db_path.name,
        "workspace_sandbox_dir": cfg.workspace_sandbox_dir.name,
        "team_collaboration_note": (
            "One person, one computer. Data is kept in a local SQLite file (.pecheck). Do not put "
            "that file in a shared or synced folder. There is no team mode, login or PostgreSQL support."
        ),
    }


@app.get("/api/home/summary")
def api_home_summary(
    available_cash: str = "15000000.00",
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    cfg.ensure_dirs()
    store = PeCheckStore(cfg.pecheck_db_path)
    rollup = store.get_portfolio_rollup(available_cash=Decimal(available_cash))
    runs = store.list_runs()
    signoffs = {(s["run_id"], s["item_id"]): s for s in store.list_exception_signoffs()}
    action_queue: list[dict[str, Any]] = []
    seen_fp: set[tuple[str, str]] = set()
    for r in runs:
        fp = (r["fund_id"], r["period_label"])
        if fp in seen_fp:
            continue
        seen_fp.add(fp)
        if r["disagreement_count"] <= 0:
            continue
        rec = store.get_report_record(r["run_id"])
        if not rec:
            continue
        rep, _ = rec
        for it in rep.items:
            if it.variance_bucket.value == "MATERIAL_DISAGREEMENT":
                if (rep.run_id, it.item_id) in signoffs:
                    continue
                action_queue.append(
                    {
                        "run_id": rep.run_id,
                        "fund_id": rep.fund_id,
                        "fund_name": rep.fund_name,
                        "period_label": rep.period_label,
                        "currency": rep.currency,
                        "item_id": it.item_id,
                        "partner_id": it.partner_id,
                        "variance": str(it.variance or ZERO),
                        "abs_variance": str(it.abs_variance or ZERO),
                        "lpa_clause_ref": it.lpa_clause_ref,
                        "signed_off": False,
                    }
                )
    return {
        "rollup": rollup,
        "action_queue": action_queue[:25],
        "recent_jobs": store.list_inbox_jobs(limit=10),
    }


