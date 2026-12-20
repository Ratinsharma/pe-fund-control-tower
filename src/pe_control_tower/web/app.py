"""FastAPI Local-First Control Tower & Fee Verification Server (CSP + nosniff)."""

from __future__ import annotations

import mimetypes
import re
import tempfile

mimetypes.add_type("font/woff2", ".woff2")
from decimal import Decimal
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ValidationError

from pe_control_tower import __version__
from pe_control_tower.agents.break_detective import investigate_fee_breaks
from pe_control_tower.agents.copilot import answer_verification_question
from pe_control_tower.agents.rule_synthesizer import synthesize_custom_rule
from pe_control_tower.agents.workbook_explorer import explore_workbook
from pe_control_tower.config import Settings, get_settings
from pe_control_tower.core.fee_verifier import build_rule_shape_snippet, verify_fee_notice
from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.core.pecheck_store import PeCheckStore
from pe_control_tower.core.waterfall import compute_waterfall_and_hlbv
from pe_control_tower.data.synthetic_fund import build_synthetic_fund_snapshot
from pe_control_tower.fixtures.sec_cases import get_sec_fixture, list_sec_fixtures
from pe_control_tower.importers.excel_csv_importer import import_notice_file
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
from pe_control_tower.schemas.fee_terms import FeeTermSheet
from pe_control_tower.schemas.verification import NoticeLineItem

STATIC_DIR = Path(__file__).resolve().parent / "static"
_RUN_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
_MAX_UPLOAD_BYTES = 10 * 1024 * 1024

