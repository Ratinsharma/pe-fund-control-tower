"""FastAPI Control Tower API & Static Web UI."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from pe_control_tower.agents.verifier import verify_text_grounding
from pe_control_tower.config import get_settings
from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.core.waterfall import compute_waterfall_and_hlbv
from pe_control_tower.data.synthetic_fund import build_synthetic_fund_snapshot
from pe_control_tower.eval_runner import run_all_evals
from pe_control_tower.models.audit import SignOffAction
from pe_control_tower.pipeline import (
    apply_break_signoff,
    load_audit_log,
    load_close_state,
    run_quarter_end_close,
)

STATIC_DIR = Path(__file__).resolve().parent / "static"

app = FastAPI(
    title="PE Fund Control Tower",
    version="0.1.0",
    description="Institutional Private Equity Quarter-End Close, Waterfall, 3-Way Recon & Glass-Box AI Platform",
)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

_CACHED_EVALS: dict | None = None


class HallucinationTestRequest(BaseModel):
    injected_text: str | None = None


@app.get("/", response_class=HTMLResponse)
def index() -> HTMLResponse:
    return HTMLResponse((STATIC_DIR / "index.html").read_text(encoding="utf-8"))


@app.get("/api/close")
def get_close() -> dict:
    pkg = load_close_state(get_settings())
    return pkg.model_dump(mode="json")


@app.post("/api/close/run")
def trigger_close_run() -> dict:
    pkg = run_quarter_end_close(get_settings())
    return pkg.model_dump(mode="json")


@app.post("/api/breaks/{break_id}/signoff")
def signoff_break(break_id: str, action: SignOffAction) -> dict:
    try:
        pkg = apply_break_signoff(break_id, action, get_settings())
        return pkg.model_dump(mode="json")
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/waterfall/stress")
def waterfall_stress(nav_multiplier: float = Query(1.0, ge=0.5, le=2.0)) -> dict:
    pkg = load_close_state(get_settings())
    snapshot, _ = build_synthetic_fund_snapshot()
    itd_lp_contrib = q_cents(sum((a.itd_contributions for a in pkg.partner_capital_accounts if a.partner_type == "LP"), ZERO))
    itd_gp_contrib = q_cents(sum((a.itd_contributions for a in pkg.partner_capital_accounts if a.partner_type == "GP"), ZERO))
    itd_lp_dist = q_cents(sum((a.itd_distributions for a in pkg.partner_capital_accounts if a.partner_type == "LP"), ZERO))
    itd_gp_dist = q_cents(sum((a.itd_distributions for a in pkg.partner_capital_accounts if a.partner_type == "GP"), ZERO))
    res = compute_waterfall_and_hlbv(
        snapshot=snapshot,
        itd_lp_contributions=itd_lp_contrib,
        itd_gp_contributions=itd_gp_contrib,
        itd_lp_distributions=itd_lp_dist,
        itd_gp_distributions=itd_gp_dist,
        current_nav=pkg.fund_nav,
        nav_multiplier=Decimal(str(round(nav_multiplier, 4))),
    )
    return res.model_dump(mode="json")


@app.post("/api/ai/test-hallucination")
def test_hallucination(req: HallucinationTestRequest) -> dict:
    pkg = load_close_state(get_settings())
    text = req.injected_text or (
        pkg.cfo_commentary
        + " Unverified AI Claim: Additional side-pocket NAV uplift of $42,850,000.00 at 3.75% fee rate."
    )
    res = verify_text_grounding(text, pkg)
    return {
        "tested_text": text,
        "grounding_result": res.model_dump(mode="json"),
    }


@app.get("/api/evals")
def get_evals() -> dict:
    global _CACHED_EVALS
    if _CACHED_EVALS is None:
        _CACHED_EVALS = run_all_evals(get_settings())
    return _CACHED_EVALS


@app.post("/api/evals/run")
def run_evals_endpoint() -> dict:
    global _CACHED_EVALS
    _CACHED_EVALS = run_all_evals(get_settings())
    return _CACHED_EVALS


@app.get("/api/audit-log")
def get_audit_log() -> list[dict]:
    entries = load_audit_log(get_settings())
    return [e.model_dump(mode="json") for e in entries]


@app.get("/api/downloads/workpaper")
def download_workpaper() -> FileResponse:
    pkg = load_close_state(get_settings())
    wp = Path(pkg.workpaper_path)
    if not wp.exists():
        raise HTTPException(status_code=404, detail="Workpaper not found")
    return FileResponse(
        path=str(wp),
        filename=wp.name,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@app.get("/api/downloads/ilpa/{partner_id}")
def download_ilpa(partner_id: str) -> FileResponse:
    pkg = load_close_state(get_settings())
    p_str = pkg.ilpa_pdf_paths.get(partner_id)
    if not p_str or not Path(p_str).exists():
        raise HTTPException(status_code=404, detail=f"ILPA statement for {partner_id} not found")
    p = Path(p_str)
    return FileResponse(path=str(p), filename=p.name, media_type="application/pdf")
