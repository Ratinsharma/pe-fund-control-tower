"""SEC Enforcement Fixture Tests, Break Detective, LP-Only, Rounding Cap & Importer."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import openpyxl
import pytest

from pe_control_tower.agents.break_detective import investigate_fee_breaks
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.fixtures.sec_cases import export_sec_fixture_xlsx, get_sec_fixture
from pe_control_tower.importers.excel_csv_importer import import_notice_file
from pe_control_tower.schemas.fee_terms import FeeTermSheet, PartnerFeeOverride, VerificationPerspective
from pe_control_tower.schemas.verification import (
    AmendmentStatus,
    BlockingFlag,
    CoverageStatus,
    ItemCategory,
    NoticeLineItem,
    VarianceBucket,
)


@pytest.mark.parametrize(
    ("case_id", "expected_var", "expected_hyp"),
    [
        ("TZP_2025", Decimal("120000.00"), "CF-TZP-DEFERRED-INTEREST"),
        ("INSIGHT_2023", Decimal("75000.00"), "CF-WRITEDOWN-IGNORED"),
        ("EIC_2022", Decimal("275000.00"), "CF-MISSED-STEP-DOWN"),
    ],
)
def test_sec_fixtures_and_break_detective(case_id: str, expected_var: Decimal, expected_hyp: str):
    fx = get_sec_fixture(case_id)
    rep = verify_fee_notice(fx.term_sheet, fx.notice_items)
    assert rep.disagreement_count == 2
    assert rep.total_material_variance == expected_var
    assert len(rep.audit_inquiry_letters) == 2
    assert rep.manifest_sha256

    hyps = investigate_fee_breaks(fx.term_sheet, fx.notice_items, rep)
    assert any(h.hypothesis_id == expected_hyp and h.exact_match for h in hyps)


def test_lp_only_missing_disclosure_and_provisional_amendments():
    terms = FeeTermSheet(
        fund_id="LP-TEST",
        fund_name="LP Perspective Test Fund",
        perspective=VerificationPerspective.LP_ONLY,
        period_label="Q1 2026",
        period_start=date(2026, 1, 1),
        period_end=date(2026, 3, 31),
        amendment_count_known=2,
        side_letters_provided_count=1,
        partners=[
            PartnerFeeOverride(partner_id="LP-01", commitment_usd=Decimal("10000000.00")),
        ],
    )
    items = [
        NoticeLineItem(
            item_id="OFF-01",
            partner_id="LP-01",
            category=ItemCategory.FEE_OFFSET,
            reported_amount=Decimal("5000.00"),
        )
    ]
    rep = verify_fee_notice(terms, items)
    assert rep.amendment_status == AmendmentStatus.PROVISIONAL_UNCONFIRMED_AMENDMENTS
    assert rep.not_evaluated_count == 1
    assert BlockingFlag.MISSING_DISCLOSURE in rep.items[0].blocking_flags
    assert rep.items[0].coverage_status == CoverageStatus.NOT_EVALUATED


def test_rounding_convention_delta_and_fund_cap():
    # 12 LPs each off by $0.05 -> aggregate $0.60 > $0.50 cap -> promoted to MATERIAL_DISAGREEMENT
    partners = [
        PartnerFeeOverride(partner_id=f"LP-{i:02d}", commitment_usd=Decimal("10000000.00"))
        for i in range(1, 13)
    ]
    terms = FeeTermSheet(
        fund_id="ROUND-TEST",
        fund_name="Rounding Cap Test",
        period_label="Q1 2026",
        period_start=date(2026, 1, 1),
        period_end=date(2026, 3, 31),
        day_count="QUARTERLY_1_4",
        partners=partners,
    )
    # Expected per LP = 10M * 2% * 0.25 = 50,000.00. Report 50,000.05 for each.
    items = [
        NoticeLineItem(
            item_id=f"R-{i:02d}",
            partner_id=f"LP-{i:02d}",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=Decimal("50000.05"),
        )
        for i in range(1, 13)
    ]
    rep = verify_fee_notice(terms, items)
    assert rep.disagreement_count == 12
    assert all(i.variance_bucket == VarianceBucket.MATERIAL_DISAGREEMENT for i in rep.items)

    # Only 2 LPs off by $0.04 -> aggregate $0.08 <= $0.50 -> stays ROUNDING_CONVENTION_DELTA
    items_ok = [
        NoticeLineItem(
            item_id=f"R-{i:02d}",
            partner_id=f"LP-{i:02d}",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=Decimal("50000.04") if i <= 2 else Decimal("50000.00"),
        )
        for i in range(1, 13)
    ]
    rep_ok = verify_fee_notice(terms, items_ok)
    assert rep_ok.disagreement_count == 0
    assert rep_ok.rounding_delta_count == 2


def test_xlsx_export_import_roundtrip_and_subtotal_gate(tmp_path: Path):
    xlsx_path = export_sec_fixture_xlsx("TZP_2025", tmp_path / "tzp.xlsx")
    imp = import_notice_file(xlsx_path)
    assert imp.subtotal_tied is True
    assert len(imp.items) == 3
    assert imp.items[1].source_ref is not None
    assert imp.items[1].source_ref.cell_ref == "E3"

    # Corrupt stated subtotal -> fail closed
    wb = openpyxl.load_workbook(xlsx_path)
    ws = wb["FeeNotice"]
    ws["E5"] = Decimal("999.00")
    wb.save(xlsx_path)

    with pytest.raises(ValueError, match="Subtotal tie-out failed"):
        import_notice_file(xlsx_path)
