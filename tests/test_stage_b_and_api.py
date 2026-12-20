"""Stage B tests: SQLite TEXT-only .pecheck store, micro-tools, Procurement ZIP & Fee APIs."""

from __future__ import annotations

import sqlite3
import zipfile
from datetime import date
from decimal import Decimal
from pathlib import Path

from fastapi.testclient import TestClient

from pe_control_tower.config import Settings, get_settings
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.micro_tools import (
    compute_equalization_schedule_from_inputs,
    validate_ilpa_v1_to_v2,
)
from pe_control_tower.core.pecheck_store import PeCheckStore
from pe_control_tower.fixtures.sec_cases import get_sec_fixture
from pe_control_tower.procurement.bundle import build_procurement_zip
from pe_control_tower.web.app import app


def test_pecheck_store_text_only_schema_and_audit_pack(tmp_path: Path):
    db_path = tmp_path / "test_state.pecheck"
    store = PeCheckStore(db_path)
    fx = get_sec_fixture("TZP_2025")
    rep = verify_fee_notice(fx.term_sheet, fx.notice_items)
    store.save_report(rep)
    store.save_carryforward("TZP-SYNTH-2025", "LP-01", "Q2 2025", Decimal("1234.56"))

    assert store.get_carryforward("TZP-SYNTH-2025", "LP-01", "Q2 2025") == Decimal("1234.56")
    runs = store.list_runs("TZP-SYNTH-2025")
    assert len(runs) == 1

    pack = store.export_year_end_audit_pack("TZP-SYNTH-2025")
    assert pack["run_count"] == 1
    assert len(pack["partner_carryforwards"]) == 3
    lp01_cf = [c for c in pack["partner_carryforwards"] if c["partner_id"] == "LP-01"]
    assert lp01_cf and lp01_cf[0]["carryforward_usd"] == "1234.56"

    # Verify SQLite columns storing Decimal amounts are strictly TEXT
    with sqlite3.connect(str(db_path)) as conn:
        cols = {row[1]: row[2] for row in conn.execute("PRAGMA table_info(fee_runs)").fetchall()}
        assert cols["total_reported"] == "TEXT"
        assert cols["total_expected"] == "TEXT"
        assert cols["total_material_variance"] == "TEXT"


def test_micro_tools_and_procurement_zip(tmp_path: Path):
    v2_bad = validate_ilpa_v1_to_v2(["partner_id", "net_management_fee"])
    assert v2_bad["is_ilpa_v2_compliant"] is False
    assert len(v2_bad["missing_v2_fields"]) == 4

    v2_ok = validate_ilpa_v1_to_v2([
        "partner_id",
        "gross_management_fee",
        "fee_offset_applied",
        "net_management_fee",
        "offset_carryforward_end",
        "deferred_fee_interest_offset",
    ])
    assert v2_ok["is_ilpa_v2_compliant"] is True

    eq = compute_equalization_schedule_from_inputs(
        late_partner_id="LP-08",
        late_commitment=Decimal("15000000.00"),
        total_commitments_after_close=Decimal("250000000.00"),
        prior_net_contributions=Decimal("55000000.00"),
        annual_interest_rate=Decimal("0.08"),
        initial_close_date=date(2023, 1, 15),
        subsequent_close_date=date(2023, 7, 15),
        prior_partner_commitments={"LP-01": Decimal("50000000.00"), "LP-02": Decimal("45000000.00")},
    )
    assert eq["catchup_principal"] == "3300000.00"
    assert Decimal(eq["equalization_interest"]) > Decimal("0.00")

    zip_path = build_procurement_zip(tmp_path / "proc.zip")
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = set(zf.namelist())
        assert "01_Local_Only_Architecture_Attestation.md" in names
        assert "02_CWE1236_and_No_Float_AST_Evidence.md" in names


