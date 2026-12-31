"""Pure-Decimal Lifetime Fee & Takahashi-Alexander Cash-Flow / Liquidity Forecaster (zero float).

Runs off the same FeeTermSheet and Decimal primitives as verify_fee_notice so
fee checks, lifetime cost ledgers, and liquidity pacing never disagree.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Sequence

from pe_control_tower.core.money import ZERO, D, decimal_pow, q_cents, q_rate
from pe_control_tower.schemas.fee_terms import FeeBasisType, FeeTermSheet


@dataclass(frozen=True)
class QuarterlyFeeProjection:
    quarter_index: int
    quarter_label: str
    phase: str
    fee_basis_amount: Decimal
    annual_rate: Decimal
    gross_fee: Decimal
    expected_offset: Decimal
    net_fee: Decimal
    cumulative_net_fee: Decimal


@dataclass(frozen=True)
class LifetimeFeeForecast:
    fund_id: str
    fund_name: str
    currency: str
    total_commitment: Decimal
    projected_quarters: int
    total_gross_fees: Decimal
    total_expected_offsets: Decimal
    total_net_fees: Decimal
    gp_revenue_remaining: Decimal
    lp_fee_drag_pct: Decimal
    quarters: list[QuarterlyFeeProjection]


@dataclass(frozen=True)
class TakahashiQuarterPoint:
    quarter_index: int
    quarter_label: str
    scenario: str
    call_amount: Decimal
    distribution_amount: Decimal
    management_fee: Decimal
    ending_unfunded: Decimal
    ending_nav: Decimal


@dataclass(frozen=True)
class CashFlowForecast:
    fund_id: str
    fund_name: str
    currency: str
    current_quarter: int
    starting_unfunded: Decimal
    starting_nav: Decimal
    next_4q_calls_low: Decimal
    next_4q_calls_base: Decimal
    next_4q_calls_high: Decimal
    next_4q_distributions_base: Decimal
    assumptions: dict[str, str]
    low_band: list[TakahashiQuarterPoint]
    base_band: list[TakahashiQuarterPoint]
    high_band: list[TakahashiQuarterPoint]
    backtest_summary: dict[str, str]


@dataclass(frozen=True)
class HistoricalQuarterObservation:
    quarter_index: int
    quarter_label: str
    starting_unfunded: Decimal
    starting_nav: Decimal
    actual_call: Decimal
    actual_distribution: Decimal
    actual_ending_nav: Decimal


def _quarter_label(start_year: int, start_q: int, offset_q: int) -> str:
    total_q = (start_year * 4 + (start_q - 1)) + offset_q
    yr = total_q // 4
    q = (total_q % 4) + 1
    return f"Q{q} {yr}"


def _quarter_end_date(start_year: int, start_q: int, offset_q: int) -> date:
    total_q = (start_year * 4 + (start_q - 1)) + offset_q
    yr = total_q // 4
    q = (total_q % 4) + 1
    month_end = {1: (3, 31), 2: (6, 30), 3: (9, 30), 4: (12, 31)}[q]
    return date(yr, month_end[0], month_end[1])


def forecast_lifetime_fees(
    terms: FeeTermSheet,
    *,
    fund_term_years: int = 10,
    start_quarter_index: int = 1,
    expected_quarterly_offset: Decimal = ZERO,
    assumed_deployed_ratio_post_stepdown: Decimal = Decimal("0.75"),
) -> LifetimeFeeForecast:
    """Project quarterly management fees over remaining fund life from FeeTermSheet."""
    total_quarters = max(fund_term_years * 4, 1)
    remaining_quarters = max(total_quarters - start_quarter_index + 1, 1)

    fee_paying_comm = sum(
        (
            p.commitment_usd
            for p in terms.partners
            if not (p.fee_exempt or (p.is_gp and terms.traps.exclude_gp_commitment_from_fee_base))
        ),
        ZERO,
    )
    if fee_paying_comm == ZERO:
        fee_paying_comm = sum((p.commitment_usd for p in terms.partners), ZERO)

    active_invested = sum(
        (max(i.lpa_basis_amount - i.write_down_amount, ZERO) for i in terms.portfolio_fee_items),
        ZERO,
    )
    if active_invested == ZERO:
        active_invested = q_cents(fee_paying_comm * D(assumed_deployed_ratio_post_stepdown))

    start_q = ((terms.period_start.month - 1) // 3) + 1
    start_yr = terms.period_start.year
    off_per_q = q_cents(D(expected_quarterly_offset))

    rows: list[QuarterlyFeeProjection] = []
    cum_net = ZERO
    tot_gross = ZERO
    tot_off = ZERO

    for idx in range(remaining_quarters):
        q_num = start_quarter_index + idx
        q_end = _quarter_end_date(start_yr, start_q, idx)
        q_lbl = _quarter_label(start_yr, start_q, idx)
        is_post = terms.step_down_date is not None and q_end > terms.step_down_date

        rate = terms.annual_fee_rate_post if is_post else terms.annual_fee_rate_pre
        basis_type = terms.fee_basis_post_step_down if is_post else terms.fee_basis_pre_step_down
        if basis_type == FeeBasisType.COMMITTED_CAPITAL:
            basis_amt = q_cents(fee_paying_comm)
        else:
            # Gradual realization run-off after year 5 in post-step-down years
            years_post = max(Decimal(q_num - 20) / Decimal(4), ZERO)
            runoff = max(Decimal("1.00") - years_post * Decimal("0.12"), Decimal("0.20"))
            basis_amt = q_cents(active_invested * runoff)

        gross = q_cents(basis_amt * rate * Decimal("0.25"))
        applied_off = min(gross, q_cents(off_per_q * terms.offset_percentage))
        net = q_cents(max(gross - applied_off, ZERO))
        cum_net = q_cents(cum_net + net)
        tot_gross = q_cents(tot_gross + gross)
        tot_off = q_cents(tot_off + applied_off)

        rows.append(
            QuarterlyFeeProjection(
                quarter_index=q_num,
                quarter_label=q_lbl,
                phase="POST_STEP_DOWN" if is_post else "INVESTMENT_PERIOD",
                fee_basis_amount=basis_amt,
                annual_rate=rate,
                gross_fee=gross,
                expected_offset=applied_off,
                net_fee=net,
                cumulative_net_fee=cum_net,
            )
        )

    drag_pct = q_rate((cum_net / fee_paying_comm) * Decimal("100")) if fee_paying_comm > ZERO else ZERO
    return LifetimeFeeForecast(
        fund_id=terms.fund_id,
        fund_name=terms.fund_name,
        currency=terms.currency,
        total_commitment=q_cents(fee_paying_comm),
        projected_quarters=len(rows),
        total_gross_fees=tot_gross,
        total_expected_offsets=tot_off,
        total_net_fees=cum_net,
        gp_revenue_remaining=cum_net,
        lp_fee_drag_pct=drag_pct,
        quarters=rows,
    )


def _simulate_ta_band(
    *,
    scenario: str,
    start_year: int,
    start_q: int,
    current_quarter: int,
    total_quarters: int,
    unfunded: Decimal,
    nav: Decimal,
    annual_rc: Decimal,
    annual_growth: Decimal,
    annual_yield: Decimal,
    bow_factor: Decimal,
    fee_by_idx: dict[int, Decimal],
) -> list[TakahashiQuarterPoint]:
    u = q_cents(D(unfunded))
    n = q_cents(D(nav))
    q_rc = D(annual_rc) / Decimal("4")
    q_g = D(annual_growth) / Decimal("4")
    q_y = D(annual_yield) / Decimal("4")

    pts: list[TakahashiQuarterPoint] = []
    remaining = max(total_quarters - current_quarter + 1, 4)

    for idx in range(remaining):
        q_num = current_quarter + idx
        q_lbl = _quarter_label(start_year, start_q, idx)
        call_amt = q_cents(u * q_rc)
        u_next = q_cents(max(u - call_amt, ZERO))

        life_frac = min(D(q_num) / D(total_quarters), Decimal("1"))
        bow_rate = decimal_pow(life_frac, D(bow_factor)) / Decimal("4")
        rd = max(q_y, bow_rate)
        rd = min(rd, Decimal("0.35"))

        gross_nav = n * (Decimal("1") + q_g)
        dist_amt = q_cents(gross_nav * rd)
        fee_amt = fee_by_idx.get(q_num, ZERO)
        n_next = q_cents(max(gross_nav + call_amt - dist_amt - fee_amt, ZERO))

        pts.append(
            TakahashiQuarterPoint(
                quarter_index=q_num,
                quarter_label=q_lbl,
                scenario=scenario,
                call_amount=call_amt,
                distribution_amount=dist_amt,
                management_fee=fee_amt,
                ending_unfunded=u_next,
                ending_nav=n_next,
            )
        )
        u = u_next
        n = n_next
    return pts


def calibrate_and_backtest_forecast(
    history: Sequence[HistoricalQuarterObservation],
    *,
    fund_term_years: int = 10,
    default_rc: Decimal = Decimal("0.28"),
    default_growth: Decimal = Decimal("0.12"),
    default_yield: Decimal = Decimal("0.04"),
    bow_factor: Decimal = Decimal("2.5"),
) -> dict[str, str]:
    """Calibrate RC/growth from history and back-test trailing quarters (pure Decimal)."""
    if len(history) < 2:
        return {
            "calibrated_rc": str(default_rc),
            "calibrated_annual_growth": str(default_growth),
            "backtest_quarters": "0",
            "call_mae": "0.00",
            "band_containment_pct": "100.00",
            "status": "DEFAULT_UNOBSERVED",
        }

    # Split: train on first half (min 1Q), test on trailing quarters (up to 4Q)
    split_idx = max(1, len(history) - min(4, len(history) // 2))
    train = history[:split_idx]
    test = history[split_idx:]

    rc_samples = [
        (h.actual_call / h.starting_unfunded) * Decimal("4")
        for h in train
        if h.starting_unfunded > ZERO
    ]
    calib_rc = (
        q_rate(sum(rc_samples, ZERO) / D(len(rc_samples)))
        if rc_samples
        else default_rc
    )
    calib_rc = max(Decimal("0.05"), min(calib_rc, Decimal("0.85")))

    g_samples = [
        ((h.actual_ending_nav + h.actual_distribution - h.actual_call) / h.starting_nav - Decimal("1")) * Decimal("4")
        for h in train
        if h.starting_nav > ZERO
    ]
    calib_g = (
        q_rate(sum(g_samples, ZERO) / D(len(g_samples)))
        if g_samples
        else default_growth
    )
    calib_g = max(Decimal("-0.20"), min(calib_g, Decimal("0.35")))

    abs_errors: list[Decimal] = []
    in_band = 0
    for h in test:
        q_rc = calib_rc / Decimal("4")
        pred_base = q_cents(h.starting_unfunded * q_rc)
        pred_low = q_cents(h.starting_unfunded * (max(calib_rc - Decimal("0.10"), Decimal("0.04")) / Decimal("4")))
        pred_high = q_cents(h.starting_unfunded * (min(calib_rc + Decimal("0.12"), Decimal("0.95")) / Decimal("4")))
        abs_errors.append(abs(h.actual_call - pred_base))
        if pred_low <= h.actual_call <= pred_high:
            in_band += 1

    mae = q_cents(sum(abs_errors, ZERO) / D(len(abs_errors))) if abs_errors else ZERO
    contain = q_cents((D(in_band) / D(len(test))) * Decimal("100")) if test else Decimal("100.00")

    return {
        "calibrated_rc": str(q_rate(calib_rc)),
        "calibrated_annual_growth": str(q_rate(calib_g)),
        "backtest_quarters": str(len(test)),
        "call_mae": str(mae),
        "band_containment_pct": str(contain),
        "status": "CALIBRATED_BACKTESTED",
    }


def forecast_takahashi_alexander(
    terms: FeeTermSheet,
    *,
    starting_unfunded: Decimal,
    starting_nav: Decimal,
    current_quarter: int = 5,
    fund_term_years: int = 10,
    annual_rc: Decimal = Decimal("0.28"),
    annual_growth: Decimal = Decimal("0.12"),
    annual_yield: Decimal = Decimal("0.04"),
    bow_factor: Decimal = Decimal("2.5"),
    historical_observations: Sequence[HistoricalQuarterObservation] = (),
) -> CashFlowForecast:
    """Run pure-Decimal Takahashi-Alexander Low/Base/High pacing with fee tie-out."""
    bt = calibrate_and_backtest_forecast(
        historical_observations,
        fund_term_years=fund_term_years,
        default_rc=annual_rc,
        default_growth=annual_growth,
        default_yield=annual_yield,
        bow_factor=bow_factor,
    )
    use_rc = D(bt["calibrated_rc"]) if bt["status"] == "CALIBRATED_BACKTESTED" else D(annual_rc)
    use_g = D(bt["calibrated_annual_growth"]) if bt["status"] == "CALIBRATED_BACKTESTED" else D(annual_growth)

    fee_fc = forecast_lifetime_fees(terms, fund_term_years=fund_term_years, start_quarter_index=current_quarter)
    fee_map = {q.quarter_index: q.net_fee for q in fee_fc.quarters}

    total_quarters = max(fund_term_years * 4, current_quarter + 4)
    start_q = ((terms.period_start.month - 1) // 3) + 1
    start_yr = terms.period_start.year

    low_band = _simulate_ta_band(
        scenario="LOW_CALL_PACE",
        start_year=start_yr,
        start_q=start_q,
        current_quarter=current_quarter,
        total_quarters=total_quarters,
        unfunded=starting_unfunded,
        nav=starting_nav,
        annual_rc=max(use_rc - Decimal("0.10"), Decimal("0.04")),
        annual_growth=max(use_g - Decimal("0.04"), Decimal("-0.10")),
        annual_yield=D(annual_yield) + Decimal("0.02"),
        bow_factor=D(bow_factor),
        fee_by_idx=fee_map,
    )
    base_band = _simulate_ta_band(
        scenario="BASE_CASE",
        start_year=start_yr,
        start_q=start_q,
        current_quarter=current_quarter,
        total_quarters=total_quarters,
        unfunded=starting_unfunded,
        nav=starting_nav,
        annual_rc=use_rc,
        annual_growth=use_g,
        annual_yield=D(annual_yield),
        bow_factor=D(bow_factor),
        fee_by_idx=fee_map,
    )
    high_band = _simulate_ta_band(
        scenario="HIGH_CALL_STRESS",
        start_year=start_yr,
        start_q=start_q,
        current_quarter=current_quarter,
        total_quarters=total_quarters,
        unfunded=starting_unfunded,
        nav=starting_nav,
        annual_rc=min(use_rc + Decimal("0.12"), Decimal("0.95")),
        annual_growth=use_g + Decimal("0.03"),
        annual_yield=max(D(annual_yield) - Decimal("0.02"), Decimal("0.01")),
        bow_factor=D(bow_factor),
        fee_by_idx=fee_map,
    )

    return CashFlowForecast(
        fund_id=terms.fund_id,
        fund_name=terms.fund_name,
        currency=terms.currency,
        current_quarter=current_quarter,
        starting_unfunded=q_cents(D(starting_unfunded)),
        starting_nav=q_cents(D(starting_nav)),
        next_4q_calls_low=q_cents(sum((p.call_amount for p in low_band[:4]), ZERO)),
        next_4q_calls_base=q_cents(sum((p.call_amount for p in base_band[:4]), ZERO)),
        next_4q_calls_high=q_cents(sum((p.call_amount for p in high_band[:4]), ZERO)),
        next_4q_distributions_base=q_cents(sum((p.distribution_amount for p in base_band[:4]), ZERO)),
        assumptions={
            "model": "Takahashi-Alexander (2002) Pure-Decimal",
            "annual_rc": str(q_rate(use_rc)),
            "annual_growth": str(q_rate(use_g)),
            "annual_yield": str(D(annual_yield)),
            "bow_factor": str(D(bow_factor)),
            "fund_term_years": str(fund_term_years),
        },
        low_band=low_band,
        base_band=base_band,
        high_band=high_band,
        backtest_summary=bt,
    )


def build_portfolio_liquidity_view(
    forecasts: Sequence[CashFlowForecast],
    *,
    available_cash: Decimal = ZERO,
) -> dict[str, object]:
    """Aggregate Next-4Q LP cash-flow calls & liquidity coverage across all funds."""
    cash = q_cents(D(available_cash))
    total_unfunded = q_cents(sum((f.starting_unfunded for f in forecasts), ZERO))
    calls_low = q_cents(sum((f.next_4q_calls_low for f in forecasts), ZERO))
    calls_base = q_cents(sum((f.next_4q_calls_base for f in forecasts), ZERO))
    calls_high = q_cents(sum((f.next_4q_calls_high for f in forecasts), ZERO))
    dist_base = q_cents(sum((f.next_4q_distributions_base for f in forecasts), ZERO))

    net_cash_need_base = q_cents(max(calls_base - dist_base, ZERO))
    net_cash_need_high = q_cents(max(calls_high - dist_base, ZERO))
    coverage_ratio = (
        q_rate(cash / calls_base) if calls_base > ZERO else Decimal("99.00")
    )

    return {
        "fund_count": len(forecasts),
        "available_cash_buffer": str(cash),
        "total_unfunded_commitments": str(total_unfunded),
        "next_4q_calls_low": str(calls_low),
        "next_4q_calls_base": str(calls_base),
        "next_4q_calls_high": str(calls_high),
        "next_4q_distributions_base": str(dist_base),
        "next_4q_net_cash_need_base": str(net_cash_need_base),
        "next_4q_net_cash_need_high": str(net_cash_need_high),
        "liquidity_coverage_ratio_base": str(coverage_ratio),
        "cash_shortfall_high_stress": str(q_cents(max(calls_high - cash, ZERO))),
    }
