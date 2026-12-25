"""Comprehensive v0.6.0 regression tests covering all audit P0/P1 fixes and live-formula Excel."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import fitz
import openpyxl
from fastapi.testclient import TestClient

from pe_control_tower.agents.break_detective import investigate_fee_breaks
from pe_control_tower.agents.copilot import select_template_and_facts
from pe_control_tower.agents.lpa_extractor import extract_lpa_terms
from pe_control_tower.config import Settings, get_settings
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.lpa_templates import build_term_sheet_from_template
from pe_control_tower.core.money import ZERO
from pe_control_tower.core.notice_parser import extract_staged_pdf_notice
from pe_control_tower.core.pecheck_store import PeCheckStore
from pe_control_tower.reporting.exception_report import build_fee_exception_excel
from pe_control_tower.schemas.fee_terms import (
    DayCountConvention,
    ExcuseAllocationMode,
    FeeBasisType,
    FeeTermSheet,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
    StepDownTrigger,
)
from pe_control_tower.schemas.verification import (
    BlockingFlag,
    ItemCategory,
    NoticeLineItem,
    VerificationStatus,
)
from pe_control_tower.web.app import app


def _override_settings(tmp_path: Path):
    cfg = Settings(
        project_root=Path.cwd(),
        data_dir=tmp_path / "data",
        artifacts_dir=tmp_path / "artifacts",
        pecheck_db_path=tmp_path / "artifacts" / "state.pecheck",
        llm_provider="none",
    )
    app.dependency_overrides[get_settings] = lambda: cfg
    return cfg


def test_fund_save_list_delete_contract_and_persistence(tmp_path: Path):
    _override_settings(tmp_path)
    try:
        client = TestClient(app)
        ts = build_term_sheet_from_template(
            "ILPA_2020_WOF",
            fund_id="SYNTH-TEST-001",
            fund_name="SYNTH-TEST Alpha Fund I, L.P.",
            currency="USD",
        ).model_dump(mode="json")

        # Supports both root FeeTermSheet and {"term_sheet": ...}
        res_save = client.post("/api/funds", json={"term_sheet": ts})
        assert res_save.status_code == 200
        assert res_save.json()["saved"] is True

        funds = client.get("/api/funds").json()
        assert len(funds) == 1
        assert funds[0]["fund_id"] == "SYNTH-TEST-001"
        assert funds[0]["fund_name"] == "SYNTH-TEST Alpha Fund I, L.P."

        res_del = client.delete("/api/funds/SYNTH-TEST-001")
        assert res_del.status_code == 200
        assert client.get("/api/funds").json() == []
    finally:
        app.dependency_overrides.clear()


def test_completeness_gate_and_verification_status_semantics():
    terms = build_term_sheet_from_template("ILPA_2020_WOF").model_copy(
        update={
            "day_count": DayCountConvention.QUARTERLY_1_4,
            "step_down_trigger": StepDownTrigger.NONE,
            "step_down_date": None,
        }
    )
    # Only provide notice lines for LP-01 and LP-02; omit LP-03
    items = [
        NoticeLineItem(item_id="L1", partner_id="LP-01", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("245000.00")),
        NoticeLineItem(item_id="L2", partner_id="LP-02", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("147000.00")),
    ]
    rep = verify_fee_notice(terms, items)
    assert rep.verification_status == VerificationStatus.INCOMPLETE_MISSING_PARTNERS
    assert rep.missing_partner_ids == ["LP-03"]
    assert any(BlockingFlag.MISSING_PARTNER_NOTICE in it.blocking_flags for it in rep.items)

    # With all 3 LPs present but LP-01 having a material break -> DISAGREEMENTS_FOUND
    items_full = items + [
        NoticeLineItem(item_id="L3", partner_id="LP-03", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("98000.00")),
    ]
    items_full[0] = items_full[0].model_copy(update={"reported_amount": Decimal("260000.00")})
    rep_brk = verify_fee_notice(terms, items_full)
    assert rep_brk.verification_status == VerificationStatus.DISAGREEMENTS_FOUND
    assert rep_brk.disagreement_count == 1


def test_discount_pct_vs_rate_override_and_excuse_reduce_deal_basis():
    # 10% discount on 2.00% rate -> effective rate 1.80%
    terms = FeeTermSheet(
        fund_id="DISC-EXCUSE",
        fund_name="Discount & Excuse Fund",
        currency="GBP",
        period_label="Q1 2026",
        period_start=date(2026, 1, 1),
        period_end=date(2026, 3, 31),
        day_count=DayCountConvention.QUARTERLY_1_4,
        fee_basis_pre_step_down=FeeBasisType.INVESTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0200"),
        excuse_allocation_mode=ExcuseAllocationMode.REDUCE_DEAL_BASIS,
        partners=[
            PartnerFeeOverride(
                partner_id="LP-01",
                commitment_usd=Decimal("50000000.00"),
                fee_discount_pct=Decimal("0.10"),
            ),
            PartnerFeeOverride(
                partner_id="LP-02",
                commitment_usd=Decimal("30000000.00"),
            ),
            PartnerFeeOverride(
                partner_id="LP-03",
                commitment_usd=Decimal("20000000.00"),
                excused_deal_ids=["DEAL-NEW"],
            ),
        ],
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="D-1",
                deal_id="DEAL-NEW",
                portfolio_company="New Co",
                fee_type="OTHER",
                gross_amount=ZERO,
                lpa_basis_amount=Decimal("10000000.00"),
            )
        ],
    )
    # Under REDUCE_DEAL_BASIS: LP-01 keeps 50% of 10M = 5M (not 62.5% = 6.25M);
    # with 10% discount on 2% -> 1.8% * 0.25 * 5M = 22,500.00
    # LP-02 keeps 30% of 10M = 3M -> 2% * 0.25 * 3M = 15,000.00
    # LP-03 excused -> 0.00
    items = [
        NoticeLineItem(item_id="1", partner_id="LP-01", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("22500.00")),
        NoticeLineItem(item_id="2", partner_id="LP-02", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("15000.00")),
        NoticeLineItem(item_id="3", partner_id="LP-03", category=ItemCategory.MANAGEMENT_FEE, reported_amount=ZERO),
    ]
    rep = verify_fee_notice(terms, items)
    assert rep.verification_status == VerificationStatus.VERIFIED
    assert rep.items[0].calculation_proof is not None
    assert rep.items[0].calculation_proof.fee_base_amount == Decimal("5000000.00")
    assert rep.items[1].calculation_proof is not None
    assert rep.items[1].calculation_proof.fee_base_amount == Decimal("3000000.00")


def test_currency_safe_rollup_dedup_and_forecast_consistency(tmp_path: Path):
    cfg = _override_settings(tmp_path)
    try:
        client = TestClient(app)
        store = PeCheckStore(cfg.pecheck_db_path)

        usd_fund = build_term_sheet_from_template("ILPA_2020_WOF", fund_id="F-USD", fund_name="USD Fund", currency="USD").model_copy(
            update={"day_count": DayCountConvention.QUARTERLY_1_4, "step_down_trigger": StepDownTrigger.NONE, "step_down_date": None}
        )
        gbp_fund = build_term_sheet_from_template("ILPA_2020_WOF", fund_id="F-GBP", fund_name="GBP Fund", currency="GBP").model_copy(
            update={"day_count": DayCountConvention.QUARTERLY_1_4, "step_down_trigger": StepDownTrigger.NONE, "step_down_date": None}
        )
        store.save_fund(usd_fund)
        store.save_fund(gbp_fund)

        # Verify USD fund twice -> latest-run dedup must count only 1 run's open variance
        usd_items = [
            NoticeLineItem(item_id="U1", partner_id="LP-01", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("255000.00")),
            NoticeLineItem(item_id="U2", partner_id="LP-02", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("147000.00")),
            NoticeLineItem(item_id="U3", partner_id="LP-03", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("98000.00")),
        ]
        gbp_items = [
            NoticeLineItem(item_id="G1", partner_id="LP-01", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("250000.00")),
            NoticeLineItem(item_id="G2", partner_id="LP-02", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("147000.00")),
            NoticeLineItem(item_id="G3", partner_id="LP-03", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("98000.00")),
        ]
        rep_u1 = verify_fee_notice(usd_fund, usd_items)
        rep_u2 = verify_fee_notice(usd_fund, usd_items)
        rep_g1 = verify_fee_notice(gbp_fund, gbp_items)
        store.save_report(rep_u1, term_sheet=usd_fund)
        store.save_report(rep_u2, term_sheet=usd_fund)
        store.save_report(rep_g1, term_sheet=gbp_fund)

        rollup = store.get_portfolio_rollup(available_cash=Decimal("15000000.00"))
        assert rollup["mixed_currencies"] is True
        assert rollup["open_variance_by_currency"]["USD"] == "10000.00"
        assert rollup["open_variance_by_currency"]["GBP"] == "5000.00"

        # Single-fund forecast matches between Home rollup and /api/forecast/run
        store.delete_fund("F-GBP")
        rollup_usd = store.get_portfolio_rollup(available_cash=Decimal("15000000.00"))
        fc_res = client.post("/api/forecast/run", json={"term_sheet": usd_fund.model_dump(mode="json"), "available_cash": "15000000.00"})
        assert fc_res.status_code == 200
        assert rollup_usd["liquidity"]["next_4q_calls_base"] == fc_res.json()["cashflow_forecast"]["next_4q_calls_base"]
    finally:
        app.dependency_overrides.clear()


def test_idempotency_batch_dedup_signoff_lock_and_validation(tmp_path: Path):
    _override_settings(tmp_path)
    try:
        client = TestClient(app)

        # 1. Batch demo run twice -> second run skips 2 duplicates and maps INSIGHT to INSIGHT-SYNTH-2023
        b1 = client.post("/api/control/batch-run?demo=true").json()
        assert b1["counts"]["EXCEPTIONS"] == 2
        assert b1["counts"]["QUARANTINED"] == 1
        matched_ids = {j.get("matched_fund_id") for j in b1["jobs"]}
        assert "INSIGHT-SYNTH-2023" in matched_ids
        assert "TZP-SYNTH-2025" in matched_ids

        b2 = client.post("/api/control/batch-run?demo=true").json()
        assert b2["counts"]["SKIPPED_DUPLICATE"] == 2

        # 2. Negative GP commitment -> 422 validation error (never HTTP 500)
        fx = client.get("/api/sec-cases/TZP_2025/fixture").json()
        bad_ts = dict(fx["term_sheet"])
        bad_partners = list(bad_ts["partners"])
        bad_partners[0] = {**bad_partners[0], "commitment_usd": "-5000000.00"}
        bad_ts["partners"] = bad_partners
        r_bad = client.post("/api/fees/verify-custom", json={"term_sheet": bad_ts, "notice_items": fx["notice_items"]})
        assert r_bad.status_code == 422

        # 3. Sign-off locks item & removes from Home action_queue
        runs = client.get("/api/audit-ledger").json()["runs"]
        tzp_run = next(r for r in runs if r["fund_id"] == "TZP-SYNTH-2025")
        so_ok = client.post(
            "/api/control/signoff",
            json={"run_id": tzp_run["run_id"], "item_id": "TZP-01", "fund_id": "TZP-SYNTH-2025", "preparer": "alice", "reviewer": "bob"},
        )
        assert so_ok.status_code == 200
        # Repeat sign-off on same item -> 422 locked
        so_dup = client.post(
            "/api/control/signoff",
            json={"run_id": tzp_run["run_id"], "item_id": "TZP-01", "fund_id": "TZP-SYNTH-2025", "preparer": "alice", "reviewer": "charlie"},
        )
        assert so_dup.status_code == 422

        queue = client.get("/api/home/summary").json()["action_queue"]
        assert not any(q["run_id"] == tzp_run["run_id"] and q["item_id"] == "TZP-01" for q in queue)

        # 4. Offline-proof & deployment-mode leak zero OS paths
        op = client.get("/api/system/offline-proof")
        assert op.status_code == 200
        assert "outbound_network_requests" not in op.json(), "a fixed value is not a measurement"
        dm = client.get("/api/system/deployment-mode").json()
        assert "\\" not in dm["sqlite_path"] and "/" not in dm["sqlite_path"]
    finally:
        app.dependency_overrides.clear()


def test_honest_counterfactuals_lpa_extractor_and_pdf_parser(tmp_path: Path):
    # 1. Unexplainable break -> never claims exact reproduction
    terms = build_term_sheet_from_template("ILPA_2020_WOF", currency="EUR").model_copy(
        update={"day_count": DayCountConvention.QUARTERLY_1_4, "step_down_trigger": StepDownTrigger.NONE, "step_down_date": None}
    )
    items = [
        NoticeLineItem(item_id="E1", partner_id="LP-01", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("-123.456")),
        NoticeLineItem(item_id="E2", partner_id="LP-02", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("147000.00")),
        NoticeLineItem(item_id="E3", partner_id="LP-03", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("98000.00")),
    ]
    rep = verify_fee_notice(terms, items)
    assert rep.warnings  # sub-cent rounding warning present
    hyps = investigate_fee_breaks(terms, items, rep)
    assert all(not h.exact_match for h in hyps)
    assert all("reproduces" not in h.evidence.lower() for h in hyps)
    ans = select_template_and_facts(rep, "Why did it break?", hypotheses=hyps)
    assert "UNCLASSIFIED" in ans.rendered_answer

    # 2. LPA extractor preserves pre vs post rate roles
    lpa_txt = (
        "Management Fee: 1.75% p.a. of commitments quarterly in arrears; "
        "80% monitoring-fee offset; step-down to 1.25% of invested capital after 31 Dec 2028."
    )
    draft = extract_lpa_terms(lpa_txt)
    assert draft.proposed_fields["annual_fee_rate_pre"] == "0.0175"
    assert draft.proposed_fields["annual_fee_rate_post"] == "0.0125"
    assert draft.proposed_fields["offset_percentage"] == "0.80"
    assert draft.proposed_fields["step_down_date"] == "2028-12-31"

    # 3. Single-investor real-world PDF without LP-01 token
    pdf_p = tmp_path / "real_lp_notice.pdf"
    doc = fitz.open()
    pg = doc.new_page()
    pg.insert_text((72, 72), "Limited Partner: Sample Teachers Pension\nQuarterly Management Fee Due: $233,600.00\n")
    doc.save(str(pdf_p))
    doc.close()
    staged = extract_staged_pdf_notice(pdf_p)
    assert len(staged["staged_items"]) == 1
    assert staged["staged_items"][0]["partner_id"] == "Sample Teachers Pension"
    assert staged["staged_items"][0]["reported_amount"] == "233600.00"


def test_live_formula_excel_workpaper(tmp_path: Path):
    terms = build_term_sheet_from_template("ILPA_2020_WOF").model_copy(
        update={"day_count": DayCountConvention.QUARTERLY_1_4, "step_down_trigger": StepDownTrigger.NONE, "step_down_date": None}
    )
    items = [
        NoticeLineItem(item_id="1", partner_id="LP-01", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("255000.00")),
        NoticeLineItem(item_id="2", partner_id="LP-02", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("147000.00")),
        NoticeLineItem(item_id="3", partner_id="LP-03", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("98000.00")),
    ]
    rep = verify_fee_notice(terms, items)
    out = build_fee_exception_excel(rep, tmp_path / "workpaper.xlsx", anonymize=True)

    wb = openpyxl.load_workbook(out, data_only=False)
    ws1 = wb["1_Executive_Summary"]
    ws2 = wb["2_Item_Exceptions"]
    ws3 = wb["3_ILPA_v2_Fee_Schedule"]

    assert "Confidential Private Fund" in str(ws1["A1"].value)
    assert str(ws1["B12"].value).startswith("=SUMPRODUCT('2_Item_Exceptions'!D2:")
    assert str(ws2["F2"].value).startswith("=ROUND(D2-E2,2)")
    assert str(ws3["F2"].value).startswith("=ROUND(C2*D2*E2,2)")
    assert str(ws3["M2"].value).startswith("=MAX(0,ROUND(F2-I2-K2+L2,2))")
    assert str(ws3["O2"].value) == "=ROUND(M2-N2,2)"

    # Ensure zero internal SEC_ tags leak into any cell
    for ws in (ws1, ws2, ws3):
        for row in ws.iter_rows(values_only=True):
            for val in row:
                if isinstance(val, str):
                    assert "SEC_" not in val
