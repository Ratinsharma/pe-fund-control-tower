"""Job 3 (Explain): Exhaustive 175-Combination Break Solver & Exact Shapley Attribution."""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal
from itertools import combinations
from typing import Callable

from pe_control_tower.core.fee_verifier import currency_symbol, verify_fee_notice
from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.core.shapley import ShapleyAttribution, compute_shapley_attribution
from pe_control_tower.schemas.fee_terms import (
    BasisLevel,
    DayCountConvention,
    FeeBasisType,
    FeeTermSheet,
    StepDownTrigger,
)
from pe_control_tower.schemas.verification import FeeVerificationReport, NoticeLineItem


@dataclass(frozen=True)
class CounterfactualHypothesis:
    hypothesis_id: str
    title: str
    explained_variance: Decimal
    exact_match: bool
    evidence: str
    factor_count: int = 1
    factor_ids: list[str] = field(default_factory=list)
    ambiguous_tie: bool = False
    shapley: ShapleyAttribution | None = None


@dataclass(frozen=True)
class _ErrorPattern:
    pattern_id: str
    title: str
    evidence: str
    applicable: Callable[[FeeTermSheet], bool]
    mutate: Callable[[FeeTermSheet], FeeTermSheet]


def _m_deferred_interest(t: FeeTermSheet) -> FeeTermSheet:
    items = [i.model_copy(update={"deferred_interest_amount": ZERO}) for i in t.portfolio_fee_items]
    return t.model_copy(update={"portfolio_fee_items": items})


def _m_writedown_ignored(t: FeeTermSheet) -> FeeTermSheet:
    items = [i.model_copy(update={"write_down_amount": ZERO}) for i in t.portfolio_fee_items]
    return t.model_copy(
        update={"portfolio_fee_items": items, "basis_level": BasisLevel.PORTFOLIO_COMPANY_LEVEL}
    )


def _m_missed_stepdown(t: FeeTermSheet) -> FeeTermSheet:
    return t.model_copy(
        update={
            "step_down_trigger": StepDownTrigger.NONE,
            "fee_basis_post_step_down": FeeBasisType.COMMITTED_CAPITAL,
            "annual_fee_rate_post": t.annual_fee_rate_pre,
        }
    )


def _m_gp_in_base(t: FeeTermSheet) -> FeeTermSheet:
    traps = t.traps.model_copy(update={"exclude_gp_commitment_from_fee_base": False})
    partners = [p.model_copy(update={"fee_exempt": False}) if p.is_gp else p for p in t.partners]
    return t.model_copy(update={"traps": traps, "partners": partners})


def _m_wrong_daycount(t: FeeTermSheet) -> FeeTermSheet:
    alt = DayCountConvention.QUARTERLY_1_4 if t.day_count == DayCountConvention.ACT_360 else DayCountConvention.ACT_360
    return t.model_copy(update={"day_count": alt})


def _m_offset_omitted(t: FeeTermSheet) -> FeeTermSheet:
    return t.model_copy(update={"offset_percentage": ZERO})


def _m_org_cap_omitted(t: FeeTermSheet) -> FeeTermSheet:
    items = [i for i in t.portfolio_fee_items if i.fee_type != "ORG_EXPENSE_EXCESS"]
    return t.model_copy(update={"portfolio_fee_items": items, "org_expenses_itd": ZERO})


def _m_excused_included(t: FeeTermSheet) -> FeeTermSheet:
    partners = [p.model_copy(update={"excused_deal_ids": []}) for p in t.partners]
    return t.model_copy(update={"partners": partners})


def _m_side_letter_ignored(t: FeeTermSheet) -> FeeTermSheet:
    partners = [
        p.model_copy(update={"fee_rate_override": None, "fee_discount_pct": ZERO}) for p in t.partners
    ]
    return t.model_copy(update={"partners": partners})


def _m_trueup_waiver_omitted(t: FeeTermSheet) -> FeeTermSheet:
    return t.model_copy(update={"prior_period_true_up": ZERO, "fee_waiver_amount": ZERO})


