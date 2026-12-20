"""Infer FeeTermSheet parameters from 4-8 historical quarterly notices (zero float).

Reverses fee-rate, day-count convention, fee basis, step-down date, and offset
percentage using pure-Decimal search and flags AMBIGUOUS_MATCH on ties.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Sequence

from pe_control_tower.core.fee_verifier import _compute_period_fraction
from pe_control_tower.core.money import ZERO, D, q_cents, q_rate
from pe_control_tower.schemas.fee_terms import (
    DayCountConvention,
    FeeBasisType,
    FeeTermSheet,
    PartnerFeeOverride,
)
from pe_control_tower.schemas.verification import BlockingFlag


@dataclass(frozen=True)
class HistoricalQuarterNotice:
    period_label: str
    period_start: date
    period_end: date
    invested_capital: Decimal
    reported_fees_by_partner: dict[str, Decimal]
    disclosed_offset_pool: Decimal = ZERO


@dataclass(frozen=True)
class TermInferenceCandidate:
    day_count: DayCountConvention
    fee_basis_pre: FeeBasisType
    fee_basis_post: FeeBasisType
    annual_rate_pre: Decimal
    annual_rate_post: Decimal
    step_down_date: date | None
    offset_percentage: Decimal
    max_abs_error: Decimal
    total_abs_error: Decimal


@dataclass(frozen=True)
class TermInferenceResult:
    inferred_term_sheet: FeeTermSheet
    best_candidate: TermInferenceCandidate
    tying_candidates: list[TermInferenceCandidate]
    blocking_flags: list[BlockingFlag]
    ambiguity_note: str
    quarter_residuals: list[dict[str, str]]


_CANDIDATE_RATES = [
    Decimal("0.0100"),
    Decimal("0.0125"),
    Decimal("0.0150"),
    Decimal("0.0175"),
    Decimal("0.0200"),
    Decimal("0.0225"),
    Decimal("0.0250"),
]


def infer_terms_from_past_notices(
    historical_notices: Sequence[HistoricalQuarterNotice],
    partners: Sequence[PartnerFeeOverride],
    *,
    fund_id: str = "INFERRED-FUND",
    fund_name: str = "Inferred Private Fund, L.P.",
    currency: str = "USD",
    rounding_tolerance: Decimal = Decimal("1.00"),
) -> TermInferenceResult:
    """Infer FeeTermSheet from 4-8 historical quarterly notices and flag ties."""
    if not historical_notices:
        raise ValueError("Provide at least 1 historical quarterly notice (4-8 recommended).")

    ordered = sorted(historical_notices, key=lambda n: n.period_start)
    fee_partners = [p for p in partners if not (p.is_gp or p.fee_exempt)]
    total_comm = sum((p.commitment_usd for p in fee_partners), ZERO)
    if total_comm <= ZERO:
        raise ValueError("Non-exempt partner commitments must be positive.")

    step_dates: list[date | None] = [None] + [n.period_end for n in ordered[:-1]]
    offset_pcts = [Decimal("1.00"), Decimal("0.80"), Decimal("0.00")]

    candidates: list[TermInferenceCandidate] = []
    for dc in (
        DayCountConvention.QUARTERLY_1_4,
        DayCountConvention.ACT_365,
        DayCountConvention.ACT_360,
        DayCountConvention.THIRTY_360,
    ):
        for b_pre in (FeeBasisType.COMMITTED_CAPITAL, FeeBasisType.INVESTED_CAPITAL):
            for b_post in (FeeBasisType.COMMITTED_CAPITAL, FeeBasisType.INVESTED_CAPITAL):
                for sd in step_dates:
                    for off_pct in offset_pcts:
                        # Solve implied pre and post rates on non-zero fee quarters
                        pre_rates: list[Decimal] = []
                        post_rates: list[Decimal] = []
                        for qn in ordered:
                            frac = _compute_period_fraction(qn.period_start, qn.period_end, dc.value)
                            is_post = sd is not None and qn.period_end > sd
                            b_type = b_post if is_post else b_pre
                            fund_basis = total_comm if b_type == FeeBasisType.COMMITTED_CAPITAL else qn.invested_capital
                            rep_sum = sum(qn.reported_fees_by_partner.values(), ZERO)
                            gross_implied = rep_sum + q_cents(qn.disclosed_offset_pool * off_pct)
                            if fund_basis > ZERO and frac > ZERO:
                                implied_r = gross_implied / (fund_basis * frac)
                                if is_post:
                                    post_rates.append(implied_r)
                                else:
                                    pre_rates.append(implied_r)

                        def _snap_rate(samples: list[Decimal]) -> Decimal:
                            if not samples:
                                return Decimal("0.0150")
                            avg = sum(samples, ZERO) / D(len(samples))
                            return min(_CANDIDATE_RATES, key=lambda r: abs(r - avg))

                        r_pre = _snap_rate(pre_rates)
                        r_post = _snap_rate(post_rates) if sd is not None else r_pre

                        # Evaluate total and max error across all notices
                        max_err = ZERO
                        tot_err = ZERO
                        for qn in ordered:
                            frac = _compute_period_fraction(qn.period_start, qn.period_end, dc.value)
                            is_post = sd is not None and qn.period_end > sd
                            b_type = b_post if is_post else b_pre
                            r_use = r_post if is_post else r_pre
                            fund_basis = total_comm if b_type == FeeBasisType.COMMITTED_CAPITAL else qn.invested_capital
                            exp_gross = q_cents(fund_basis * r_use * frac)
                            exp_net = q_cents(max(exp_gross - q_cents(qn.disclosed_offset_pool * off_pct), ZERO))
                            rep_sum = q_cents(sum(qn.reported_fees_by_partner.values(), ZERO))
                            err = abs(rep_sum - exp_net)
                            tot_err += err
                            if err > max_err:
                                max_err = err

                        candidates.append(
                            TermInferenceCandidate(
                                day_count=dc,
                                fee_basis_pre=b_pre,
                                fee_basis_post=b_post,
                                annual_rate_pre=r_pre,
                                annual_rate_post=r_post,
                                step_down_date=sd,
                                offset_percentage=off_pct,
                                max_abs_error=q_cents(max_err),
                                total_abs_error=q_cents(tot_err),
                            )
                        )

    # Deduplicate structurally identical parameterizations
    dedup: dict[tuple, TermInferenceCandidate] = {}
    for c in candidates:
        key = (
            c.day_count,
            c.fee_basis_pre,
            c.fee_basis_post if c.step_down_date is not None else c.fee_basis_pre,
            c.annual_rate_pre,
            c.annual_rate_post if c.step_down_date is not None else c.annual_rate_pre,
            c.step_down_date,
            c.offset_percentage,
        )
        if key not in dedup or c.total_abs_error < dedup[key].total_abs_error:
            dedup[key] = c

    ranked = sorted(
        dedup.values(),
        key=lambda c: (c.total_abs_error, c.max_abs_error, 0 if c.step_down_date is None else 1, c.day_count.value),
    )
    best = ranked[0]
    ties = [
        c
        for c in ranked
        if c.total_abs_error <= best.total_abs_error + rounding_tolerance
        and c.max_abs_error <= rounding_tolerance
    ]
    flags: list[BlockingFlag] = []
    note = f"Unique best-fit terms inferred across {len(ordered)} historical notice(s) with total residual {best.total_abs_error}."
    if len(ties) > 1:
        flags.append(BlockingFlag.AMBIGUOUS_MATCH)
        note = (
            f"AMBIGUOUS_MATCH: {len(ties)} distinct fee parameterizations fit the historical notices "
            f"within {rounding_tolerance} tolerance; confirm day-count and step-down basis manually."
        )

    latest = ordered[-1]
    curr = currency.strip().upper() if currency.strip().upper() in ("USD", "EUR", "GBP") else "USD"
    ts = FeeTermSheet(
        fund_id=fund_id,
        fund_name=fund_name,
        lpa_version="INFERRED-DRAFT",
        currency=curr,  # type: ignore[arg-type]
        period_label=latest.period_label,
        period_start=latest.period_start,
        period_end=latest.period_end,
        fee_basis_pre_step_down=best.fee_basis_pre,
        fee_basis_post_step_down=best.fee_basis_post,
        annual_fee_rate_pre=best.annual_rate_pre,
        annual_fee_rate_post=best.annual_rate_post,
        step_down_date=best.step_down_date,
        day_count=best.day_count,
        offset_percentage=best.offset_percentage,
        partners=list(partners),
    )

    residuals: list[dict[str, str]] = []
    for qn in ordered:
        frac = _compute_period_fraction(qn.period_start, qn.period_end, best.day_count.value)
        is_post = best.step_down_date is not None and qn.period_end > best.step_down_date
        b_type = best.fee_basis_post if is_post else best.fee_basis_pre
        r_use = best.annual_rate_post if is_post else best.annual_rate_pre
        fund_basis = total_comm if b_type == FeeBasisType.COMMITTED_CAPITAL else qn.invested_capital
        exp_net = q_cents(max(q_cents(fund_basis * r_use * frac) - q_cents(qn.disclosed_offset_pool * best.offset_percentage), ZERO))
        rep_sum = q_cents(sum(qn.reported_fees_by_partner.values(), ZERO))
        residuals.append(
            {
                "period_label": qn.period_label,
                "reported": str(rep_sum),
                "inferred_expected": str(exp_net),
                "residual": str(q_cents(rep_sum - exp_net)),
            }
        )

    return TermInferenceResult(
        inferred_term_sheet=ts,
        best_candidate=best,
        tying_candidates=ties[:6],
        blocking_flags=flags,
        ambiguity_note=note,
        quarter_residuals=residuals,
    )