app = FastAPI(
    title="PE Fund Control Tower",
    version=__version__,
    description="Local-First Private Fund Fee, Offset & Quarter-End Close Verification Platform",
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


@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/health")
def health(cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    return {
        "status": "ok",
        "version": __version__,
        "llm_provider": cfg.llm_provider,
        "local_only": True,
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
    report = verify_fee_notice(fx.term_sheet, fx.notice_items)
    hypotheses = investigate_fee_breaks(fx.term_sheet, fx.notice_items, report)

    store = PeCheckStore(cfg.pecheck_db_path)
    store.save_report(report)

    xlsx_path = cfg.artifacts_dir / "exception_reports" / f"{case_id}_exception_report.xlsx"
    pdf_path = cfg.artifacts_dir / "exception_reports" / f"{case_id}_exception_report.pdf"
    build_fee_exception_excel(report, xlsx_path)
    build_fee_exception_pdf(report, pdf_path)

    return {
        "report": report.model_dump(mode="json"),
        "hypotheses": [
            {
                "hypothesis_id": h.hypothesis_id,
                "title": h.title,
                "explained_variance": str(h.explained_variance),
                "exact_match": h.exact_match,
                "evidence": h.evidence,
            }
            for h in hypotheses
        ],
        "excel_url": f"/api/sec-cases/{case_id}/report.xlsx",
        "pdf_url": f"/api/sec-cases/{case_id}/report.pdf",
    }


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


@app.post("/api/fees/verify-custom")
def api_verify_custom_fees(
    payload: CustomFeeVerifyPayload,
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    try:
        terms = FeeTermSheet.model_validate(payload.term_sheet)
        items = [NoticeLineItem.model_validate(r) for r in payload.notice_items]
        report = verify_fee_notice(terms, items)
    except (ValidationError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    cfg.ensure_dirs()
    hypotheses = investigate_fee_breaks(terms, items, report)
    if payload.save_to_ledger:
        store = PeCheckStore(cfg.pecheck_db_path)
        store.save_report(report)

    xlsx_path = cfg.artifacts_dir / "exception_reports" / f"{report.run_id}_exception_report.xlsx"
    pdf_path = cfg.artifacts_dir / "exception_reports" / f"{report.run_id}_exception_report.pdf"
    build_fee_exception_excel(report, xlsx_path)
    build_fee_exception_pdf(report, pdf_path)

    return {
        "report": report.model_dump(mode="json"),
        "hypotheses": [
            {
                "hypothesis_id": h.hypothesis_id,
                "title": h.title,
                "explained_variance": str(h.explained_variance),
                "exact_match": h.exact_match,
                "evidence": h.evidence,
            }
            for h in hypotheses
        ],
        "excel_url": f"/api/runs/{report.run_id}/report.xlsx",
        "pdf_url": f"/api/runs/{report.run_id}/report.pdf",
    }


def _safe_run_report_path(cfg: Settings, run_id: str, ext: str) -> Path:
    if not _RUN_ID_RE.match(run_id):
        raise HTTPException(status_code=400, detail="Invalid run_id")
    reports_dir = (cfg.artifacts_dir / "exception_reports").resolve()
    target = (reports_dir / f"{run_id}_exception_report.{ext}").resolve()
    if target.parent != reports_dir or not target.exists():
        raise HTTPException(status_code=404, detail=f"Report not found for run {run_id}")
    return target


@app.get("/api/runs/{run_id}/report.xlsx")
def api_download_run_excel(run_id: str, cfg: Settings = Depends(get_settings)) -> FileResponse:
    xlsx_path = _safe_run_report_path(cfg, run_id, "xlsx")
    return FileResponse(
        xlsx_path,
        filename=xlsx_path.name,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@app.get("/api/runs/{run_id}/report.pdf")
def api_download_run_pdf(run_id: str, cfg: Settings = Depends(get_settings)) -> FileResponse:
    pdf_path = _safe_run_report_path(cfg, run_id, "pdf")
    return FileResponse(
        pdf_path,
        filename=pdf_path.name,
        media_type="application/pdf",
    )


@app.post("/api/workbook/explore-upload")
async def api_explore_upload(file: UploadFile = File(...)) -> dict[str, Any]:
    raw_name = Path(file.filename or "notice.csv").name
    suffix = Path(raw_name).suffix.lower()
    if suffix not in (".xlsx", ".xlsm", ".csv"):
        raise HTTPException(status_code=400, detail="Only .xlsx, .xlsm, or .csv files are supported.")
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(data) > _MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds 10 MB limit.")

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir) / raw_name
        tmp_path.write_bytes(data)
        try:
            profile = explore_workbook(tmp_path)
            imp = import_notice_file(tmp_path, enforce_subtotal_gate=False)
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
        },
        "import": {
            "detected_format": imp.detected_format,
            "stated_subtotal": str(imp.stated_subtotal) if imp.stated_subtotal is not None else None,
            "computed_subtotal": str(imp.computed_subtotal),
            "subtotal_tied": imp.subtotal_tied,
            "warnings": imp.warnings,
            "items": [it.model_dump(mode="json") for it in imp.items],
        },
    }


@app.get("/api/audit-ledger")
def api_audit_ledger(cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    cfg.ensure_dirs()
    store = PeCheckStore(cfg.pecheck_db_path)
    return {
        "runs": store.list_runs(),
        "audit_log": [e.model_dump(mode="json") for e in load_audit_log(cfg)],
    }


@app.get("/api/sec-cases/{case_id}/report.xlsx")
def api_download_sec_excel(case_id: str, cfg: Settings = Depends(get_settings)) -> FileResponse:
    xlsx_path = cfg.artifacts_dir / "exception_reports" / f"{case_id}_exception_report.xlsx"
    if not xlsx_path.exists():
        fx = get_sec_fixture(case_id)
        report = verify_fee_notice(fx.term_sheet, fx.notice_items)
        build_fee_exception_excel(report, xlsx_path)
    return FileResponse(
        xlsx_path,
        filename=xlsx_path.name,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@app.get("/api/sec-cases/{case_id}/report.pdf")
def api_download_sec_pdf(case_id: str, cfg: Settings = Depends(get_settings)) -> FileResponse:
    pdf_path = cfg.artifacts_dir / "exception_reports" / f"{case_id}_exception_report.pdf"
    if not pdf_path.exists():
        fx = get_sec_fixture(case_id)
        report = verify_fee_notice(fx.term_sheet, fx.notice_items)
        build_fee_exception_pdf(report, pdf_path)
    return FileResponse(pdf_path, filename=pdf_path.name, media_type="application/pdf")


@app.post("/api/rules/synthesize")
def api_synthesize_rule(payload: RuleSynthPayload) -> dict[str, Any]:
    req = build_rule_shape_snippet(payload.clause_text, target_field=payload.target_field)
    rule, tests = synthesize_custom_rule(req)
    return {
        "sanitized_clause": req.clause_text,
        "rule": rule.model_dump(mode="json"),
        "boundary_tests": tests,
    }


@app.post("/api/copilot/ask")
def api_copilot_ask(payload: CopilotQuestionPayload) -> dict[str, str]:
    try:
        fx = get_sec_fixture(payload.case_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    report = verify_fee_notice(fx.term_sheet, fx.notice_items)
    return {"answer": answer_verification_question(report, payload.question)}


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


@app.get("/api/audit-log")
def api_audit_log(cfg: Settings = Depends(get_settings)) -> list[dict[str, Any]]:
    return [e.model_dump(mode="json") for e in load_audit_log(cfg)]