_PATTERNS: list[_ErrorPattern] = [
    _ErrorPattern(
        pattern_id="CF-TZP-DEFERRED-INTEREST",
        title="Omitted Interest on Deferred Transaction Fees from Offset Pool",
        evidence="Zeroing deferred_interest_amount reproduces the reported notice to $0.00.",
        applicable=lambda t: any(i.deferred_interest_amount > ZERO for i in t.portfolio_fee_items),
        mutate=_m_deferred_interest,
    ),
    _ErrorPattern(
        pattern_id="CF-WRITEDOWN-IGNORED",
        title="Ignored Security-Level Write-Downs / Permanent Impairment",
        evidence="Zeroing write_down_amount reproduces the reported notice to $0.00.",
        applicable=lambda t: any(i.write_down_amount > ZERO for i in t.portfolio_fee_items),
        mutate=_m_writedown_ignored,
    ),
    _ErrorPattern(
        pattern_id="CF-MISSED-STEP-DOWN",
        title="Missed Post-Commitment Step-Down (Charged Pre-Step-Down Commitment Rate)",
        evidence="Disabling step-down reproduces the reported notice to $0.00.",
        applicable=lambda t: t.step_down_trigger != StepDownTrigger.NONE,
        mutate=_m_missed_stepdown,
    ),
    _ErrorPattern(
        pattern_id="CF-GP-IN-FEE-BASE",
        title="GP Commitment Erroneously Included in Fee-Paying Base",
        evidence="Including GP in fee base reproduces the reported notice.",
        applicable=lambda t: t.traps.exclude_gp_commitment_from_fee_base and any(p.is_gp for p in t.partners),
        mutate=_m_gp_in_base,
    ),
    _ErrorPattern(
        pattern_id="CF-DAYCOUNT-CONVENTION",
        title="Day-Count Convention Mismatch (e.g., ACT/360 vs. ACT/365 or 1/4)",
        evidence="Switching day-count convention reproduces the reported notice.",
        applicable=lambda t: True,
        mutate=_m_wrong_daycount,
    ),
    _ErrorPattern(
        pattern_id="CF-OFFSET-OMITTED",
        title="Portfolio Monitoring / Transaction Fee Offsets Omitted",
        evidence="Setting offset_percentage to 0% reproduces the reported notice.",
        applicable=lambda t: t.offset_percentage > ZERO and any(i.gross_amount > ZERO for i in t.portfolio_fee_items),
        mutate=_m_offset_omitted,
    ),
    _ErrorPattern(
        pattern_id="CF-ORG-CAP-EXCESS-OMITTED",
        title="Organizational Expense Cap Excess Offset Omitted",
        evidence="Omitting organizational expense cap excess reproduces the reported notice.",
        applicable=lambda t: t.org_expense_cap > ZERO and t.org_expenses_itd > t.org_expense_cap,
        mutate=_m_org_cap_omitted,
    ),
    _ErrorPattern(
        pattern_id="CF-EXCUSED-DEAL-INCLUDED",
        title="Excused Partner Erroneously Charged on Excluded Deal Basis",
        evidence="Clearing excused_deal_ids reproduces the reported notice.",
        applicable=lambda t: any(bool(p.excused_deal_ids) for p in t.partners),
        mutate=_m_excused_included,
    ),
    _ErrorPattern(
        pattern_id="CF-SIDE-LETTER-IGNORED",
        title="LP Side-Letter Fee Rate Discount Ignored",
        evidence="Clearing partner fee_rate_override reproduces the reported notice.",
        applicable=lambda t: any(
            p.fee_rate_override is not None or p.fee_discount_pct > ZERO for p in t.partners
        ),
        mutate=_m_side_letter_ignored,
    ),
    _ErrorPattern(
        pattern_id="CF-TRUEUP-WAIVER-OMITTED",
        title="Prior-Period True-Up or GP Fee Waiver Omitted",
        evidence="Zeroing prior_period_true_up and fee_waiver_amount reproduces the reported notice.",
        applicable=lambda t: t.prior_period_true_up != ZERO or t.fee_waiver_amount > ZERO,
        mutate=_m_trueup_waiver_omitted,
    ),
]


def _apply_subset(terms: FeeTermSheet, subset: tuple[_ErrorPattern, ...]) -> FeeTermSheet:
    cur = terms
    for pat in subset:
        cur = pat.mutate(cur)
    return cur


def _coalition_shapley(
    terms: FeeTermSheet,
    notice_items: list[NoticeLineItem],
    baseline_expected: Decimal,
    subset: tuple[_ErrorPattern, ...],
    eval_cache: dict[frozenset[str], FeeVerificationReport],
) -> ShapleyAttribution:
    """Compute exact order-invariant Shapley split across all 2^k subsets."""
    factor_ids = [p.pattern_id for p in subset]
    pat_by_id = {p.pattern_id: p for p in subset}
    coalition_vals: dict[frozenset[str], Decimal] = {frozenset(): ZERO}

    for r in range(1, len(factor_ids) + 1):
        for comb in combinations(factor_ids, r):
            key = frozenset(comb)
            if key not in eval_cache:
                mut_t = _apply_subset(terms, tuple(pat_by_id[fid] for fid in comb))
                eval_cache[key] = verify_fee_notice(mut_t, notice_items)
            rep = eval_cache[key]
            # Effect = mutated expected total - baseline expected total
            coalition_vals[key] = q_cents(rep.total_expected - baseline_expected)

    return compute_shapley_attribution(factor_ids, coalition_vals)


