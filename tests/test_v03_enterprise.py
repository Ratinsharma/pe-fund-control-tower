"""Comprehensive v0.3.0 tests: EU/US importer, excused deals, mid-quarter dates, ILPA v2.0, manifest tamper, 4-eyes, migrations, APIs."""

from __future__ import annotations

import sqlite3
from datetime import date
from decimal import Decimal
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from pe_control_tower.config import Settings, get_settings
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.fees import compute_quarterly_management_fees
from pe_control_tower.core.manifest import verify_report_manifest
from pe_control_tower.core.money import ZERO
from pe_control_tower.core.pecheck_store import PeCheckStore
from pe_control_tower.data.synthetic_fund import build_synthetic_fund_snapshot
from pe_control_tower.fixtures.sec_cases import get_sec_fixture
from pe_control_tower.importers.excel_csv_importer import (
    import_notice_file,
    inspect_raw_workbook,
    parse_money_decimal,
)
from pe_control_tower.models.audit import SignOffAction
from pe_control_tower.pipeline import apply_break_signoff, run_quarter_end_close
from pe_control_tower.schemas.fee_terms import (
    ExcuseAllocationMode,
    FeeBasisType,
    FeeTermSheet,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
    StepDownTrigger,
    VerificationPerspective,
)
from pe_control_tower.schemas.verification import ItemCategory, NoticeLineItem
from pe_control_tower.web.app import app


def test_eu_locale_and_wide_offset_header_excel(tmp_path: Path):
    assert parse_money_decimal("€1.250,50", "EU") == Decimal("1250.50")
    assert parse_money_decimal("120,50", "EU") == Decimal("120.50")
    assert parse_money_decimal("$1,250.50", "US") == Decimal("1250.50")

    # Semicolon-delimited EU CSV
    csv_p = tmp_path / "eu_notice.csv"
    csv_p.write_text(
        "Notice Export;;\n"
        "Partner_ID;Net_Fee;Fee_Offset\n"
        "LP-01;1.250,50;250,00\n"
        "TOTAL;1.250,50;250,00\n",
        encoding="utf-8",
    )
    info = inspect_raw_workbook(csv_p)
    assert info["suggested_header_row"] == 2
    assert info["suggested_locale"] == "EU"
    imp = import_notice_file(csv_p)
    assert imp.subtotal_tied is True
    assert imp.items[0].reported_amount == Decimal("1250.50")
    assert imp.items[1].category == ItemCategory.FEE_OFFSET
    assert imp.items[1].reported_amount == Decimal("250.00")

    # Multi-tab offset-header Excel
    wb = openpyxl.Workbook()
    ws0 = wb.active
    ws0.title = "Cover"
    ws0.append(["Quarterly Package"])
    ws1 = wb.create_sheet("ILPA_v2_Fees")
    ws1.append(["Title Banner"])
    ws1.append([])
    ws1.append(["Partner_ID", "Investor_Name", "Net_Fee"])
    ws1.append(["LP-01", "Nordic Pension", Decimal("50000.00")])
    ws1.append(["TOTAL", "All", Decimal("50000.00")])
    xlsx_p = tmp_path / "multi.xlsx"
    wb.save(xlsx_p)

    imp_xl = import_notice_file(xlsx_p)
    assert imp_xl.sheet_used == "ILPA_v2_Fees"
    assert imp_xl.header_row_used == 3
    assert imp_xl.items[0].source_ref is not None
    assert imp_xl.items[0].source_ref.cell_ref == "C4"


