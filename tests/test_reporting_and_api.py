"""End-to-end tests for Excel live formulas, ILPA PDFs, FastAPI endpoints, and 22 evals."""

from pathlib import Path

import fitz
import openpyxl
from fastapi.testclient import TestClient

from pe_control_tower.config import Settings, get_settings
from pe_control_tower.eval_runner import run_all_evals
from pe_control_tower.web.app import app


def test_evals_100_percent():
    rep = run_all_evals()
    assert rep["total"] == 22
    assert rep["passed"] == 22
    assert rep["failed"] == 0


def test_fastapi_workpaper_and_ilpa_end_to_end(tmp_path: Path):
    test_cfg = Settings(
        data_dir=tmp_path / "data",
        artifacts_dir=tmp_path / "artifacts",
        pecheck_db_path=tmp_path / "artifacts" / "fund_state.pecheck",
        llm_provider="none",
    )
    app.dependency_overrides[get_settings] = lambda: test_cfg
    try:
        client = TestClient(app)

        r_home = client.get("/")
        assert r_home.status_code == 200
        assert "Private Fund Fee &amp; Offset Workbench" in r_home.text

        r_run = client.post("/api/close/run")
        assert r_run.status_code == 200
        pkg = r_run.json()
        assert pkg["close_status"] == "PENDING_REVIEW"

        # Verify Excel formulas exist on generated workpaper inside tmp_path
        wp_path = Path(pkg["workpaper_path"])
        assert wp_path.exists()
        assert str(tmp_path) in str(wp_path)
        wb = openpyxl.load_workbook(str(wp_path), data_only=False)
        assert len(wb.sheetnames) == 8
        assert str(wb["1_Control_Summary"]["B9"].value).startswith("=B7+B8")
        assert str(wb["2_Partner_Capital_Rollforward"]["N5"].value).startswith("=E5+F5")
        assert str(wb["2_Partner_Capital_Rollforward"]["N15"].value) == "=SUM(N5:N13)"
        assert str(wb["5_Waterfall_HLBV_Carry"]["C11"].value) == "=E7+E8"

        # Verify ILPA PDF exists and renders valid text
        lp01_pdf = Path(pkg["ilpa_pdf_paths"]["LP-01"])
        assert lp01_pdf.exists()
        doc = fitz.open(str(lp01_pdf))
        assert len(doc) >= 1
        assert "CalPERS Alternative Investments" in doc[0].get_text("text")

        # Stress slider & hallucination endpoints
        r_stress = client.get("/api/waterfall/stress?nav_multiplier=1.20")
        assert r_stress.status_code == 200
        assert str(r_stress.json()["nav_multiplier"]).startswith("1.2")

        r_hall = client.post("/api/ai/test-hallucination", json={})
        assert r_hall.status_code == 200
        assert r_hall.json()["grounding_result"]["passed"] is False

        # ESCALATE must keep close_status as PENDING_REVIEW (never pass CTRL-09)
        open_break = next(
            b for b in pkg["recon_breaks"]
            if b["classification"] in ("MATERIAL_BREAK", "TIMING") and b["signoff_status"] == "OPEN"
        )
        r_esc = client.post(
            f"/api/breaks/{open_break['break_id']}/signoff",
            json={"action": "ESCALATE", "reviewer": "Test Controller", "note": "Escalating"},
        )
        assert r_esc.status_code == 200
        assert r_esc.json()["close_status"] == "PENDING_REVIEW"

        # Sign off all unresolved material & timing items -> VERIFIED_TIE_OUT
        pkg = r_esc.json()
        for brk in pkg["recon_breaks"]:
            if brk["classification"] in ("MATERIAL_BREAK", "TIMING") and brk["signoff_status"] in ("OPEN", "ESCALATED"):
                act = "MARK_TIMING_CLEARED" if brk["classification"] == "TIMING" else "APPROVE_AJE"
                r_so = client.post(
                    f"/api/breaks/{brk['break_id']}/signoff",
                    json={"action": act, "reviewer": "Test Controller", "note": "Verified"},
                )
                assert r_so.status_code == 200
                pkg = r_so.json()

        assert pkg["close_status"] == "VERIFIED_TIE_OUT"
        assert client.get("/api/downloads/workpaper").status_code == 200
        assert client.get("/api/downloads/ilpa/LP-01").status_code == 200
    finally:
        app.dependency_overrides.clear()
