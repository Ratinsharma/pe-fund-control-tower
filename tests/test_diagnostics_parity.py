"""Parity tests for Python `pe_control_tower.core.diagnostics`."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest

from pe_control_tower.core import diagnostics
from pe_control_tower.core.fee_verifier import _compute_partner_fee_and_offset_pool
from pe_control_tower.schemas.fee_terms import (
    DayCountConvention,
    FeeBasisType,
    FeeTermSheet,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
    StepDownTrigger,
)


def _pair_terms() -> FeeTermSheet:
    return FeeTermSheet(
        fund_id="PAIR-1",
        fund_name="Pair Fund",
        period_label="Q3 2026",
        period_start=date(2026, 7, 1),
        period_end=date(2026, 9, 30),
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.COMMITTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.02"),
        annual_fee_rate_post=Decimal("0.02"),
        step_down_trigger=StepDownTrigger.NONE,
        day_count=DayCountConvention.ACT_365,
        fee_waiver_amount=Decimal("50000.00"),
        partners=[
            PartnerFeeOverride(
                partner_id="LP-01",
                commitment_usd=Decimal("100000000.00"),
                fee_discount_pct=Decimal("0.05"),
            )
        ],
    )


def test_find_cause_pair_matches_unique_two_mistake_combo() -> None:
    terms = _pair_terms()
    billed = Decimal("504109.59")

    single = diagnostics.test_rule_hypotheses(terms, "LP-01", billed)
    assert not any(r.matches_billed for r in single)

    pair = diagnostics.find_cause_pair(terms, "LP-01", billed)
    assert pair.status == "MATCHED_PAIR"
    assert pair.matching_pair_count == 1
    assert pair.pair is not None
    assert pair.pair.first == "DISCOUNT_NOT_APPLIED"
    assert pair.pair.second == "WAIVER_NOT_APPLIED"
    assert pair.pair.combined_net_fee == billed


def test_excused_investment_left_in_hypothesis() -> None:
    terms = FeeTermSheet(
        fund_id="EXC-1",
        fund_name="Excused Fund",
        period_label="Q3 2026",
        period_start=date(2026, 7, 1),
        period_end=date(2026, 9, 30),
        fee_basis_pre_step_down=FeeBasisType.INVESTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.INVESTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.02"),
        annual_fee_rate_post=Decimal("0.02"),
        step_down_trigger=StepDownTrigger.NONE,
        day_count=DayCountConvention.ACT_365,
        partners=[
            PartnerFeeOverride(
                partner_id="LP-01",
                commitment_usd=Decimal("100000000.00"),
                excused_deal_ids=["D-1"],
            )
        ],
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="I-1",
                deal_id="D-1",
                portfolio_company="Excused Co",
                fee_type="OTHER",
                gross_amount=Decimal("0"),
                lpa_basis_amount=Decimal("36500000.00"),
            ),
            PortfolioCompanyFeeInput(
                item_id="I-2",
                deal_id="D-2",
                portfolio_company="Active Co",
                fee_type="OTHER",
                gross_amount=Decimal("0"),
                lpa_basis_amount=Decimal("36500000.00"),
            ),
        ],
    )
    without_excuse = terms.model_copy(
        update={"partners": [terms.partners[0].model_copy(update={"excused_deal_ids": []})]}
    )
    fees, *_ = _compute_partner_fee_and_offset_pool(without_excuse)
    billed_with_excused_left_in = fees["LP-01"]

    results = diagnostics.test_rule_hypotheses(terms, "LP-01", billed_with_excused_left_in)
    hit = [r for r in results if r.code == "EXCUSED_INVESTMENT_LEFT_IN"]
    assert len(hit) == 1
    assert hit[0].matches_billed is True


def test_backsolve_round_discount() -> None:
    terms = FeeTermSheet(
        fund_id="DISC-1",
        fund_name="Discount Fund",
        period_label="Q3 2026",
        period_start=date(2026, 7, 1),
        period_end=date(2026, 9, 30),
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
                fee_discount_pct=Decimal("0"),
            )
        ],
    )
    # 10% discount on 504,109.59 = 453,698.63
    found = diagnostics.backsolve_round_discount(terms, "LP-01", Decimal("453698.63"))
    assert found.matched is True
    assert found.discount_pct == Decimal("0.1")
    assert found.predicted_net_fee == Decimal("453698.63")

    missed = diagnostics.backsolve_round_discount(terms, "LP-01", Decimal("412345.67"))
    assert missed.matched is False
    assert missed.discount_pct is None


def test_evaluate_open_question_readings_range() -> None:
    terms = FeeTermSheet(
        fund_id="LP11",
        fund_name="Open Question Fund",
        period_label="Q3 2026",
        period_start=date(2026, 7, 1),
        period_end=date(2026, 9, 30),
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.COMMITTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.02"),
        annual_fee_rate_post=Decimal("0.02"),
        step_down_trigger=StepDownTrigger.NONE,
        day_count=DayCountConvention.ACT_365,
        partners=[PartnerFeeOverride(partner_id="LP-11", commitment_usd=Decimal("43500000.00"))],
    )
    res = diagnostics.evaluate_open_question_readings(
        terms,
        "LP-11",
        [
            ("No discount", {"partners": [PartnerFeeOverride(partner_id="LP-11", commitment_usd=Decimal("43500000.00"), fee_discount_pct=Decimal("0"))]}),
            ("5% discount", {"partners": [PartnerFeeOverride(partner_id="LP-11", commitment_usd=Decimal("43500000.00"), fee_discount_pct=Decimal("0.05"))]}),
        ],
    )
    assert res.low_net_fee == Decimal("208323.29")
    assert res.high_net_fee == Decimal("219287.67")
    with pytest.raises(ValueError):
        diagnostics.evaluate_open_question_readings(terms, "LP-11", [])


def test_compute_daily_fee_series_with_events() -> None:
    terms = FeeTermSheet(
        fund_id="DAILY",
        fund_name="Daily Fund",
        period_label="Q3 2026",
        period_start=date(2026, 7, 1),
        period_end=date(2026, 9, 30),
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.COMMITTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.02"),
        annual_fee_rate_post=Decimal("0.02"),
        step_down_trigger=StepDownTrigger.NONE,
        day_count=DayCountConvention.ACT_365,
        partners=[PartnerFeeOverride(partner_id="LP-01", commitment_usd=Decimal("36500000.00"))],
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="I-1",
                deal_id="D-1",
                portfolio_company="Alpha Co",
                fee_type="OTHER",
                gross_amount=Decimal("0"),
                lpa_basis_amount=Decimal("10000000.00"),
                event_type="ACQUISITION",
                effective_date=date(2026, 8, 15),
            )
        ],
    )
    series = diagnostics.compute_daily_fee_series(terms, "LP-01")
    assert len(series) == 92
    assert series[0].basis_amount == Decimal("36500000.00")
    assert series[0].annual_rate == Decimal("0.02")
    assert series[0].daily_fee == Decimal("2000.00")
    assert series[-1].cumulative_fee == Decimal("184000.00")
    aug15 = [p for p in series if p.day == date(2026, 8, 15)][0]
    assert aug15.events == ("ACQUISITION:Alpha Co",)


def test_compute_quarter_bridge_reconciles() -> None:
    prior = FeeTermSheet(
        fund_id="BR-1",
        fund_name="Bridge Fund",
        period_label="Q3 2026",
        period_start=date(2026, 7, 1),
        period_end=date(2026, 9, 30),
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.COMMITTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.02"),
        annual_fee_rate_post=Decimal("0.02"),
        step_down_trigger=StepDownTrigger.NONE,
        day_count=DayCountConvention.ACT_365,
        partners=[PartnerFeeOverride(partner_id="LP-01", commitment_usd=Decimal("100000000.00"))],
    )
    current = prior.model_copy(
        update={
            "period_label": "Q4 2026",
            "period_start": date(2026, 10, 1),
            "period_end": date(2026, 12, 31),
            "annual_fee_rate_pre": Decimal("0.015"),
            "annual_fee_rate_post": Decimal("0.015"),
            "fee_waiver_amount": Decimal("25000.00"),
            "prior_period_true_up": Decimal("-1000.00"),
            "partners": [
                PartnerFeeOverride(
                    partner_id="LP-01",
                    commitment_usd=Decimal("100000000.00"),
                    fee_discount_pct=Decimal("0.05"),
                )
            ],
        }
    )
    bridge = diagnostics.compute_quarter_bridge(prior, current, "LP-01")
    assert bridge.reconciled is True
    assert [s.label for s in bridge.steps] == [
        "days",
        "rate",
        "basis",
        "discounts",
        "credits",
        "waiver",
        "true_up",
    ]
    assert bridge.prior_net_fee + sum((s.delta for s in bridge.steps), Decimal("0")) == bridge.current_net_fee