def test_excused_partner_post_step_down_fee_basis():
    # In synthetic snapshot, LP-02 is excused from INV-04 ($36M cost).
    snapshot, _ = build_synthetic_fund_snapshot()
    fees = compute_quarterly_management_fees(snapshot)
    lp02 = next(f for f in fees if f.partner_id == "LP-02")
    lp03 = next(f for f in fees if f.partner_id == "LP-03")
    # LP-02 ($45M comm) vs LP-03 ($35M comm) — verify LP-02 fee base is smaller per $1 of commitment
    lp02_per_comm = lp02.fee_base_amount / Decimal("45000000")
    lp03_per_comm = lp03.fee_base_amount / Decimal("35000000")
    assert lp02_per_comm < lp03_per_comm

    # Also verify in fee_verifier (step-up mode where LP-01 absorbs full $20M deal basis)
    terms = FeeTermSheet(
        fund_id="EXC-TEST",
        fund_name="Excuse Test",
        period_label="Q3 2026",
        period_start=date(2026, 7, 1),
        period_end=date(2026, 9, 30),
        fee_basis_post_step_down=FeeBasisType.INVESTED_CAPITAL,
        step_down_trigger=StepDownTrigger.INVESTMENT_PERIOD_END,
        step_down_date=date(2026, 6, 30),
        day_count="QUARTERLY_1_4",
        excuse_allocation_mode=ExcuseAllocationMode.REALLOCATE_PARTICIPATING,
        partners=[
            PartnerFeeOverride(partner_id="LP-01", commitment_usd=Decimal("50000000.00")),
            PartnerFeeOverride(partner_id="LP-02", commitment_usd=Decimal("50000000.00"), excused_deal_ids=["INV-04"]),
        ],
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(item_id="INV-04", deal_id="INV-04", portfolio_company="DefenseCo", fee_type="OTHER", gross_amount=ZERO, lpa_basis_amount=Decimal("20000000.00")),
        ],
    )
    items = [
        NoticeLineItem(item_id="1", partner_id="LP-01", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("75000.00")),
        NoticeLineItem(item_id="2", partner_id="LP-02", category=ItemCategory.MANAGEMENT_FEE, reported_amount=ZERO),
    ]
    rep = verify_fee_notice(terms, items)
    assert rep.disagreement_count == 0
    assert rep.items[1].calculation_proof is not None
    assert rep.items[1].calculation_proof.fee_base_amount == ZERO


def test_daily_weighted_mid_quarter_ilpa_offsets_and_diplomatic_letters():
    terms = FeeTermSheet(
        fund_id="MIDQ-EU",
        fund_name="Euro Mid-Quarter Fund",
        currency="EUR",
        perspective=VerificationPerspective.LP_ONLY,
        period_label="Q3 2026",
        period_start=date(2026, 7, 1),
        period_end=date(2026, 9, 30),
        fee_basis_pre_step_down=FeeBasisType.INVESTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0200"),
        day_count="QUARTERLY_1_4",
        org_expense_cap=Decimal("100000.00"),
        org_expenses_itd=Decimal("110000.00"),  # $10,000 excess auto-offset
        fee_waiver_amount=Decimal("5000.00"),
        partners=[
            PartnerFeeOverride(partner_id="LP-01", commitment_usd=Decimal("100000000.00")),
        ],
        portfolio_fee_items=[
            # Acquired halfway through Q3 (Aug 16 -> 46 of 92 days = 50% of 40M = 20M)
            PortfolioCompanyFeeInput(
                item_id="D-1",
                portfolio_company="EuroSoft",
                fee_type="DIRECTORS_FEE",
                gross_amount=Decimal("15000.00"),
                lpa_basis_amount=Decimal("40000000.00"),
                effective_date=date(2026, 8, 16),
                event_type="ACQUISITION",
            )
        ],
    )
    items = [
        NoticeLineItem(item_id="F1", partner_id="LP-01", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("90000.00")),
    ]
    rep = verify_fee_notice(terms, items)
    assert rep.currency == "EUR"
    assert len(rep.executive_summary) == 3
    assert rep.items[0].calculation_proof is not None
    # Gross = 20M * 2% * 0.25 = 100,000; Offsets = 15,000 + 10,000 = 25,000; Waiver = 5,000 -> Expected = 70,000
    assert rep.items[0].expected_amount == Decimal("70000.00")
    assert rep.disagreement_count == 1
    # Diplomatic inquiry must NEVER leak internal SEC_ pattern tags
    assert rep.audit_inquiry_letters
    assert "SEC_" not in rep.audit_inquiry_letters[0].body_markdown
    assert "SEC_" not in rep.audit_inquiry_letters[0].subject


