"""Rate caps (Claude Opus final, step 1): >10%/yr is a percent trap, refused.

Rates are stored as decimals: 1.5% is Decimal("0.015"), never 1.5.
"""
from datetime import date
from decimal import Decimal

import pytest
from pydantic import ValidationError

from pe_control_tower.schemas.fee_terms import FeeTermSheet, PartnerFeeOverride


def _terms(**patch):
    base = dict(
        fund_id="F",
        fund_name="F",
        period_label="Q1 2027",
        period_start=date(2027, 1, 1),
        period_end=date(2027, 3, 31),
    )
    return FeeTermSheet(**{**base, **patch})


def test_annual_rate_above_10_percent_refused():
    with pytest.raises(ValidationError):
        _terms(annual_fee_rate_pre=Decimal("0.11"))
    with pytest.raises(ValidationError):
        _terms(annual_fee_rate_post=Decimal("1.5"))  # percent trap: 150%


def test_rate_override_above_10_percent_refused():
    with pytest.raises(ValidationError):
        PartnerFeeOverride(
            partner_id="LP-01",
            commitment_usd=Decimal("10000000"),
            fee_rate_override=Decimal("0.5"),
        )


def test_sensible_rates_still_accepted():
    terms = _terms(annual_fee_rate_pre=Decimal("0.02"), annual_fee_rate_post=Decimal("0.015"))
    assert terms.annual_fee_rate_pre == Decimal("0.02")
