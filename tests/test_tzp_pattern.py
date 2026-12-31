"""Synthetic fee-offset pattern modelled on SEC administrative order IA-6908 (TZP).

Moved from fixtures/sec_cases.py during Step 0 cleanup so the kept Python test
suite preserves the synthetic TZP pattern referenced in docs/identity-and-claims.md.
All fund names, investors, commitments and dollar figures here are invented.
"""

from datetime import date
from decimal import Decimal

from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.schemas.fee_terms import (
    AdversarialTrapChecks,
    BasisLevel,
    DayCountConvention,
    FeeBasisType,
    FeeTermSheet,
    OffsetDuplicationRule,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
    StepDownTrigger,
    VerificationPerspective,
)
from pe_control_tower.schemas.verification import (
    ItemCategory,
    NoticeLineItem,
    SourceCellRef,
    VerificationStatus,
)


def test_tzp_deferred_interest_omitted_from_offset_is_flagged() -> None:
    terms = FeeTermSheet(
        fund_id="TZP-SYNTH-2025",
        fund_name="TZP Synthetic Buyout Fund II, L.P. (SEC IA-6908 Pattern)",
        lpa_version="TZP-LPA-2019",
        perspective=VerificationPerspective.GP_PRE_RELEASE,
        period_label="Q2 2025",
        period_start=date(2025, 4, 1),
        period_end=date(2025, 6, 30),
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.INVESTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0200"),
        annual_fee_rate_post=Decimal("0.0150"),
        step_down_trigger=StepDownTrigger.NONE,
        day_count=DayCountConvention.QUARTERLY_1_4,
        basis_level=BasisLevel.PORTFOLIO_COMPANY_LEVEL,
        offset_percentage=Decimal("1.00"),
        offset_sources=["TRANSACTION", "MONITORING", "DEFERRED_INTEREST"],
        offset_duplication_rule=OffsetDuplicationRule.NO_DUPLICATION_ACROSS_FUNDS,
        partners=[
            PartnerFeeOverride(
                partner_id="GP-01",
                partner_name="Sample GP LLC",
                commitment_usd=Decimal("5000000.00"),
                is_gp=True,
                fee_exempt=True,
            ),
            PartnerFeeOverride(
                partner_id="LP-01",
                partner_name="State Pension Plan",
                commitment_usd=Decimal("100000000.00"),
            ),
            PartnerFeeOverride(
                partner_id="LP-02",
                partner_name="Endowment Partner",
                commitment_usd=Decimal("100000000.00"),
            ),
        ],
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="TZP-TXN-01",
                portfolio_company="PortCo Alpha",
                fee_type="TRANSACTION",
                gross_amount=Decimal("200000.00"),
                deferred_interest_amount=Decimal("120000.00"),
                fund_ownership_share=Decimal("1.0"),
                affiliated_fund_count=2,
                lpa_basis_amount=Decimal("80000000.00"),
            )
        ],
        traps=AdversarialTrapChecks(
            include_deferred_fee_interest_in_offset=True,
            prevent_cross_fund_offset_duplication=True,
        ),
    )

    # Hand-worked expected figures per LP (2 fee-paying LPs, $100M each, 2%/yr QUARTERLY_1_4):
    #   Gross fee = 100,000,000 * 0.02 / 4 = 500,000.00
    #   Offset pool = 200,000.00 + 120,000.00 deferred interest = 320,000.00
    #   Offset per LP = 320,000.00 / 2 = 160,000.00 -> Expected net = 340,000.00
    #   Billed omits deferred interest: 500,000.00 - 100,000.00 = 400,000.00 (+60,000.00 each)
    items = [
        NoticeLineItem(
            item_id="TZP-01",
            partner_id="GP-01",
            partner_name="Sample GP LLC",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=Decimal("0.00"),
            description="GP exempt",
            source_ref=SourceCellRef(
                file_name="tzp_q2_2025.xlsx",
                sheet_name="FeeNotice",
                cell_ref="D2",
                raw_value="0.00",
            ),
        ),
        NoticeLineItem(
            item_id="TZP-02",
            partner_id="LP-01",
            partner_name="State Pension Plan",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=Decimal("400000.00"),
            description="Management fee net of offset (deferred interest omitted)",
            source_ref=SourceCellRef(
                file_name="tzp_q2_2025.xlsx",
                sheet_name="FeeNotice",
                cell_ref="D3",
                raw_value="400000.00",
            ),
        ),
        NoticeLineItem(
            item_id="TZP-03",
            partner_id="LP-02",
            partner_name="Endowment Partner",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=Decimal("400000.00"),
            description="Management fee net of offset (deferred interest omitted)",
            source_ref=SourceCellRef(
                file_name="tzp_q2_2025.xlsx",
                sheet_name="FeeNotice",
                cell_ref="D4",
                raw_value="400000.00",
            ),
        ),
    ]

    report = verify_fee_notice(terms, items)
    assert report.verification_status == VerificationStatus.DISAGREEMENTS_FOUND
    by_partner = {r.partner_id: r for r in report.items}
    for lp in ("LP-01", "LP-02"):
        assert by_partner[lp].expected_amount == Decimal("340000.00")
        assert by_partner[lp].variance == Decimal("60000.00")