def test_manifest_tamper_detection_and_four_eyes(tmp_path: Path):
    fx = get_sec_fixture("TZP_2025")
    rep = verify_fee_notice(fx.term_sheet, fx.notice_items)
    ts_dict = fx.term_sheet.model_dump(mode="json")
    rep_dict = rep.model_dump(mode="json")

    ok = verify_report_manifest(ts_dict, rep_dict)
    assert ok["intact"] is True
    assert ok["status"] == "VERIFIED_INTACT"

    rep_dict["total_material_variance"] = "0.00"
    tampered = verify_report_manifest(ts_dict, rep_dict)
    assert tampered["intact"] is False
    assert tampered["status"] == "TAMPERED"

    # Four-Eyes Maker != Checker
    cfg = Settings(data_dir=tmp_path / "data", artifacts_dir=tmp_path / "artifacts")
    pkg = run_quarter_end_close(cfg)
    mat_brk = next(b for b in pkg.recon_breaks if b.classification == "MATERIAL_BREAK")
    with pytest.raises(ValueError, match="Four-eyes"):
        apply_break_signoff(
            mat_brk.break_id,
            SignOffAction(action="APPROVE_AJE", reviewer="same-person", preparer="same-person", note="Self"),
            cfg,
        )


def test_sqlite_v02_migration_fund_crud_qoq_and_v03_apis(tmp_path: Path):
    db_path = tmp_path / "legacy_v02.pecheck"
    # Simulate an old v0.2.0 SQLite DB without currency / term_sheet_json / funds table
    with sqlite3.connect(str(db_path)) as conn:
        conn.execute(
            """
            CREATE TABLE fee_runs (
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

    store = PeCheckStore(db_path)
    assert store.schema_version() == 3

    test_cfg = Settings(
        data_dir=tmp_path / "data",
        artifacts_dir=tmp_path / "artifacts",
        pecheck_db_path=db_path,
        llm_provider="none",
    )
    app.dependency_overrides[get_settings] = lambda: test_cfg
    try:
        client = TestClient(app)

        # Sample ILPA v2.0 download + upload round-trip
        r_sample = client.get("/api/samples/ilpa-v2-notice.xlsx")
        assert r_sample.status_code == 200
        r_up = client.post(
            "/api/workbook/explore-upload",
            files={"file": ("sample.xlsx", r_sample.content, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert r_up.status_code == 200
        assert r_up.json()["import"]["sheet_used"] == "ILPA_v2_Fee_Notice"
        assert r_up.json()["import"]["header_row_used"] == 4

        # Fund CRUD + Verification + Run Reopen + Manifest Verify + QoQ + Workspace Export/Import
        fx = client.get("/api/sec-cases/TZP_2025/fixture").json()
        assert client.post("/api/funds", json=fx["term_sheet"]).status_code == 200
        assert len(client.get("/api/funds").json()) == 1

        r_ver = client.post("/api/fees/verify-custom", json={"term_sheet": fx["term_sheet"], "notice_items": fx["notice_items"], "save_to_ledger": True})
        run_id = r_ver.json()["report"]["run_id"]

        assert client.get(f"/api/runs/{run_id}").status_code == 200
        assert client.post(f"/api/runs/{run_id}/verify-manifest").json()["intact"] is True
        assert client.get(f"/api/runs/{run_id}/report.xlsx?anonymize=true").status_code == 200
        assert client.get(f"/api/runs/{run_id}/report.pdf?anonymize=true").status_code == 200
        assert client.get(f"/api/funds/{fx['term_sheet']['fund_id']}/qoq").json()["period_count"] == 1

        r_wi = client.post("/api/fees/what-if-convention", json={"term_sheet": fx["term_sheet"], "notice_items": fx["notice_items"]})
        assert len(r_wi.json()["conventions"]) == 4

        bundle = client.get("/api/workspace/export").json()
        assert len(bundle["funds"]) == 1
        assert client.post("/api/workspace/import", json={"bundle": bundle}).json()["funds_imported"] == 1
    finally:
        app.dependency_overrides.clear()
