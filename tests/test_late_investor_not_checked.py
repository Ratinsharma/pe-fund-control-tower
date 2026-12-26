"""Late-investor catch-up lines without a formula entry must be marked not checked."""

from __future__ import annotations

import datetime as dt
from decimal import Decimal

from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.schemas.fee_terms import (
    DayCountConvention,
    FeeBasisType,
    FeeTermSheet,
    PartnerFeeOverride,
    StepDownTrigger,
)
from pe_control_tower.schemas.verification import (
    CoverageStatus,
    ItemCategory,
    NoticeLineItem,
    VarianceBucket,
)


def test_late_investor_catch_up_line_is_not_checked_when_absent_from_map() -> None:
    # 365-day year, Q3 2026 (92 days), $100m @ 2% = 504,109.59
    terms = FeeTermSheet(
        fund_id="LATE-1",
        fund_name="Late Investor Fund",
        period_label="Q3 2026",
        period_start=dt.date(2026, 7, 1),
        period_end=dt.date(2026, 9, 30),
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.COMMITTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.02"),
        annual_fee_rate_post=Decimal("0.02"),
        step_down_trigger=StepDownTrigger.NONE,
        day_count=DayCountConvention.ACT_365,
        partners=[
            PartnerFeeOverride(
                partner_id="LP-01",
                commitment_usd=Decimal("100000000.00"),
            )
        ],
    )
    report = verify_fee_notice(
        terms,
        [
            NoticeLineItem(
                item_id="FEE-1",
                partner_id="LP-01",
                category=ItemCategory.MANAGEMENT_FEE,
                reported_amount=Decimal("504109.59"),
            ),
            NoticeLineItem(
                item_id="CATCH-1",
                partner_id="LP-01",
                category=ItemCategory.EQUALIZATION_PRINCIPAL,
                reported_amount=Decimal("991780.82"),
            ),
        ],
    )
    fee_line = next(i for i in report.items if i.item_id == "FEE-1")
    catch_line = next(i for i in report.items if i.item_id == "CATCH-1")
    assert fee_line.coverage_status == CoverageStatus.VERIFIED_FULL
    assert fee_line.expected_amount == Decimal("504109.59")
    assert catch_line.coverage_status == CoverageStatus.NOT_EVALUATED
    assert catch_line.variance_bucket == VarianceBucket.UNVERIFIED
    assert catch_line.expected_amount is None
    assert catch_line.variance is None
    assert catch_line.explanation == "Not checked: Caliper does not calculate late-investor catch-up."