def investigate_fee_breaks(
    terms: FeeTermSheet,
    notice_items: list[NoticeLineItem],
    baseline_report: FeeVerificationReport,
) -> list[CounterfactualHypothesis]:
    """Search all 175 combinations (1..3 of 10 error patterns) with Shapley attribution."""
    if baseline_report.disagreement_count == 0:
        return []

    target_var = baseline_report.total_material_variance
    baseline_exp = baseline_report.total_expected
    csym = currency_symbol(terms.currency)
    eval_cache: dict[frozenset[str], FeeVerificationReport] = {}
    exact_matches: list[CounterfactualHypothesis] = []
    near_single: list[CounterfactualHypothesis] = []

    # Exhaustively iterate over C(10,1) + C(10,2) + C(10,3) = 175 combinations
    for k in (1, 2, 3):
        for subset in combinations(_PATTERNS, k):
            # Only evaluate subsets where every pattern in the combination is applicable
            if not all(p.applicable(terms) for p in subset):
                continue
            key = frozenset(p.pattern_id for p in subset)
            if key not in eval_cache:
                mut_terms = _apply_subset(terms, subset)
                eval_cache[key] = verify_fee_notice(mut_terms, notice_items)
            cf_report = eval_cache[key]
            matched = cf_report.disagreement_count == 0

            if matched:
                shapley = _coalition_shapley(terms, notice_items, baseline_exp, subset, eval_cache)
                if k == 1:
                    h_id = subset[0].pattern_id
                    title = subset[0].title
                    ev = subset[0].evidence.replace("$0.00", f"{csym}0.00")
                else:
                    h_id = " + ".join(p.pattern_id for p in subset)
                    title = "Compound: " + " + ".join(p.title for p in subset)
                    parts = [
                        f"{fid}: {csym}{shapley.shapley_shares[fid]:+,.2f}"
                        for fid in shapley.factors
                    ]
                    ev = (
                        f"Combined {k}-factor Shapley attribution: {', '.join(parts)} "
                        f"(interaction: {csym}{shapley.interaction_effect:+,.2f}; residual: {csym}{shapley.residual:,.2f})."
                    )
                exact_matches.append(
                    CounterfactualHypothesis(
                        hypothesis_id=h_id,
                        title=title,
                        explained_variance=target_var,
                        exact_match=True,
                        evidence=ev,
                        factor_count=k,
                        factor_ids=[p.pattern_id for p in subset],
                        shapley=shapley,
                    )
                )
            elif k == 1:
                near_single.append(
                    CounterfactualHypothesis(
                        hypothesis_id=subset[0].pattern_id,
                        title=subset[0].title,
                        explained_variance=q_cents(target_var - cf_report.total_material_variance),
                        exact_match=False,
                        evidence=(
                            f"Candidate only (not an exact match): applying this scenario still leaves "
                            f"{csym}{cf_report.total_material_variance:,.2f} material variance "
                            f"({cf_report.disagreement_count} open break(s))."
                        ),
                        factor_count=1,
                        factor_ids=[subset[0].pattern_id],
                    )
                )

    if exact_matches:
        exact_matches.sort(key=lambda h: (h.factor_count, h.hypothesis_id))
        min_k = exact_matches[0].factor_count
        min_k_count = sum(1 for h in exact_matches if h.factor_count == min_k)
        is_tie = min_k_count > 1
        out: list[CounterfactualHypothesis] = []
        for h in exact_matches:
            if is_tie and h.factor_count == min_k:
                out.append(
                    CounterfactualHypothesis(
                        hypothesis_id=h.hypothesis_id,
                        title=h.title,
                        explained_variance=h.explained_variance,
                        exact_match=h.exact_match,
                        evidence=h.evidence,
                        factor_count=h.factor_count,
                        factor_ids=h.factor_ids,
                        ambiguous_tie=True,
                        shapley=h.shapley,
                    )
                )
            else:
                out.append(h)
        return out

    return near_single[:5]
