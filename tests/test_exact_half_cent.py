"""Regression tests for exact half-cent rounding on repeating day-count fractions."""

from __future__ import annotations

import datetime as dt
from decimal import Decimal

from pe_control_tower.core.fee_verifier import _compute_partner_fee_and_offset_pool
from pe_control_tower.schemas.fee_terms import (
    DayCountConvention,
    FeeBasisType,
    FeeTermSheet,
    PartnerFeeOverride,
    StepDownTrigger,
)


def test_exact_half_cent_rounds_up_30_360() -> None:
    # 2026-07-11..2026-10-08 under 30/360 = 88/360 = 11/45
    # 157,908,375 * 0.0146 * 88/360 = 112,711,489/200 = 563,557.445 exactly
    # ROUND_HALF_UP(563,557.445) = 563,557.45 (28-digit Decimal truncation gives 563,557.44)
    terms = FeeTermSheet(
        fund_id="HALF-CENT-30-360",
        fund_name="Half Cent 30/360",
        period_label="P1",
        period_start=dt.date(2026, 7, 11),
        period_end=dt.date(2026, 10, 8),
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.COMMITTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0258"),
        annual_fee_rate_post=Decimal("0.0146"),
        step_down_trigger=StepDownTrigger.NONE,
        day_count=DayCountConvention.THIRTY_360,
        partners=[
            PartnerFeeOverride(
                partner_id="LP-01",
                commitment_usd=Decimal("157908375"),
            )
        ],
    )
    fees, _, _, proofs, _, _, _ = _compute_partner_fee_and_offset_pool(
        terms.model_copy(update={"annual_fee_rate_pre": Decimal("0.0146")})
    )
    assert proofs["LP-01"].gross_fee == Decimal("563557.45")
    assert fees["LP-01"] == Decimal("563557.45")


def test_exact_half_cent_rounds_up_quarterly_1_4() -> None:
    # 2022-02-23..2022-03-06 = 12 days in Q1 2022 (90 days) -> 12/90/4 = 1/30
    # 105,638,370 * 0.0150 * 1/30 = 10,563,837/200 = 52,819.185 exactly
    # ROUND_HALF_UP(52,819.185) = 52,819.19 (28-digit Decimal truncation gives 52,819.18)
    terms = FeeTermSheet(
        fund_id="HALF-CENT-Q14",
        fund_name="Half Cent Quarterly",
        period_label="P1",
        period_start=dt.date(2022, 2, 23),
        period_end=dt.date(2022, 3, 6),
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.COMMITTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0150"),
        annual_fee_rate_post=Decimal("0.0150"),
        step_down_trigger=StepDownTrigger.NONE,
        day_count=DayCountConvention.QUARTERLY_1_4,
        partners=[
            PartnerFeeOverride(
                partner_id="LP-03",
                commitment_usd=Decimal("105638370"),
            )
        ],
    )
    fees, _, _, proofs, _, _, _ = _compute_partner_fee_and_offset_pool(terms)
    assert proofs["LP-03"].gross_fee == Decimal("52819.19")
    assert fees["LP-03"] == Decimal("52819.19")
