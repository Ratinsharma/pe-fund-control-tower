"""Diagnostic engine matching TypeScript `packages/engine/src/diagnostics.ts`.

Provides:
- `test_rule_hypotheses` (including excused investment left in & discount back-solve)
- `find_cause_pair` (two-mistake solver; reports ambiguous when >1 pair fits)
- `evaluate_open_question_readings` (exact low/high range per reading)
- `compute_daily_fee_series` (daily basis, rate, fee, cumulative fee, and events)
- `compute_quarter_bridge` (exact sequential variance bridge between two periods)

Zero `float` is permitted anywhere in `pe_control_tower.core`.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Callable, Sequence

from pe_control_tower.core.fee_verifier import _compute_partner_fee_and_offset_pool
from pe_control_tower.core.money import ZERO, D, q_cents
from pe_control_tower.schemas.fee_terms import (
    FeeBasisType,
    FeeTermSheet,
    PortfolioCompanyFeeInput,
    StepDownTrigger,
)


@dataclass(frozen=True)
class RuleTestResult:
    code: str
    predicted_net_fee: Decimal
    miss_from_billed: Decimal
    matches_billed: bool
    same_as_correct: bool


@dataclass(frozen=True)
class CausePairMatch:
    first: str
    second: str
    combined_net_fee: Decimal
    first_impact: Decimal
    second_impact: Decimal


@dataclass(frozen=True)
class CausePairResult:
    status: str  # "SINGLE_MATCH" | "MATCHED_PAIR" | "AMBIGUOUS" | "NOT_FOUND"
    single_matches: tuple[str, ...]
    pair: CausePairMatch | None
    matching_pair_count: int


@dataclass(frozen=True)
class DiscountBacksolveResult:
    matched: bool
    discount_pct: Decimal | None
    predicted_net_fee: Decimal | None


@dataclass(frozen=True)
class ReadingEvaluation:
    label: str
    gross_fee: Decimal
    applied_offset: Decimal
    net_fee: Decimal
    clause_ref: str


@dataclass(frozen=True)
class OpenQuestionRangeResult:
    partner_id: str
    low_net_fee: Decimal
    high_net_fee: Decimal
    readings: tuple[ReadingEvaluation, ...]


@dataclass(frozen=True)
class DailyFeePoint:
    day: date
    basis_amount: Decimal
    annual_rate: Decimal
    daily_fee: Decimal
    cumulative_fee: Decimal
    events: tuple[str, ...]


@dataclass(frozen=True)
class BridgeStep:
    label: str
    delta: Decimal


@dataclass(frozen=True)
class QuarterBridgeResult:
    partner_id: str
    prior_net_fee: Decimal
    current_net_fee: Decimal
    steps: tuple[BridgeStep, ...]
    reconciled: bool


def _partner_result(terms: FeeTermSheet, partner_id: str) -> tuple[Decimal, Decimal, Decimal, Decimal, str]:
    fees, offsets, clauses, proofs, _, _, _ = _compute_partner_fee_and_offset_pool(terms)
    p = proofs.get(partner_id)
    net = fees.get(partner_id, ZERO)
    gross = p.gross_fee if p else ZERO
    applied = offsets.get(partner_id, ZERO)
    basis = p.fee_base_amount if p else ZERO
    return gross, applied, net, basis, clauses.get(partner_id, "")


def _without_event(
    deals: Sequence[PortfolioCompanyFeeInput], event: str
) -> list[PortfolioCompanyFeeInput]:
    out: list[PortfolioCompanyFeeInput] = []
    for d in deals:
        if d.event_type != event:
            out.append(d)
            continue
        out.append(d.model_copy(update={"event_type": None, "effective_date": None}))
    return out


def _candidate_patches(terms: FeeTermSheet) -> list[tuple[str, Callable[[FeeTermSheet], FeeTermSheet]]]:
    deals = terms.portfolio_fee_items
    partners = terms.partners
    pre_basis = terms.fee_basis_pre_step_down
    post_basis = terms.fee_basis_post_step_down
    dated = terms.step_down_trigger != StepDownTrigger.NONE and terms.step_down_date is not None
    out: list[tuple[str, Callable[[FeeTermSheet], FeeTermSheet]]] = []

    if dated and terms.step_down_date is not None and terms.step_down_date < terms.period_end:
        out.append(
            ("STEP_DOWN_IGNORED", lambda t: t.model_copy(update={"step_down_trigger": StepDownTrigger.NONE}))
        )
        if pre_basis != post_basis and terms.annual_fee_rate_pre != terms.annual_fee_rate_post:
            out.append(
                (
                    "RATE_NOT_REDUCED",
                    lambda t: t.model_copy(update={"annual_fee_rate_post": t.annual_fee_rate_pre}),
                )
            )
            out.append(
                (
                    "BASIS_NOT_REDUCED",
                    lambda t: t.model_copy(update={"fee_basis_post_step_down": t.fee_basis_pre_step_down}),
                )
            )
    if any(d.write_down_amount > ZERO for d in deals) and terms.traps.apply_write_down_step_down:
        out.append(
            (
                "WRITE_DOWN_IGNORED",
                lambda t: t.model_copy(
                    update={"traps": t.traps.model_copy(update={"apply_write_down_step_down": False})}
                ),
            )
        )
    if any(d.event_type == "REALIZATION" for d in deals):
        out.append(
            (
                "SALE_IGNORED",
                lambda t: t.model_copy(update={"portfolio_fee_items": _without_event(t.portfolio_fee_items, "REALIZATION")}),
            )
        )
    if any(d.event_type == "ACQUISITION" for d in deals):
        out.append(
            (
                "PURCHASE_DATE_IGNORED",
                lambda t: t.model_copy(update={"portfolio_fee_items": _without_event(t.portfolio_fee_items, "ACQUISITION")}),
            )
        )
    if any(p.excused_deal_ids for p in partners):
        out.append(
            (
                "EXCUSED_INVESTMENT_LEFT_IN",
                lambda t: t.model_copy(
                    update={"partners": [p.model_copy(update={"excused_deal_ids": []}) for p in t.partners]}
                ),
            )
        )
    if terms.offset_percentage > ZERO and any(d.gross_amount > ZERO for d in deals):
        out.append(
            ("OFFSET_NOT_APPLIED", lambda t: t.model_copy(update={"offset_percentage": ZERO}))
        )
    if any(p.prior_offset_carryforward > ZERO for p in partners):
        out.append(
            (
                "CARRYFORWARD_NOT_APPLIED",
                lambda t: t.model_copy(
                    update={"partners": [p.model_copy(update={"prior_offset_carryforward": ZERO}) for p in t.partners]}
                ),
            )
        )
    if any(p.fee_discount_pct > ZERO for p in partners):
        out.append(
            (
                "DISCOUNT_NOT_APPLIED",
                lambda t: t.model_copy(
                    update={"partners": [p.model_copy(update={"fee_discount_pct": ZERO}) for p in t.partners]}
                ),
            )
        )
    if terms.fee_waiver_amount > ZERO:
        out.append(("WAIVER_NOT_APPLIED", lambda t: t.model_copy(update={"fee_waiver_amount": ZERO})))
    if terms.prior_period_true_up != ZERO:
        out.append(("TRUE_UP_NOT_APPLIED", lambda t: t.model_copy(update={"prior_period_true_up": ZERO})))
    return out


def test_rule_hypotheses(
    terms: FeeTermSheet, partner_id: str, billed_amount: Decimal
) -> list[RuleTestResult]:
    billed = q_cents(D(billed_amount))
    _, _, correct, _, _ = _partner_result(terms, partner_id)
    results: list[RuleTestResult] = []
    for code, apply in _candidate_patches(terms):
        _, _, predicted, _, _ = _partner_result(apply(terms), partner_id)
        results.append(
            RuleTestResult(
                code=code,
                predicted_net_fee=predicted,
                miss_from_billed=q_cents(predicted - billed),
                matches_billed=predicted == billed,
                same_as_correct=predicted == correct,
            )
        )
    return results


def backsolve_round_discount(
    terms: FeeTermSheet, partner_id: str, billed_amount: Decimal
) -> DiscountBacksolveResult:
    """Checks common round discounts (0% to 50% in 0.5% steps) to see if one matches the bill."""
    billed = q_cents(D(billed_amount))
    for half_pct in range(1, 101):
        disc = Decimal(half_pct) / Decimal(200)
        trial = terms.model_copy(
            update={
                "partners": [
                    p.model_copy(update={"fee_discount_pct": disc}) if p.partner_id == partner_id else p
                    for p in terms.partners
                ]
            }
        )
        _, _, net, _, _ = _partner_result(trial, partner_id)
        if net == billed:
            return DiscountBacksolveResult(matched=True, discount_pct=disc, predicted_net_fee=net)
    return DiscountBacksolveResult(matched=False, discount_pct=None, predicted_net_fee=None)


def find_cause_pair(
    terms: FeeTermSheet, partner_id: str, billed_amount: Decimal
) -> CausePairResult:
    billed = q_cents(D(billed_amount))
    _, _, correct, _, _ = _partner_result(terms, partner_id)
    candidates = _candidate_patches(terms)

    single_matches: list[str] = []
    for code, apply in candidates:
        _, _, net, _, _ = _partner_result(apply(terms), partner_id)
        if net == billed:
            single_matches.append(code)
    if len(single_matches) == 1:
        return CausePairResult("SINGLE_MATCH", tuple(single_matches), None, 0)
    if len(single_matches) > 1:
        return CausePairResult("AMBIGUOUS", tuple(single_matches), None, 0)

    pair_matches: list[CausePairMatch] = []
    for i in range(len(candidates)):
        c1, a1 = candidates[i]
        for j in range(i + 1, len(candidates)):
            c2, a2 = candidates[j]
            _, _, combined, _, _ = _partner_result(a2(a1(terms)), partner_id)
            if combined == billed:
                _, _, f1, _, _ = _partner_result(a1(terms), partner_id)
                _, _, f2, _, _ = _partner_result(a2(terms), partner_id)
                pair_matches.append(
                    CausePairMatch(
                        first=c1,
                        second=c2,
                        combined_net_fee=combined,
                        first_impact=q_cents(f1 - correct),
                        second_impact=q_cents(f2 - correct),
                    )
                )
    if len(pair_matches) == 1:
        return CausePairResult("MATCHED_PAIR", (), pair_matches[0], 1)
    if len(pair_matches) > 1:
        return CausePairResult("AMBIGUOUS", (), None, len(pair_matches))
    return CausePairResult("NOT_FOUND", (), None, 0)


def evaluate_open_question_readings(
    terms: FeeTermSheet,
    partner_id: str,
    readings: Sequence[tuple[str, dict]],
) -> OpenQuestionRangeResult:
    if not readings:
        raise ValueError("readings must not be empty")
    evals: list[ReadingEvaluation] = []
    for label, patch in readings:
        gross, applied, net, _, clause = _partner_result(terms.model_copy(update=patch), partner_id)
        evals.append(
            ReadingEvaluation(
                label=label,
                gross_fee=gross,
                applied_offset=applied,
                net_fee=net,
                clause_ref=clause,
            )
        )
    low = min(r.net_fee for r in evals)
    high = max(r.net_fee for r in evals)
    return OpenQuestionRangeResult(partner_id, low, high, tuple(evals))


def compute_daily_fee_series(terms: FeeTermSheet, partner_id: str) -> list[DailyFeePoint]:
    if terms.period_end < terms.period_start:
        raise ValueError("period_end must be on or after period_start")
    event_map: dict[date, list[str]] = {}
    for d in terms.portfolio_fee_items:
        if d.effective_date is not None and d.event_type is not None:
            event_map.setdefault(d.effective_date, []).append(f"{d.event_type}:{d.portfolio_company}")
    out: list[DailyFeePoint] = []
    cursor = terms.period_start
    cum = ZERO
    partner = next((p for p in terms.partners if p.partner_id == partner_id), None)
    while cursor <= terms.period_end:
        is_post = (
            terms.step_down_trigger != StepDownTrigger.NONE
            and terms.step_down_date is not None
            and cursor > terms.step_down_date
        )
        base_rate = terms.annual_fee_rate_post if is_post else terms.annual_fee_rate_pre
        eff_rate = (
            partner.fee_rate_override
            if partner and partner.fee_rate_override is not None
            else base_rate
        )
        if partner:
            eff_rate = eff_rate * (Decimal("1") - partner.fee_discount_pct)
        day_terms = terms.model_copy(
            update={
                "period_start": cursor,
                "period_end": cursor,
                "offset_percentage": ZERO,
                "fee_waiver_amount": ZERO,
                "prior_period_true_up": ZERO,
            }
        )
        _, _, day_net, day_basis, _ = _partner_result(day_terms, partner_id)
        cum = q_cents(cum + day_net)
        out.append(
            DailyFeePoint(
                day=cursor,
                basis_amount=day_basis,
                annual_rate=eff_rate,
                daily_fee=day_net,
                cumulative_fee=cum,
                events=tuple(event_map.get(cursor, ())),
            )
        )
        cursor += timedelta(days=1)
    return out


def compute_quarter_bridge(
    prior_terms: FeeTermSheet,
    current_terms: FeeTermSheet,
    partner_id: str,
) -> QuarterBridgeResult:
    """Sequential exact variance bridge: days -> rate -> basis -> discounts -> credits -> waiver -> true-up."""
    def net_of(t: FeeTermSheet) -> Decimal:
        return _partner_result(t, partner_id)[2]

    prior_net = net_of(prior_terms)
    current_net = net_of(current_terms)

    stage = prior_terms
    steps: list[BridgeStep] = []

    def step(label: str, updated: FeeTermSheet) -> None:
        nonlocal stage
        before = net_of(stage)
        after = net_of(updated)
        stage = updated
        steps.append(BridgeStep(label=label, delta=q_cents(after - before)))

    step(
        "days",
        stage.model_copy(
            update={
                "period_start": current_terms.period_start,
                "period_end": current_terms.period_end,
                "day_count": current_terms.day_count,
                "step_down_trigger": current_terms.step_down_trigger,
                "step_down_date": current_terms.step_down_date,
            }
        ),
    )
    step(
        "rate",
        stage.model_copy(
            update={
                "annual_fee_rate_pre": current_terms.annual_fee_rate_pre,
                "annual_fee_rate_post": current_terms.annual_fee_rate_post,
            }
        ),
    )
    step(
        "basis",
        stage.model_copy(
            update={
                "fee_basis_pre_step_down": current_terms.fee_basis_pre_step_down,
                "fee_basis_post_step_down": current_terms.fee_basis_post_step_down,
                "portfolio_fee_items": current_terms.portfolio_fee_items,
            }
        ),
    )
    step(
        "discounts",
        stage.model_copy(update={"partners": current_terms.partners}),
    )
    step(
        "credits",
        stage.model_copy(update={"offset_percentage": current_terms.offset_percentage}),
    )
    step(
        "waiver",
        stage.model_copy(update={"fee_waiver_amount": current_terms.fee_waiver_amount}),
    )
    step(
        "true_up",
        stage.model_copy(update={"prior_period_true_up": current_terms.prior_period_true_up}),
    )

    reconciled = q_cents(prior_net + sum((s.delta for s in steps), ZERO)) == current_net
    return QuarterBridgeResult(
        partner_id=partner_id,
        prior_net_fee=prior_net,
        current_net_fee=current_net,
        steps=tuple(steps),
        reconciled=reconciled,
    )