def test_stage_b_fee_api_endpoints(tmp_path: Path):
    test_cfg = Settings(
        data_dir=tmp_path / "data",
        artifacts_dir=tmp_path / "artifacts",
        pecheck_db_path=tmp_path / "artifacts" / "fund_state.pecheck",
        llm_provider="none",
    )
    app.dependency_overrides[get_settings] = lambda: test_cfg
    try:
        client = TestClient(app)
        assert client.get("/api/health").json()["local_only"] is True
        assert len(client.get("/api/sec-cases").json()) == 3

        r_ver = client.post("/api/sec-cases/TZP_2025/verify")
        assert r_ver.status_code == 200
        body = r_ver.json()
        assert body["report"]["disagreement_count"] == 2
        assert body["report"]["total_material_variance"] == "120000.00"

        assert client.get("/api/sec-cases/TZP_2025/report.xlsx").status_code == 200
        assert client.get("/api/sec-cases/TZP_2025/report.pdf").status_code == 200
        assert client.get("/api/procurement/bundle.zip").status_code == 200

        r_synth = client.post("/api/rules/synthesize", json={"clause_text": "Lesser of $100M committed or invested"})
        assert r_synth.status_code == 200
        assert len(r_synth.json()["boundary_tests"]) == 2

        r_ask = client.post("/api/copilot/ask", json={"case_id": "TZP_2025", "question": "Why did it break?"})
        assert r_ask.status_code == 200
        assert "120,000.00" in r_ask.json()["answer"]

        # New interactive workbench endpoints
        r_fx = client.get("/api/sec-cases/TZP_2025/fixture")
        assert r_fx.status_code == 200
        fx_body = r_fx.json()
        assert fx_body["term_sheet"]["fund_id"] == "TZP-SYNTH-2025"

        r_cust = client.post(
            "/api/fees/verify-custom",
            json={
                "term_sheet": fx_body["term_sheet"],
                "notice_items": fx_body["notice_items"],
                "save_to_ledger": True,
            },
        )
        assert r_cust.status_code == 200
        cust_body = r_cust.json()
        run_id = cust_body["report"]["run_id"]
        assert cust_body["report"]["total_material_variance"] == "120000.00"
        assert client.get(f"/api/runs/{run_id}/report.xlsx").status_code == 200
        assert client.get(f"/api/runs/{run_id}/report.pdf").status_code == 200
        assert client.get("/api/runs/bad!id/report.xlsx").status_code == 400

        csv_bytes = (
            "item_id,partner_id,partner_name,category,reported_amount,description\n"
            "L1,LP-01,Pension A,MANAGEMENT_FEE,400000.00,Q2 fee\n"
            "TOTAL,TOTAL,All Partners,MANAGEMENT_FEE,400000.00,Subtotal\n"
        ).encode("utf-8")
        r_up = client.post(
            "/api/workbook/explore-upload",
            files={"file": ("notice.csv", csv_bytes, "text/csv")},
        )
        assert r_up.status_code == 200
        up_body = r_up.json()
        assert up_body["profile"]["confidence"] == "HIGH"
        assert up_body["import"]["subtotal_tied"] is True
        assert len(up_body["import"]["items"]) == 1

        r_ledger = client.get("/api/audit-ledger")
        assert r_ledger.status_code == 200
        assert len(r_ledger.json()["runs"]) == 1
        assert cust_body["deduplicated"] is True

        mod_items = list(fx_body["notice_items"])
        mod_items[0] = {**mod_items[0], "reported_amount": "12345.00"}
        r_cust2 = client.post(
            "/api/fees/verify-custom",
            json={
                "term_sheet": fx_body["term_sheet"],
                "notice_items": mod_items,
                "save_to_ledger": True,
            },
        )
        assert r_cust2.status_code == 200
        assert r_cust2.json()["deduplicated"] is False
        assert len(client.get("/api/audit-ledger").json()["runs"]) == 2
        assert "font-src 'self'" in r_ledger.headers.get("Content-Security-Policy", "")

        r_orch = client.post("/api/orchestrate/run", json={"case_id": "TZP_2025", "prompt": "Why did it break?"})
        assert r_orch.status_code == 200
        orch = r_orch.json()
        assert len(orch["steps"]) == 4
        assert orch["report"]["total_material_variance"] == "120000.00"
        assert orch["report"]["manifest_sha256"]
    finally:
        app.dependency_overrides.clear()
