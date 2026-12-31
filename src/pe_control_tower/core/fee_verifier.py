"""Pure-Decimal GP & LP-only Fee, Offset, and Capital-Call Verification Engine.

Zero `float`, zero LLM math, fail-closed coverage & blocking states,
daily-weighted mid-quarter deals, excused-partner deal exclusions,
step-by-step CalculationProof lineage, and diplomatic Inquiry Memoranda.
"""

from __future__ import annotations

import re
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path

from pe_control_tower.core.capital import compute_unfunded_commitment
from pe_control_tower.core.manifest import RunManifest
from pe_control_tower.core.money import (
    ZERO,
    D,
    day_count_fraction,
    day_count_fraction_exact,
    largest_remainder_allocate,
    q_cents,
    q_cents_exact,
)
from pe_control_tower.core.rule_interpreter import (
    eval_rule_node,
    verify_custom_rule_boundaries,
)
from pe_control_tower.schemas.fee_terms import (
    BasisLevel,
    ExcuseAllocationMode,
    FeeBasisType,
    FeeTermSheet,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
    RoundingPolicy,
    StepDownPeriodRule,
    StepDownTrigger,
    VerificationPerspective,
)
from pe_control_tower.schemas.verification import (
    AmendmentStatus,
    AuditInquiryLetter,
    BlockingFlag,
    CalculationProof,
    CoverageStatus,
    DisclosureRequestItem,
    FeeVerificationItem,
    FeeVerificationReport,
    ItemCategory,
    NoticeLineItem,
    RuleShapeRequest,
    VarianceBucket,
    VerificationStatus,
)

_CURR_SYMBOLS = {"USD": "$", "EUR": "€", "GBP": "£"}


def currency_symbol(currency: str) -> str:
    return _CURR_SYMBOLS.get(currency.upper(), "$")


def _fmt_money(amount: Decimal, currency: str) -> str:
    return f"{currency_symbol(currency)}{amount:,.2f}"


def build_rule_shape_snippet(clause_text: str, target_field: str = "gross_fee") -> RuleShapeRequest:
    """Strip any digits/currency from clause text before optional LLM rule-shape synthesis."""
    sanitized = re.sub(r"[$€£]?[0-9][0-9,]*(\.[0-9]+)?%?", "<AMOUNT>", clause_text)
    return RuleShapeRequest(clause_text=sanitized, target_field=target_field)


_LP_ROUNDING_RATIO = Decimal("0.06") / Decimal("400000")


def _gross_line(
    csym: str,
    basis: Decimal,
    rate: Decimal,
    fraction: Decimal,
    convention: str,
    gross: Decimal,
) -> str:
    return (
        f"Gross Fee: {csym}{basis:,.2f} × {(rate * 100):.4f}% × {fraction:.6f} "
        f"({convention}) = {csym}{gross:,.2f}"
    )


def _active_fee_bases(terms: FeeTermSheet) -> set[FeeBasisType]:
    dated = terms.step_down_trigger != StepDownTrigger.NONE and terms.step_down_date is not None
    post = bool(dated and terms.period_start > terms.step_down_date)
    split = bool(
        dated
        and terms.period_start <= terms.step_down_date < terms.period_end
        and terms.step_down_period_rule != StepDownPeriodRule.OPENING_WHOLE_PERIOD
    )
    active: set[FeeBasisType] = set()
    if not post:
        active.add(terms.fee_basis_pre_step_down)
    if post or split:
        active.add(terms.fee_basis_post_step_down)
    return active


def _offsettable_amount(item: PortfolioCompanyFeeInput, terms: FeeTermSheet) -> Decimal | None:
    """In-source fees contribute gross plus interest. An excluded fee contributes only its interest.

    fund_ownership_share is already this fund's share. Do not divide by affiliated_fund_count.
    """
    interest = (
        item.deferred_interest_amount
        if terms.traps.include_deferred_fee_interest_in_offset
        else ZERO
    )
    if item.fee_type in terms.offset_sources:
        return item.gross_amount + interest
    if interest > ZERO:
        return interest
    return None


def _invested_capital_missing(terms: FeeTermSheet) -> bool:
    """True when this period's fee is charged on invested capital and none was given."""
    return FeeBasisType.INVESTED_CAPITAL in _active_fee_bases(terms) and not any(
        item.lpa_basis_amount > ZERO for item in terms.portfolio_fee_items
    )


def _without_fee_figures(items: list[FeeVerificationItem]) -> list[FeeVerificationItem]:
    """Remove every expected fee and offset. A missing input is not a zero."""
    kept: list[FeeVerificationItem] = []
    for item in items:
        fee_line = item.category in (ItemCategory.MANAGEMENT_FEE, ItemCategory.FEE_OFFSET)
        if not fee_line or BlockingFlag.AMBIGUOUS_MATCH in item.blocking_flags:
            kept.append(item)
        elif not item.item_id.startswith("MISSING-OFFSET-"):
            kept.append(
                item.model_copy(
                    update={
                        "expected_amount": None,
                        "variance": None,
                        "abs_variance": None,
                        "coverage_status": CoverageStatus.NOT_EVALUATED,
                        "variance_bucket": VarianceBucket.UNVERIFIED,
                        "cause_code": None,
                        "calculation_proof": None,
                        "explanation": "Not known: invested capital is missing. This period's fee is charged on it.",
                    }
                )
            )
    return kept


def _unmodelled_setting_warnings(terms: FeeTermSheet) -> list[str]:
    """Warn when a setting leaves the result short of a full check."""
    warnings: list[str] = []
    portfolio_level = terms.basis_level == BasisLevel.PORTFOLIO_COMPANY_LEVEL
    if (
        portfolio_level
        and not terms.traps.enforce_security_level_basis
        and terms.traps.apply_write_down_step_down
        and any(
            item.security_id.strip() and item.write_down_amount > ZERO
            for item in terms.portfolio_fee_items
        )
    ):
        warnings.append(
            "Whether the whole company is impaired is a judgement. The write-down was applied to the security. Result is not verified."
        )
    has_mid_period_step_down = (
        terms.step_down_trigger != StepDownTrigger.NONE
        and terms.step_down_date is not None
        and terms.period_start <= terms.step_down_date < terms.period_end
    )
    rule = terms.step_down_period_rule
    if rule == StepDownPeriodRule.OTHER:
        warnings.append(
            "Another step-down period rule is not modelled. Result is not verified."
        )
    elif rule == StepDownPeriodRule.NOT_SURE:
        warnings.append(
            "Not known how the agreement charges a period that contains a step-down. Result is not verified."
        )
    elif terms.billing_timing == "IN_ADVANCE" and has_mid_period_step_down and rule is None:
        warnings.append(
            "Not answered: how does the agreement charge a period billed in advance that contains a step-down? Result is not verified."
        )
    active = _active_fee_bases(terms)
    if FeeBasisType.NET_INVESTED_CAPITAL in active:
        warnings.append(
            "Net invested capital is not modelled separately from invested capital. Result is not verified."
        )
    if _invested_capital_missing(terms):
        warnings.append(
            "Invested capital is missing. This period's fee is charged on it, so the fee is not known. Result is not verified."
        )
    if FeeBasisType.NAV in active:
        warnings.append("No NAV is supplied, so a NAV fee basis is not modelled. Result is not verified.")
    if not terms.traps.prevent_cross_fund_offset_duplication:
        warnings.append(
            "The cross-fund offset check is off and sister-fund books are not an input. Result is not verified."
        )
    if any(
        item.affiliated_fund_count > 1
        and item.fund_ownership_share == Decimal("1")
        and _offsettable_amount(item, terms) is not None
        for item in terms.portfolio_fee_items
    ):
        warnings.append(
            "An offset item has more than one affiliated fund, and this fund's share was not given. Result is not verified."
        )
    return warnings


def _allocate_pool(
    total: Decimal,
    weights: dict[str, Decimal],
    policy: RoundingPolicy,
) -> dict[str, Decimal]:
    if policy == RoundingPolicy.ROUND_HALF_UP_CENTS:
        weight_sum = sum(weights.values(), ZERO)
        if weight_sum <= ZERO:
            return {key: ZERO for key in weights}
        return {key: q_cents(total * weight / weight_sum) for key, weight in weights.items()}
    return largest_remainder_allocate(total, weights)


def _per_lp_tolerance(configured: Decimal, expected: Decimal) -> Decimal:
    """A tolerance of 0 is strict. A larger tolerance is never shrunk."""
    if configured <= ZERO:
        return ZERO
    scaled = abs(expected) * _LP_ROUNDING_RATIO
    return configured if configured >= scaled else scaled


def _offset_credit_amount(amount: Decimal) -> Decimal:
    """A negative offset is a credit of that size."""
    amount = q_cents(amount)
    if amount < ZERO:
        return q_cents(-amount)
    return amount


def _line_total_sign(
    category: ItemCategory,
    partner_id: str,
    *,
    fee_line_basis: str | None,
    fee_partner_ids: set[str],
) -> Decimal:
    """1 adds the line, 0 leaves out money already in the fee, -1 subtracts a credit.

    The same sign is used for reported, expected, and variance.
    """
    if category != ItemCategory.FEE_OFFSET:
        return Decimal("1")
    separate = fee_line_basis == "GROSS" or partner_id not in fee_partner_ids
    if not separate:
        return ZERO
    return Decimal("-1")


def _signed_money(amount: Decimal, sign: Decimal) -> Decimal:
    return q_cents(amount * sign)


def _effective_deal_basis(
    item: PortfolioCompanyFeeInput,
    period_start: date,
    period_end: date,
    *,
    apply_write_down: bool,
) -> Decimal:
    """Compute time-weighted active cost basis for a deal (handles mid-quarter dates)."""
    total_days = max((period_end - period_start).days + 1, 1)
    write_down = item.write_down_amount if apply_write_down else ZERO
    net_static = max(item.lpa_basis_amount - write_down, ZERO)

    if item.effective_date is None or item.event_type is None:
        return net_static

    eff = item.effective_date
    acquired = item.acquired_date
    if acquired is not None and acquired > period_start:
        # Bought inside this span, then sold or written down.
        owned = D(max((period_end - acquired).days + 1, 0))
        reduced = D(max((period_end - eff).days + 1, 0))
        lost = item.lpa_basis_amount if item.event_type == "REALIZATION" else write_down
        weighted = (item.lpa_basis_amount * owned - lost * reduced) / D(total_days)
        return q_cents(max(weighted, ZERO))
    if eff <= period_start:
        if item.event_type == "REALIZATION":
            return ZERO
        return net_static
    if eff > period_end:
        if item.event_type == "ACQUISITION":
            return ZERO
        return item.lpa_basis_amount

    days_from_eff = D((period_end - eff).days + 1)
    days_before_eff = D(max((eff - period_start).days, 0))
    total_d = D(total_days)

    if item.event_type == "ACQUISITION":
        return q_cents(item.lpa_basis_amount * (days_from_eff / total_d))
    if item.event_type == "REALIZATION":
        return q_cents(item.lpa_basis_amount * (days_before_eff / total_d))
    if item.event_type == "WRITEDOWN":
        weighted_wd = write_down * (days_from_eff / total_d)
        return q_cents(max(item.lpa_basis_amount - weighted_wd, ZERO))
    return net_static


def _invested_by_partner(
    terms: FeeTermSheet,
    period_start: date,
    period_end: date,
    fee_paying_partners: list[PartnerFeeOverride],
    total_fee_paying_comm: Decimal,
) -> dict[str, Decimal]:
    """Each portfolio row keeps its own sale, acquisition, write-down, and excuse."""
    invested = {p.partner_id: ZERO for p in terms.partners}
    if period_end < period_start:
        return invested
    for item in terms.portfolio_fee_items:
        deal_basis = _effective_deal_basis(
            item,
            period_start,
            period_end,
            apply_write_down=terms.traps.apply_write_down_step_down,
        )
        if deal_basis <= ZERO:
            continue
        deal_key = item.deal_id or item.item_id
        participating = [
            p
            for p in fee_paying_partners
            if deal_key not in p.excused_deal_ids and item.portfolio_company not in p.excused_deal_ids
        ]
        if terms.excuse_allocation_mode == ExcuseAllocationMode.REDUCE_DEAL_BASIS:
            # Pro-rata by total commitments: exempt/GP/excused shares are
            # removed, never reallocated onto remaining investors.
            denom = sum((p.commitment_usd for p in terms.partners), ZERO)
        else:
            denom = sum((p.commitment_usd for p in participating), ZERO)
        if denom > ZERO:
            for p in participating:
                invested[p.partner_id] += q_cents(deal_basis * (p.commitment_usd / denom))
    return invested


def _compute_partner_fee_and_offset_pool(
    terms: FeeTermSheet,
) -> tuple[
    dict[str, Decimal],
    dict[str, Decimal],
    dict[str, str],
    dict[str, CalculationProof],
    list[BlockingFlag],
    list[str],
    list[str],
]:
    """Deterministically compute expected fee, offset, and CalculationProof per partner."""
    global_flags: list[BlockingFlag] = []
    sec_tags: list[str] = []
    setting_warnings = _unmodelled_setting_warnings(terms)

    if terms.mfn_clauses_unmodeled or terms.unmodeled_clauses:
        global_flags.append(BlockingFlag.POLICY_JUDGMENT_REQUIRED)
    if any(p.permanent_impairment_flag for p in terms.portfolio_fee_items):
        global_flags.append(BlockingFlag.POLICY_JUDGMENT_REQUIRED)

    for rule in terms.custom_rules:
        verify_custom_rule_boundaries(rule)

    is_post_step_down = (
        terms.step_down_trigger != StepDownTrigger.NONE
        and terms.step_down_date is not None
        and terms.period_start > terms.step_down_date
    )
    is_split_quarter = (
        terms.step_down_trigger != StepDownTrigger.NONE
        and terms.step_down_date is not None
        and terms.period_start <= terms.step_down_date < terms.period_end
        and terms.step_down_period_rule != StepDownPeriodRule.OPENING_WHOLE_PERIOD
    )

    fee_paying_partners = [
        p
        for p in terms.partners
        if not p.fee_exempt and not (terms.traps.exclude_gp_commitment_from_fee_base and p.is_gp)
    ]

    # Each security row is its own basis. A split quarter uses each part's own dates.
    total_fee_paying_comm = sum((p.commitment_usd for p in fee_paying_partners), ZERO)
    partner_invested_map = _invested_by_partner(
        terms, terms.period_start, terms.period_end, fee_paying_partners, total_fee_paying_comm
    )
    if is_split_quarter and terms.step_down_date is not None:
        post_start_date = date.fromordinal(terms.step_down_date.toordinal() + 1)
        pre_invested_map = _invested_by_partner(
            terms, terms.period_start, terms.step_down_date, fee_paying_partners, total_fee_paying_comm
        )
        post_invested_map = _invested_by_partner(
            terms, post_start_date, terms.period_end, fee_paying_partners, total_fee_paying_comm
        )
    else:
        pre_invested_map = partner_invested_map
        post_invested_map = partner_invested_map

    # Eligible offset pool. An excluded fee contributes only its offsettable interest.
    total_offset_pool = ZERO
    for item in terms.portfolio_fee_items:
        base_fee_amt = _offsettable_amount(item, terms)
        if base_fee_amt is None:
            continue
        fund_share_amt = q_cents(base_fee_amt * item.fund_ownership_share)
        total_offset_pool += q_cents(fund_share_amt * terms.offset_percentage)

    if terms.org_expense_cap > ZERO and terms.org_expenses_itd > terms.org_expense_cap:
        org_excess = q_cents(terms.org_expenses_itd - terms.org_expense_cap)
        total_offset_pool += q_cents(org_excess * terms.offset_percentage)

    fee_paying_weights: dict[str, Decimal] = {
        p.partner_id: (
            ZERO
            if (p.fee_exempt or (terms.traps.exclude_gp_commitment_from_fee_base and p.is_gp))
            else p.commitment_usd
        )
        for p in terms.partners
    }

    if sum(fee_paying_weights.values(), ZERO) > ZERO:
        partner_offset_share = _allocate_pool(
            total_offset_pool, fee_paying_weights, terms.rounding_policy
        )
        true_up_alloc = (
            _allocate_pool(terms.prior_period_true_up, fee_paying_weights, terms.rounding_policy)
            if terms.prior_period_true_up != ZERO
            else {p.partner_id: ZERO for p in terms.partners}
        )
        waiver_alloc = (
            _allocate_pool(terms.fee_waiver_amount, fee_paying_weights, terms.rounding_policy)
            if terms.fee_waiver_amount > ZERO
            else {p.partner_id: ZERO for p in terms.partners}
        )
    else:
        partner_offset_share = {p.partner_id: ZERO for p in terms.partners}
        true_up_alloc = {p.partner_id: ZERO for p in terms.partners}
        waiver_alloc = {p.partner_id: ZERO for p in terms.partners}

    expected_fees: dict[str, Decimal] = {}
    expected_offsets: dict[str, Decimal] = {}
    clause_refs: dict[str, str] = {}
    proofs: dict[str, CalculationProof] = {}

    full_fraction = day_count_fraction(
        terms.period_start, terms.period_end, terms.day_count.value
    )
    full_fraction_exact = day_count_fraction_exact(
        terms.period_start, terms.period_end, terms.day_count.value
    )
    csym = currency_symbol(terms.currency)

    for p in terms.partners:
        exempt = p.fee_exempt or (terms.traps.exclude_gp_commitment_from_fee_base and p.is_gp)
        if exempt:
            expected_fees[p.partner_id] = ZERO
            expected_offsets[p.partner_id] = ZERO
            clause_refs[p.partner_id] = f"{terms.lpa_version} §Fee-Exempt / GP Exclusion"
            proofs[p.partner_id] = CalculationProof(
                fee_basis_type="EXEMPT",
                fee_base_amount=ZERO,
                annual_rate=ZERO,
                day_count_convention=terms.day_count.value,
                day_fraction=full_fraction,
                gross_fee=ZERO,
                formula_steps=["Partner is fee-exempt or GP commitment excluded under LPA."],
            )
            continue

        partner_invested = q_cents(partner_invested_map[p.partner_id])
        pre_invested = q_cents(pre_invested_map[p.partner_id])
        post_invested = q_cents(post_invested_map[p.partner_id])
        base_pre = p.fee_rate_override if p.fee_rate_override is not None else terms.annual_fee_rate_pre
        base_post = p.fee_rate_override if p.fee_rate_override is not None else terms.annual_fee_rate_post
        discount_mult = Decimal("1") - p.fee_discount_pct
        rate_pre = base_pre * discount_mult
        rate_post = base_post * discount_mult

        if is_split_quarter and terms.step_down_date is not None:
            f1 = day_count_fraction(terms.period_start, terms.step_down_date, terms.day_count.value)
            f1_exact = day_count_fraction_exact(terms.period_start, terms.step_down_date, terms.day_count.value)
            post_start = date.fromordinal(terms.step_down_date.toordinal() + 1)
            f2 = day_count_fraction(post_start, terms.period_end, terms.day_count.value)
            f2_exact = day_count_fraction_exact(post_start, terms.period_end, terms.day_count.value)
            b1 = (
                p.commitment_usd
                if terms.fee_basis_pre_step_down == FeeBasisType.COMMITTED_CAPITAL
                else pre_invested
            )
            b2 = (
                p.commitment_usd
                if terms.fee_basis_post_step_down == FeeBasisType.COMMITTED_CAPITAL
                else post_invested
            )
            g1 = q_cents_exact(b1, rate_pre, f1_exact)
            g2 = q_cents_exact(b2, rate_post, f2_exact)
            gross = q_cents(g1 + g2)
            basis_used = b2
            basis_type_str = f"SPLIT ({terms.fee_basis_pre_step_down.value} -> {terms.fee_basis_post_step_down.value})"
            rate_used = rate_post
            gross_lines = [
                _gross_line(csym, b1, rate_pre, f1, terms.day_count.value, g1),
                _gross_line(csym, b2, rate_post, f2, terms.day_count.value, g2),
            ]
            clause_refs[p.partner_id] = f"{terms.lpa_version} §Step-Down Proration ({terms.step_down_date})"
        elif is_post_step_down:
            basis_used = (
                p.commitment_usd
                if terms.fee_basis_post_step_down == FeeBasisType.COMMITTED_CAPITAL
                else partner_invested
            )
            basis_type_str = terms.fee_basis_post_step_down.value
            rate_used = rate_post
            gross = q_cents_exact(basis_used, rate_used, full_fraction_exact)
            gross_lines = [
                _gross_line(csym, basis_used, rate_used, full_fraction, terms.day_count.value, gross)
            ]
            clause_refs[p.partner_id] = f"{terms.lpa_version} §Post-Step-Down ({basis_type_str})"
        else:
            basis_used = (
                p.commitment_usd
                if terms.fee_basis_pre_step_down == FeeBasisType.COMMITTED_CAPITAL
                else partner_invested
            )
            basis_type_str = terms.fee_basis_pre_step_down.value
            rate_used = rate_pre
            gross = q_cents_exact(basis_used, rate_used, full_fraction_exact)
            gross_lines = [
                _gross_line(csym, basis_used, rate_used, full_fraction, terms.day_count.value, gross)
            ]
            clause_refs[p.partner_id] = f"{terms.lpa_version} §Investment-Period ({basis_type_str})"

        for rule in terms.custom_rules:
            if rule.target_field == "gross_fee" and rule.approved_by:
                gross = q_cents(
                    eval_rule_node(
                        rule.ast,
                        {
                            "committed_capital": p.commitment_usd,
                            "invested_capital": partner_invested,
                            "net_invested_capital": partner_invested,
                            "annual_rate": rate_used,
                            "day_fraction": full_fraction,
                            "offset_pct": terms.offset_percentage,
                            "fee_credit_pool": partner_offset_share[p.partner_id],
                            "write_down_amount": ZERO,
                        },
                    )
                )

        curr_share = partner_offset_share[p.partner_id]
        avail_offset = q_cents(curr_share + p.prior_offset_carryforward)
        applied_offset = min(gross, avail_offset)
        carry_out = q_cents(max(avail_offset - applied_offset, ZERO))
        if not terms.traps.carry_forward_excess_offsets_per_lp:
            carry_out = ZERO
        true_up = true_up_alloc[p.partner_id]
        waiver = min(q_cents(gross - applied_offset), waiver_alloc[p.partner_id])
        net_expected = q_cents(max(gross - applied_offset - waiver + true_up, ZERO))

        expected_offsets[p.partner_id] = applied_offset
        expected_fees[p.partner_id] = net_expected

        steps = [
            f"Fee Base ({basis_type_str}): {csym}{basis_used:,.2f}",
            *gross_lines,
            f"Offset Pool Share: {csym}{curr_share:,.2f} + Prior Carryforward {csym}{p.prior_offset_carryforward:,.2f} = {csym}{avail_offset:,.2f} (Applied: {csym}{applied_offset:,.2f}, Carryforward Out: {csym}{carry_out:,.2f})",
        ]
        if p.fee_rate_override is not None:
            steps.insert(1, f"Partner Flat Rate Override Applied: {(p.fee_rate_override * 100):.4f}%")
        if p.fee_discount_pct > ZERO:
            steps.insert(1, f"Side-Letter Fee Discount Applied: {(p.fee_discount_pct * 100):.2f}% off governing rate")
        if waiver > ZERO:
            steps.append(f"GP Fee Waiver Applied: -{csym}{waiver:,.2f}")
        if true_up != ZERO:
            steps.append(f"Prior-Period True-Up: {csym}{true_up:,.2f}")
        steps.append(f"Expected Net Fee ({terms.billing_timing}): {csym}{net_expected:,.2f}")
        if terms.fee_line_basis == "GROSS":
            steps.append(
                f"Management fee line is before the offset: {csym}{q_cents(net_expected + applied_offset):,.2f}."
            )

        proofs[p.partner_id] = CalculationProof(
            fee_basis_type=basis_type_str,
            fee_base_amount=basis_used,
            annual_rate=rate_used,
            day_count_convention=terms.day_count.value,
            day_fraction=full_fraction,
            gross_fee=gross,
            prior_carryforward_in=p.prior_offset_carryforward,
            current_offset_share=curr_share,
            applied_offset=applied_offset,
            carryforward_out=carry_out,
            true_up_adjustment=true_up,
            fee_waiver_applied=waiver,
            formula_steps=steps,
        )

    return expected_fees, expected_offsets, clause_refs, proofs, global_flags, sec_tags, setting_warnings


_DAY_COUNTS = ("ACT/365", "ACT/360", "ACT/ACT", "30/360", "QUARTERLY_1_4")


def _cause_hypotheses(
    terms: FeeTermSheet,
) -> list[tuple[str, dict[str, Decimal], dict[str, Decimal]]]:
    """Change one rule at a time and recalculate.

    Mirrors `packages/engine/src/causes.ts`. Codes and order must match. A code is
    evidence only when its recalculation reproduces the billed amount.
    """
    changes: list[tuple[str, dict[str, object]]] = []
    dated = terms.step_down_trigger != StepDownTrigger.NONE and terms.step_down_date is not None
    if dated and terms.step_down_date < terms.period_end:
        if (
            terms.step_down_period_rule == StepDownPeriodRule.OPENING_WHOLE_PERIOD
            and terms.period_start <= terms.step_down_date
        ):
            changes.append(
                ("STEP_DOWN_SPLIT_BY_DAYS", {"step_down_period_rule": StepDownPeriodRule.SPLIT_BY_DAYS})
            )
        else:
            changes.append(("STEP_DOWN_IGNORED", {"step_down_trigger": StepDownTrigger.NONE}))
        if terms.period_start <= terms.step_down_date:
            day_before = date.fromordinal(terms.period_start.toordinal() - 1)
            changes.append(("STEP_DOWN_WHOLE_PERIOD", {"step_down_date": day_before}))
        # When only one of the two changes at the step-down, this is the same as ignoring it.
        if (
            terms.fee_basis_pre_step_down != terms.fee_basis_post_step_down
            and terms.annual_fee_rate_pre != terms.annual_fee_rate_post
        ):
            changes.append(("RATE_NOT_REDUCED", {"annual_fee_rate_post": terms.annual_fee_rate_pre}))
            changes.append(
                ("BASIS_NOT_REDUCED", {"fee_basis_post_step_down": terms.fee_basis_pre_step_down})
            )

    def without_event(event: str) -> dict[str, object]:
        def strip(i: PortfolioCompanyFeeInput) -> PortfolioCompanyFeeInput:
            if event == "ACQUISITION" and i.acquired_date is not None:
                return i.model_copy(update={"acquired_date": None})
            if i.event_type != event:
                return i
            # Without its sale, the investment still counts only from its purchase.
            return i.model_copy(
                update={
                    "event_type": "ACQUISITION" if i.acquired_date else None,
                    "effective_date": i.acquired_date,
                    "acquired_date": None,
                }
            )

        return {"portfolio_fee_items": [strip(i) for i in terms.portfolio_fee_items]}

    def partners_with(**update: object) -> dict[str, object]:
        return {"partners": [p.model_copy(update=update) for p in terms.partners]}

    if terms.traps.apply_write_down_step_down and any(
        i.write_down_amount > ZERO for i in terms.portfolio_fee_items
    ):
        traps = terms.traps.model_copy(update={"apply_write_down_step_down": False})
        changes.append(("WRITE_DOWN_IGNORED", {"traps": traps}))
    if any(i.event_type == "REALIZATION" for i in terms.portfolio_fee_items):
        changes.append(("SALE_IGNORED", without_event("REALIZATION")))
    if any(
        i.event_type == "ACQUISITION" or i.acquired_date is not None
        for i in terms.portfolio_fee_items
    ):
        changes.append(("PURCHASE_DATE_IGNORED", without_event("ACQUISITION")))
    if any(p.excused_deal_ids for p in terms.partners):
        changes.append(
            ("EXCUSED_INVESTMENT_LEFT_IN", partners_with(excused_deal_ids=[]))
        )
    changes.append(("OFFSET_NOT_APPLIED", {"offset_percentage": ZERO}))
    if any(i.fee_type == "DEFERRED_INTEREST" and i.gross_amount > ZERO for i in terms.portfolio_fee_items):
        changes.append(
            (
                "DEFERRED_INTEREST_OFFSET_MISSING",
                {
                    "portfolio_fee_items": [
                        i.model_copy(update={"gross_amount": ZERO})
                        if i.fee_type == "DEFERRED_INTEREST"
                        else i
                        for i in terms.portfolio_fee_items
                    ]
                },
            )
        )
    if any(p.prior_offset_carryforward > ZERO for p in terms.partners):
        changes.append(("CARRYFORWARD_NOT_APPLIED", partners_with(prior_offset_carryforward=ZERO)))
    if any(p.fee_discount_pct > ZERO for p in terms.partners):
        changes.append(("DISCOUNT_NOT_APPLIED", partners_with(fee_discount_pct=ZERO)))
    if any(p.fee_rate_override is not None for p in terms.partners):
        changes.append(("RATE_OVERRIDE_NOT_APPLIED", partners_with(fee_rate_override=None)))
    if terms.fee_waiver_amount > ZERO:
        changes.append(("WAIVER_NOT_APPLIED", {"fee_waiver_amount": ZERO}))
    if terms.prior_period_true_up != ZERO:
        changes.append(("TRUE_UP_NOT_APPLIED", {"prior_period_true_up": ZERO}))
    for convention in _DAY_COUNTS:
        if convention != terms.day_count.value:
            changes.append((f"DAY_COUNT_{convention}", {"day_count": type(terms.day_count)(convention)}))

    results: list[tuple[str, dict[str, Decimal], dict[str, Decimal]]] = []
    for code, change in changes:
        fees, offsets, *_ = _compute_partner_fee_and_offset_pool(terms.model_copy(update=change))
        results.append((code, fees, offsets))
    return results


def _proven_cause_code(
    terms: FeeTermSheet,
    hypotheses: list[tuple[str, dict[str, Decimal], dict[str, Decimal]]],
    category: ItemCategory,
    partner_id: str,
    reported: Decimal,
) -> str | None:
    """Codes whose recalculation reproduces the billed amount, joined by "|". None when none does."""
    matches: list[str] = []
    for code, fees, offsets in hypotheses:
        if category == ItemCategory.FEE_OFFSET:
            amount = offsets[partner_id]
        elif terms.fee_line_basis == "GROSS":
            amount = q_cents(fees[partner_id] + offsets[partner_id])
        else:
            amount = fees[partner_id]
        if abs(q_cents(reported - amount)) <= _per_lp_tolerance(terms.rounding_tolerance_per_lp, amount):
            matches.append(code)
    return "|".join(matches) or None


def _norm_partner_key(value: str) -> str:
    return " ".join(value.strip().lower().split())


def _build_unique_partner_lookup(terms: FeeTermSheet) -> dict[str, str | None]:
    """Map normalized partner_id and unique partner_name to canonical partner_id (None on collision)."""
    lookup: dict[str, str | None] = {}
    for p in terms.partners:
        id_key = _norm_partner_key(p.partner_id)
        if id_key:
            lookup[id_key] = p.partner_id
    for p in terms.partners:
        name_key = _norm_partner_key(p.partner_name)
        if not name_key:
            continue
        if name_key in lookup and lookup[name_key] != p.partner_id:
            lookup[name_key] = None
        else:
            lookup[name_key] = p.partner_id
    return lookup


def _resolve_partner_id(
    raw_pid: str,
    raw_name: str,
    partner_map: dict[str, PartnerFeeOverride],
    lookup: dict[str, str | None],
) -> str | None:
    """Resolve raw partner ID or legal name unambiguously to canonical partner_id."""
    if raw_pid in partner_map:
        return raw_pid
    for candidate in (raw_pid, raw_name):
        key = _norm_partner_key(candidate)
        if key and key in lookup:
            return lookup[key]
    return None


def verify_fee_notice(
    terms: FeeTermSheet,
    notice_items: list[NoticeLineItem],
    *,
    input_files: list[Path] | None = None,
    run_id: str | None = None,
) -> FeeVerificationReport:
    """Verify imported fee, offset, and capital-call notice items against FeeTermSheet."""
    if not notice_items:
        raise ValueError("Cannot verify an empty notice item list (fail-closed)")

    rid = run_id or f"FEE-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6]}"
    expected_fees, expected_offsets, clause_refs, proofs, global_flags, _, setting_warnings = (
        _compute_partner_fee_and_offset_pool(terms)
    )
    csym = currency_symbol(terms.currency)

    partner_map: dict[str, PartnerFeeOverride] = {p.partner_id: p for p in terms.partners}
    partner_lookup = _build_unique_partner_lookup(terms)
    resolved_pids: list[str | None] = [
        _resolve_partner_id(it.partner_id, it.partner_name, partner_map, partner_lookup)
        for it in notice_items
    ]

    seen_keys: dict[tuple[str, ItemCategory, str], int] = {}
    for it, rpid in zip(notice_items, resolved_pids):
        key = (rpid or it.partner_id, it.category, it.deal_id)
        seen_keys[key] = seen_keys.get(key, 0) + 1

    split_categories = {
        ItemCategory.CAPITAL_CALL,
        ItemCategory.DISTRIBUTION,
        ItemCategory.RECALLABLE_DISTRIBUTION,
    }
    split_total: dict[tuple[ItemCategory, str], Decimal] = {}
    split_investors: dict[tuple[ItemCategory, str], set[str]] = {}
    calls_by_investor: dict[str, Decimal] = {}
    for it, rpid in zip(notice_items, resolved_pids):
        if it.category == ItemCategory.CAPITAL_CALL:
            call_pid = rpid or it.partner_id
            calls_by_investor[call_pid] = calls_by_investor.get(call_pid, ZERO) + q_cents(it.reported_amount)
        if it.category not in split_categories or rpid is None:
            continue
        if seen_keys[(rpid, it.category, it.deal_id)] > 1:
            continue
        event_key = (it.category, it.deal_id)
        split_total[event_key] = split_total.get(event_key, ZERO) + q_cents(it.reported_amount)
        split_investors.setdefault(event_key, set()).add(rpid)

    split_fair: dict[tuple[ItemCategory, str], dict[str, Decimal]] = {}
    split_weight: dict[tuple[ItemCategory, str], dict[str, Decimal]] = {}
    split_weight_sum: dict[tuple[ItemCategory, str], Decimal] = {}
    for (cat, deal_id), total_amt in split_total.items():
        weights = {
            p.partner_id: (ZERO if (deal_id and deal_id in p.excused_deal_ids) else p.commitment_usd)
            for p in terms.partners
        }
        w_sum = sum(weights.values(), ZERO)
        if w_sum > ZERO and total_amt >= ZERO:
            alloc = largest_remainder_allocate(total_amt, weights)
        else:
            alloc = {p.partner_id: ZERO for p in terms.partners}
        split_fair[(cat, deal_id)] = alloc
        split_weight[(cat, deal_id)] = weights
        split_weight_sum[(cat, deal_id)] = w_sum

    def _split_proof(
        cat: ItemCategory,
        deal_id: str,
        weight: Decimal,
        w_sum: Decimal,
        fair: Decimal,
        shown: Decimal,
    ) -> CalculationProof:
        share = (weight / w_sum) if w_sum > ZERO else ZERO
        deal_label = deal_id or "GENERAL"
        return CalculationProof(
            fee_basis_type=cat.value,
            fee_base_amount=weight,
            annual_rate=share,
            day_count_convention=terms.day_count.value,
            day_fraction=Decimal("1"),
            gross_fee=shown,
            formula_steps=[
                f"Notice total ({cat.value}, deal {deal_label}): {csym}{split_total[(cat, deal_id)]:,.2f}.",
                f"This investor's commitment weight is {csym}{weight:,.2f} of {csym}{w_sum:,.2f}.",
                f"Fair share of that notice total: {csym}{fair:,.2f}.",
                "The notice total has nothing to be checked against.",
            ],
        )

    # Subsequent-close equalization verification (principal + ACT/365 interest)
    eq_expected_map: dict[tuple[ItemCategory, str], Decimal] = {}
    eq_proof_map: dict[tuple[ItemCategory, str], CalculationProof] = {}
    first_close = terms.initial_close_date or terms.period_start
    for p in terms.partners:
        if p.close_round > 1 and terms.prior_called_pct > ZERO:
            c_date = p.close_date or terms.period_end
            days_el = max((c_date - first_close).days, 0)
            eq_prin = q_cents(p.commitment_usd * terms.prior_called_pct)
            eq_int = q_cents(
                eq_prin * terms.equalization_interest_rate * (D(days_el) / D(365))
            )
            eq_expected_map[(ItemCategory.EQUALIZATION_PRINCIPAL, p.partner_id)] = eq_prin
            eq_expected_map[(ItemCategory.EQUALIZATION_INTEREST, p.partner_id)] = eq_int
            eq_proof_map[(ItemCategory.EQUALIZATION_PRINCIPAL, p.partner_id)] = CalculationProof(
                fee_basis_type="EQUALIZATION_PRINCIPAL",
                fee_base_amount=p.commitment_usd,
                annual_rate=terms.prior_called_pct,
                day_count_convention="ACT/365",
                day_fraction=Decimal("1"),
                gross_fee=eq_prin,
                formula_steps=[
                    f"Catch-Up Principal: {csym}{p.commitment_usd:,.2f} × {(terms.prior_called_pct * Decimal('100')):.2f}% = {csym}{eq_prin:,.2f}"
                ],
            )
            eq_proof_map[(ItemCategory.EQUALIZATION_INTEREST, p.partner_id)] = CalculationProof(
                fee_basis_type="EQUALIZATION_INTEREST",
                fee_base_amount=eq_prin,
                annual_rate=terms.equalization_interest_rate,
                day_count_convention="ACT/365",
                day_fraction=D(days_el) / D(365),
                gross_fee=eq_int,
                formula_steps=[
                    f"Catch-Up Principal: {csym}{eq_prin:,.2f}",
                    f"Equalization Interest ({days_el}/365 ACT/365 @ {(terms.equalization_interest_rate * Decimal('100')):.2f}%): {csym}{eq_int:,.2f}",
                ],
            )

    prelim_items: list[FeeVerificationItem] = []
    hypotheses: list[tuple[str, dict[str, Decimal], dict[str, Decimal]]] | None = None
    rounding_candidate_sum = ZERO
    disclosure_requests: list[DisclosureRequestItem] = []
    report_warnings: list[str] = list(setting_warnings)
    if setting_warnings:
        global_flags.append(BlockingFlag.POLICY_JUDGMENT_REQUIRED)
    missing_partner_ids: list[str] = []

    for it in notice_items:
        raw_amt = D(it.reported_amount)
        rounded_amt = q_cents(raw_amt)
        if raw_amt != rounded_amt:
            report_warnings.append(
                f"Sub-cent precision: item {it.item_id} ({it.partner_id}) reported {raw_amt} rounded to {rounded_amt}."
            )

    if terms.perspective == VerificationPerspective.LP_ONLY:
        if not terms.portfolio_fee_items:
            disclosure_requests.append(
                DisclosureRequestItem(
                    field_name="Portfolio-Company Fee & Offset Schedule",
                    ilpa_v2_ref="ILPA Template v2.0 §3 (Fee Offsets & Carryforwards)",
                    reason="LP-only documents did not include underlying transaction, monitoring, or deferred-interest fee schedules.",
                )
            )
        if terms.side_letters_provided_count < terms.amendment_count_known or terms.mfn_clauses_unmodeled:
            disclosure_requests.append(
                DisclosureRequestItem(
                    field_name="LPA Amendments & Applicable MFN Elections",
                    ilpa_v2_ref="LPA §Side Letters / MFN Compendium",
                    reason="Number of confirmed side-letter amendments is below known amendment count.",
                )
            )

    for index, (it, rpid) in enumerate(zip(notice_items, resolved_pids)):
        canon_pid = rpid or it.partner_id
        key = (canon_pid, it.category, it.deal_id)
        flags = list(global_flags)
        if seen_keys[key] > 1 or rpid is None:
            flags.append(BlockingFlag.AMBIGUOUS_MATCH)

        if (
            terms.perspective == VerificationPerspective.LP_ONLY
            and it.category == ItemCategory.FEE_OFFSET
            and not terms.portfolio_fee_items
        ):
            prelim_items.append(
                FeeVerificationItem(
                    item_id=it.item_id,
                    partner_id=canon_pid,
                    category=it.category,
                    reported_amount=q_cents(it.reported_amount),
                    expected_amount=None,
                    variance=None,
                    abs_variance=None,
                    coverage_status=CoverageStatus.NOT_EVALUATED,
                    variance_bucket=VarianceBucket.UNVERIFIED,
                    blocking_flags=flags + [BlockingFlag.MISSING_DISCLOSURE],
                    lpa_clause_ref=f"{terms.lpa_version} §Fee-Offset (Undisclosed in LP Notice)",
                    explanation="Portfolio-company fee detail not disclosed in LP-only documents; cannot verify offset.",
                    source_ref=it.source_ref,
                )
            )
            continue

        if BlockingFlag.AMBIGUOUS_MATCH in flags:
            prelim_items.append(
                FeeVerificationItem(
                    item_id=it.item_id,
                    partner_id=canon_pid,
                    category=it.category,
                    reported_amount=q_cents(it.reported_amount),
                    expected_amount=None,
                    variance=None,
                    abs_variance=None,
                    coverage_status=CoverageStatus.NOT_EVALUATED,
                    variance_bucket=VarianceBucket.UNVERIFIED,
                    blocking_flags=flags,
                    lpa_clause_ref=clause_refs.get(canon_pid, terms.lpa_version),
                    explanation="Unknown partner ID or duplicate line item requires human disambiguation.",
                    source_ref=it.source_ref,
                )
            )
            continue

        if it.category in split_categories:
            reported = q_cents(it.reported_amount)
            event_key = (it.category, it.deal_id)
            fair = split_fair[event_key].get(canon_pid, ZERO)
            weight = split_weight[event_key].get(canon_pid, ZERO)
            w_sum = split_weight_sum[event_key]
            sole = len(split_investors[event_key]) < 2
            tol_fair = _per_lp_tolerance(terms.rounding_tolerance_per_lp, fair)
            clause = clause_refs.get(canon_pid, terms.lpa_version)

            if it.category == ItemCategory.CAPITAL_CALL:
                p_obj = partner_map[canon_pid]
                unfunded = compute_unfunded_commitment(
                    p_obj.commitment_usd,
                    p_obj.itd_contributions,
                    p_obj.itd_recallable_distributions,
                )
                prior = ZERO
                for earlier, earlier_pid in zip(notice_items[:index], resolved_pids[:index]):
                    earlier_canon = earlier_pid or earlier.partner_id
                    if earlier.category == ItemCategory.CAPITAL_CALL and earlier_canon == canon_pid:
                        prior += q_cents(earlier.reported_amount)
                remaining = q_cents(max(unfunded - prior, ZERO))
                over = q_cents(reported - remaining)
                total_calls = calls_by_investor.get(canon_pid, ZERO)
                tol_cap = _per_lp_tolerance(terms.rounding_tolerance_per_lp, remaining)
                tol_unfunded = _per_lp_tolerance(terms.rounding_tolerance_per_lp, unfunded)
                calls_exceed = q_cents(total_calls - unfunded) > tol_unfunded
                if calls_exceed and over > tol_cap:
                    prelim_items.append(
                        FeeVerificationItem(
                            item_id=it.item_id,
                            partner_id=canon_pid,
                            category=it.category,
                            reported_amount=reported,
                            expected_amount=remaining,
                            variance=over,
                            abs_variance=abs(over),
                            coverage_status=CoverageStatus.DISAGREEMENT,
                            variance_bucket=VarianceBucket.MATERIAL_DISAGREEMENT,
                            blocking_flags=flags,
                            lpa_clause_ref=clause,
                            explanation=(
                                f"Call of {csym}{reported:,.2f} is above the unfunded commitment "
                                f"still available on this line ({csym}{remaining:,.2f}). "
                                f"The excess is {csym}{over:,.2f}."
                            ),
                            source_ref=it.source_ref,
                            calculation_proof=_split_proof(
                                it.category, it.deal_id, weight, w_sum, fair, remaining
                            ),
                        )
                    )
                    continue

            diff = abs(q_cents(reported - fair))
            if diff > tol_fair and (not sole or weight == ZERO):
                variance = q_cents(reported - fair)
                prelim_items.append(
                    FeeVerificationItem(
                        item_id=it.item_id,
                        partner_id=canon_pid,
                        category=it.category,
                        reported_amount=reported,
                        expected_amount=fair,
                        variance=variance,
                        abs_variance=abs(variance),
                        coverage_status=CoverageStatus.DISAGREEMENT,
                        variance_bucket=VarianceBucket.MATERIAL_DISAGREEMENT,
                        blocking_flags=flags,
                        lpa_clause_ref=clause,
                        explanation=(
                            f"This line is {csym}{reported:,.2f} and this investor's share of the notice "
                            f"is {csym}{fair:,.2f}."
                        ),
                        source_ref=it.source_ref,
                        calculation_proof=_split_proof(
                            it.category, it.deal_id, weight, w_sum, fair, fair
                        ),
                    )
                )
                continue

            proof = _split_proof(it.category, it.deal_id, weight, w_sum, fair, fair)
            if sole:
                explanation = (
                    "Only one investor is on this notice, so the split says nothing. "
                    "The total has nothing to be checked against."
                )
                prelim_items.append(
                    FeeVerificationItem(
                        item_id=it.item_id,
                        partner_id=canon_pid,
                        category=it.category,
                        reported_amount=reported,
                        expected_amount=None,
                        variance=None,
                        abs_variance=None,
                        coverage_status=CoverageStatus.NOT_EVALUATED,
                        variance_bucket=VarianceBucket.UNVERIFIED,
                        blocking_flags=flags,
                        lpa_clause_ref=clause,
                        explanation=explanation,
                        source_ref=it.source_ref,
                        calculation_proof=proof,
                    )
                )
                continue

            right_split = (
                "The split between investors is right, but the total has nothing to be checked against."
            )
            if it.category == ItemCategory.CAPITAL_CALL:
                prelim_items.append(
                    FeeVerificationItem(
                        item_id=it.item_id,
                        partner_id=canon_pid,
                        category=it.category,
                        reported_amount=reported,
                        expected_amount=None,
                        variance=None,
                        abs_variance=None,
                        coverage_status=CoverageStatus.NOT_EVALUATED,
                        variance_bucket=VarianceBucket.UNVERIFIED,
                        blocking_flags=flags,
                        lpa_clause_ref=clause,
                        explanation=right_split,
                        source_ref=it.source_ref,
                        calculation_proof=proof,
                    )
                )
                continue

            variance = q_cents(reported - fair)
            abs_var = abs(variance)
            if abs_var == ZERO:
                bucket = VarianceBucket.EXACT_MATCH
            else:
                rounding_candidate_sum += abs_var
                bucket = VarianceBucket.ROUNDING_CONVENTION_DELTA
            prelim_items.append(
                FeeVerificationItem(
                    item_id=it.item_id,
                    partner_id=canon_pid,
                    category=it.category,
                    reported_amount=reported,
                    expected_amount=fair,
                    variance=variance,
                    abs_variance=abs_var,
                    coverage_status=CoverageStatus.PARTIAL,
                    variance_bucket=bucket,
                    blocking_flags=flags,
                    lpa_clause_ref=clause,
                    explanation=right_split,
                    source_ref=it.source_ref,
                    calculation_proof=proof,
                )
            )
            continue

        if it.category == ItemCategory.MANAGEMENT_FEE:
            net = expected_fees[canon_pid]
            applied = expected_offsets[canon_pid]
            gross_line = q_cents(net + applied)
            reported_fee = q_cents(it.reported_amount)
            if terms.fee_line_basis is None:
                tol_off = _per_lp_tolerance(terms.rounding_tolerance_per_lp, applied)
                tol_fee = _per_lp_tolerance(terms.rounding_tolerance_per_lp, gross_line)
                offset_amounts = []
                for other, other_pid in zip(notice_items, resolved_pids):
                    if other.category != ItemCategory.FEE_OFFSET:
                        continue
                    other_canon = other_pid or other.partner_id
                    if other_canon != canon_pid or other_pid is None:
                        continue
                    if seen_keys[(other_canon, other.category, other.deal_id)] > 1:
                        continue
                    offset_amounts.append(_offset_credit_amount(other.reported_amount))
                matching_offset = any(
                    amt != ZERO and abs(q_cents(amt - applied)) <= tol_off for amt in offset_amounts
                )
                if matching_offset and abs(q_cents(reported_fee - gross_line)) <= tol_fee:
                    judge_flags = list(flags)
                    if BlockingFlag.POLICY_JUDGMENT_REQUIRED not in judge_flags:
                        judge_flags.append(BlockingFlag.POLICY_JUDGMENT_REQUIRED)
                    prelim_items.append(
                        FeeVerificationItem(
                            item_id=it.item_id,
                            partner_id=canon_pid,
                            category=it.category,
                            reported_amount=reported_fee,
                            expected_amount=None,
                            variance=None,
                            abs_variance=None,
                            coverage_status=CoverageStatus.NOT_EVALUATED,
                            variance_bucket=VarianceBucket.UNVERIFIED,
                            blocking_flags=judge_flags,
                            lpa_clause_ref=clause_refs.get(canon_pid, terms.lpa_version),
                            explanation=(
                                f"The fee line of {csym}{reported_fee:,.2f} matches the fee before the offset "
                                f"({csym}{gross_line:,.2f}). The fee after the offset is {csym}{net:,.2f}. "
                                f"It is right if the fee line is before the offset. "
                                f"It is too much by the offset ({csym}{applied:,.2f}) if the fee line is after the offset. "
                                f"Set Fee line is shown to Before the offset or After the offset."
                            ),
                            source_ref=it.source_ref,
                            calculation_proof=proofs.get(canon_pid),
                        )
                    )
                    continue
            expected = gross_line if terms.fee_line_basis == "GROSS" else net
            calc_proof = proofs.get(canon_pid)
        elif it.category == ItemCategory.FEE_OFFSET:
            expected = expected_offsets[canon_pid]
            calc_proof = proofs.get(canon_pid)
        elif it.category in (
            ItemCategory.EQUALIZATION_PRINCIPAL,
            ItemCategory.EQUALIZATION_INTEREST,
        ):
            eq_key = (it.category, canon_pid)
            if eq_key not in eq_expected_map:
                prelim_items.append(
                    FeeVerificationItem(
                        item_id=it.item_id,
                        partner_id=canon_pid,
                        category=it.category,
                        reported_amount=q_cents(it.reported_amount),
                        expected_amount=None,
                        variance=None,
                        abs_variance=None,
                        coverage_status=CoverageStatus.NOT_EVALUATED,
                        variance_bucket=VarianceBucket.UNVERIFIED,
                        blocking_flags=flags,
                        lpa_clause_ref=clause_refs.get(canon_pid, terms.lpa_version),
                        explanation="Not checked: Caliper does not calculate late-investor catch-up.",
                        source_ref=it.source_ref,
                    )
                )
                continue
            expected = eq_expected_map[eq_key]
            calc_proof = eq_proof_map.get(eq_key) or proofs.get(canon_pid)
        else:
            prelim_items.append(
                FeeVerificationItem(
                    item_id=it.item_id,
                    partner_id=canon_pid,
                    category=it.category,
                    reported_amount=q_cents(it.reported_amount),
                    expected_amount=None,
                    variance=None,
                    abs_variance=None,
                    coverage_status=CoverageStatus.NOT_EVALUATED,
                    variance_bucket=VarianceBucket.UNVERIFIED,
                    blocking_flags=flags,
                    lpa_clause_ref=clause_refs.get(canon_pid, terms.lpa_version),
                    explanation="This line has no check.",
                    source_ref=it.source_ref,
                )
            )
            continue

        reported = q_cents(it.reported_amount)
        credit_note = ""
        if it.category == ItemCategory.FEE_OFFSET and reported < ZERO:
            reported = _offset_credit_amount(reported)
            credit_note = (
                f" The notice prints this offset as a negative amount."
                f" That is a credit of {csym}{reported:,.2f}."
            )
        variance = q_cents(reported - expected)
        abs_var = abs(variance)

        if abs_var == ZERO:
            cov = (
                CoverageStatus.PARTIAL
                if BlockingFlag.POLICY_JUDGMENT_REQUIRED in flags
                else CoverageStatus.VERIFIED_FULL
            )
            bucket = VarianceBucket.EXACT_MATCH
            cause_code = None
            expl = "Exact penny match against Fee-Term Sheet." + credit_note
        elif abs_var <= _per_lp_tolerance(terms.rounding_tolerance_per_lp, expected):
            rounding_candidate_sum += abs_var
            cov = (
                CoverageStatus.PARTIAL
                if BlockingFlag.POLICY_JUDGMENT_REQUIRED in flags
                else CoverageStatus.VERIFIED_FULL
            )
            bucket = VarianceBucket.ROUNDING_CONVENTION_DELTA
            cause_code = None
            tol = _per_lp_tolerance(terms.rounding_tolerance_per_lp, expected)
            expl = f"Within per-LP rounding tolerance ({csym}{q_cents(tol):,.2f})." + credit_note
        else:
            cov = CoverageStatus.DISAGREEMENT
            bucket = VarianceBucket.MATERIAL_DISAGREEMENT
            cause_code = None
            if it.category in (ItemCategory.MANAGEMENT_FEE, ItemCategory.FEE_OFFSET):
                if hypotheses is None:
                    hypotheses = _cause_hypotheses(terms)
                cause_code = _proven_cause_code(terms, hypotheses, it.category, canon_pid, reported)
            expl = (
                f"Material variance of {csym}{variance:,.2f} (reported {csym}{reported:,.2f} vs. "
                f"expected {csym}{expected:,.2f}) under {clause_refs.get(canon_pid, terms.lpa_version)}."
                + credit_note
            )

        prelim_items.append(
            FeeVerificationItem(
                item_id=it.item_id,
                partner_id=canon_pid,
                category=it.category,
                reported_amount=reported,
                expected_amount=expected,
                variance=variance,
                abs_variance=abs_var,
                coverage_status=cov,
                variance_bucket=bucket,
                blocking_flags=flags,
                lpa_clause_ref=clause_refs.get(canon_pid, terms.lpa_version),
                explanation=expl,
                source_ref=it.source_ref,
                cause_code=cause_code,
                calculation_proof=calc_proof,
            )
        )

    if rounding_candidate_sum > terms.rounding_tolerance_fund:
        for idx, item in enumerate(prelim_items):
            if item.variance_bucket == VarianceBucket.ROUNDING_CONVENTION_DELTA:
                prelim_items[idx] = item.model_copy(
                    update={
                        "coverage_status": CoverageStatus.DISAGREEMENT,
                        "variance_bucket": VarianceBucket.MATERIAL_DISAGREEMENT,
                        "explanation": (
                            f"Aggregate rounding delta ({csym}{rounding_candidate_sum:,.2f}) exceeded fund "
                            f"cap ({csym}{terms.rounding_tolerance_fund:,.2f}); promoted to MATERIAL_DISAGREEMENT."
                        ),
                    }
                )

    has_mgmt_fee_lines = any(it.category == ItemCategory.MANAGEMENT_FEE for it in notice_items)
    if has_mgmt_fee_lines:
        resolved_mgmt_pids = {
            rpid
            for it, rpid in zip(notice_items, resolved_pids)
            if it.category == ItemCategory.MANAGEMENT_FEE and rpid is not None
        }
        for p in terms.partners:
            exempt = p.fee_exempt or (terms.traps.exclude_gp_commitment_from_fee_base and p.is_gp)
            net_fee = expected_fees.get(p.partner_id, ZERO)
            applied_off = expected_offsets.get(p.partner_id, ZERO)
            exp_fee = q_cents(net_fee + applied_off) if terms.fee_line_basis == "GROSS" else net_fee
            if not exempt and exp_fee > ZERO and p.partner_id not in resolved_mgmt_pids:
                missing_partner_ids.append(p.partner_id)
                prelim_items.append(
                    FeeVerificationItem(
                        item_id=f"MISSING-{p.partner_id}",
                        partner_id=p.partner_id,
                        category=ItemCategory.MANAGEMENT_FEE,
                        reported_amount=ZERO,
                        expected_amount=exp_fee,
                        variance=q_cents(ZERO - exp_fee),
                        abs_variance=exp_fee,
                        coverage_status=CoverageStatus.NOT_EVALUATED,
                        variance_bucket=VarianceBucket.UNVERIFIED,
                        blocking_flags=list(global_flags) + [BlockingFlag.MISSING_PARTNER_NOTICE],
                        lpa_clause_ref=clause_refs.get(p.partner_id, terms.lpa_version),
                        explanation=(
                            f"Completeness error: partner {p.partner_id} has expected fee "
                            f"{csym}{exp_fee:,.2f} but no management fee notice line was provided."
                        ),
                        calculation_proof=proofs.get(p.partner_id),
                    )
                )

    if terms.fee_line_basis == "GROSS":
        notice_fee_partners = {
            rpid
            for it, rpid in zip(notice_items, resolved_pids)
            if it.category == ItemCategory.MANAGEMENT_FEE
            and rpid is not None
            and seen_keys[(rpid, it.category, it.deal_id)] == 1
        }
        notice_offset_partners = {
            rpid or it.partner_id
            for it, rpid in zip(notice_items, resolved_pids)
            if it.category == ItemCategory.FEE_OFFSET
        }
        for pid in sorted(notice_fee_partners):
            applied_off = expected_offsets.get(pid, ZERO)
            if applied_off <= ZERO or pid in notice_offset_partners:
                continue
            prelim_items.append(
                FeeVerificationItem(
                    item_id=f"MISSING-OFFSET-{pid}",
                    partner_id=pid,
                    category=ItemCategory.FEE_OFFSET,
                    reported_amount=ZERO,
                    expected_amount=applied_off,
                    variance=q_cents(ZERO - applied_off),
                    abs_variance=applied_off,
                    coverage_status=CoverageStatus.DISAGREEMENT,
                    variance_bucket=VarianceBucket.MATERIAL_DISAGREEMENT,
                    blocking_flags=list(global_flags),
                    lpa_clause_ref=clause_refs.get(pid, terms.lpa_version),
                    explanation=(
                        f"No offset line was on the notice. The offset of {csym}{applied_off:,.2f} was not given."
                    ),
                    calculation_proof=proofs.get(pid),
                )
            )

    if _invested_capital_missing(terms):
        prelim_items = _without_fee_figures(prelim_items)

    # Diplomatic, relationship-safe LP-to-GP Audit Inquiry Memoranda (NEVER include internal SEC_* tags)
    letters: list[AuditInquiryLetter] = []
    for item in prelim_items:
        if item.variance_bucket == VarianceBucket.MATERIAL_DISAGREEMENT and item.variance is not None:
            letters.append(
                AuditInquiryLetter(
                    inquiry_id=f"INQ-{item.item_id}",
                    subject=f"Fee Schedule Tie-Out Question: {item.partner_id} ({terms.period_label})",
                    partner_id=item.partner_id,
                    cause_code=item.cause_code,
                    dollar_impact=item.variance,
                    lpa_clause_ref=item.lpa_clause_ref,
                    body_markdown=(
                        f"Dear Fund Administration & Finance Team,\n\n"
                        f"While completing our routine quarterly reconciliation for {terms.fund_name} "
                        f"({terms.period_label}) against {item.lpa_clause_ref}, we noted a calculation "
                        f"difference on line item {item.item_id} ({item.partner_id}):\n"
                        f"- Notice Reported: {csym}{item.reported_amount:,.2f}\n"
                        f"- Independent Recalculation: {csym}{item.expected_amount:,.2f}\n"
                        f"- Difference: {csym}{item.variance:,.2f}\n\n"
                        f"Could you please share the supporting fee-basis and offset schedule for this period "
                        f"so we can align our records prior to sign-off?\n"
                    ),
                )
            )

    if terms.perspective == VerificationPerspective.GP_PRE_RELEASE:
        amendment_status = AmendmentStatus.NOT_APPLICABLE
    elif (
        terms.side_letters_provided_count >= terms.amendment_count_known
        and not terms.mfn_clauses_unmodeled
    ):
        amendment_status = AmendmentStatus.COMPLETE_VERIFIED
    else:
        amendment_status = AmendmentStatus.PROVISIONAL_UNCONFIRMED_AMENDMENTS

    fee_partner_ids = {
        i.partner_id for i in prelim_items if i.category == ItemCategory.MANAGEMENT_FEE
    }
    prelim_items = [
        item.model_copy(
            update={
                "counts_in_total": _line_total_sign(
                    item.category,
                    item.partner_id,
                    fee_line_basis=terms.fee_line_basis,
                    fee_partner_ids=fee_partner_ids,
                )
            }
        )
        for item in prelim_items
    ]

    def _signed_variance(item: FeeVerificationItem) -> Decimal:
        if item.variance is None:
            return ZERO
        return _signed_money(item.variance, item.counts_in_total)

    total_reported = q_cents(
        sum((_signed_money(i.reported_amount, i.counts_in_total) for i in prelim_items), ZERO)
    )
    total_expected = q_cents(
        sum(
            (
                _signed_money(i.expected_amount, i.counts_in_total)
                for i in prelim_items
                if i.expected_amount is not None
            ),
            ZERO,
        )
    )
    material = [
        i
        for i in prelim_items
        if i.counts_in_total != ZERO
        and i.variance_bucket == VarianceBucket.MATERIAL_DISAGREEMENT
        and i.variance is not None
    ]
    total_mat_var = q_cents(sum((_signed_variance(i) for i in material), ZERO))
    total_abs_mat_var = q_cents(sum((abs(_signed_variance(i)) for i in material), ZERO))
    mat_var_by_cat: dict[str, Decimal] = {}
    for i in material:
        ck = i.category.value
        mat_var_by_cat[ck] = q_cents(mat_var_by_cat.get(ck, ZERO) + _signed_variance(i))
    total_round_delta = q_cents(
        sum(
            (
                i.variance
                for i in prelim_items
                if i.variance_bucket == VarianceBucket.ROUNDING_CONVENTION_DELTA
                and i.variance is not None
            ),
            ZERO,
        )
    )

    disagreement_cnt = sum(
        1 for i in prelim_items if i.coverage_status == CoverageStatus.DISAGREEMENT
    )
    verified_cnt = sum(
        1 for i in prelim_items if i.coverage_status == CoverageStatus.VERIFIED_FULL
    )
    partial_cnt = sum(
        1 for i in prelim_items if i.coverage_status == CoverageStatus.PARTIAL
    )
    not_eval_cnt = sum(
        1 for i in prelim_items if i.coverage_status == CoverageStatus.NOT_EVALUATED
    )

    if missing_partner_ids:
        ver_status = VerificationStatus.INCOMPLETE_MISSING_PARTNERS
    elif disagreement_cnt > 0:
        ver_status = VerificationStatus.DISAGREEMENTS_FOUND
    elif setting_warnings or not_eval_cnt > 0 or partial_cnt > 0:
        ver_status = VerificationStatus.NOT_EVALUATED
    else:
        ver_status = VerificationStatus.VERIFIED

    included_breaks = [
        i
        for i in prelim_items
        if i.counts_in_total == ZERO
        and i.coverage_status == CoverageStatus.DISAGREEMENT
        and i.variance is not None
    ]
    included_abs = q_cents(sum((abs(i.variance) for i in included_breaks if i.variance is not None), ZERO))
    checked_breaks = [i for i in material if i.expected_amount is not None]
    checked_reported = q_cents(
        sum((_signed_money(i.reported_amount, i.counts_in_total) for i in checked_breaks), ZERO)
    )
    checked_expected = q_cents(
        sum(
            (
                _signed_money(i.expected_amount, i.counts_in_total)
                for i in checked_breaks
                if i.expected_amount is not None
            ),
            ZERO,
        )
    )
    unchecked_items = [i for i in prelim_items if i.expected_amount is None]
    unchecked_amt = q_cents(sum((i.reported_amount for i in unchecked_items), ZERO))
    unchecked_note = ""
    if unchecked_items:
        unchecked_note = (
            f" {csym}{unchecked_amt:,.2f} on {len(unchecked_items)} line(s) was not checked."
        )

    if disagreement_cnt > 0 and total_mat_var == ZERO and total_abs_mat_var == ZERO and included_abs > ZERO:
        total_abs_mat_var = included_abs
        where = "a line" if disagreement_cnt == 1 else "lines"
        var_line = (
            f"Identified {disagreement_cnt} material disagreement(s) on {where} already included in the fee. "
            f"It does not change the amount payable. "
            f"Size {csym}{total_abs_mat_var:,.2f}."
        )
    elif disagreement_cnt > 0 and total_abs_mat_var != abs(total_mat_var):
        cat_parts = ", ".join(
            f"{k} {csym}{v:+,.2f}" for k, v in sorted(mat_var_by_cat.items())
        )
        var_line = (
            f"Identified {disagreement_cnt} material disagreement(s) with gross exposure "
            f"{csym}{total_abs_mat_var:,.2f} (net {csym}{total_mat_var:,.2f}: {cat_parts})."
            f"{unchecked_note}"
        )
    elif disagreement_cnt > 0:
        var_line = (
            f"Identified {disagreement_cnt} material disagreement(s) totaling {csym}{total_mat_var:,.2f} "
            f"(reported {csym}{checked_reported:,.2f} vs. expected {csym}{checked_expected:,.2f})."
            f"{unchecked_note}"
        )
    else:
        matched_items = [
            i
            for i in prelim_items
            if i.expected_amount is not None
            and i.coverage_status in (CoverageStatus.VERIFIED_FULL, CoverageStatus.PARTIAL)
            and i.counts_in_total != ZERO
        ]
        matched_amt = q_cents(
            sum(
                (
                    _signed_money(i.expected_amount, i.counts_in_total)
                    for i in matched_items
                    if i.expected_amount is not None
                ),
                ZERO,
            )
        )
        var_line = (
            f"{len(matched_items)} line(s) matched ({csym}{matched_amt:,.2f}). "
            f"{not_eval_cnt} line(s) were not checked. "
            f"Rounding delta {csym}{total_round_delta:,.2f}."
        )

    exec_summary = [
        f"Recalculated {len(prelim_items)} notice line(s) for {terms.fund_name} ({terms.period_label}, {terms.currency}) using {terms.day_count.value}.",
        (
            f"Incomplete notice: missing line item(s) for partner(s) {', '.join(missing_partner_ids)}."
            if missing_partner_ids
            else var_line
        ),
        f"Verification status: {ver_status.value} | Amendment status: {amendment_status.value}. Non-Reliance Oversight Evidence.",
    ]

    report = FeeVerificationReport(
        run_id=rid,
        fund_id=terms.fund_id,
        fund_name=terms.fund_name,
        period_label=terms.period_label,
        currency=terms.currency,
        perspective=terms.perspective.value,
        verification_status=ver_status,
        amendment_status=amendment_status,
        missing_partner_ids=missing_partner_ids,
        warnings=report_warnings,
        executive_summary=exec_summary,
        disclosure_requests=disclosure_requests,
        items_checked=len(prelim_items),
        verified_full_count=verified_cnt,
        rounding_delta_count=sum(
            1
            for i in prelim_items
            if i.variance_bucket == VarianceBucket.ROUNDING_CONVENTION_DELTA
        ),
        disagreement_count=disagreement_cnt,
        partial_count=partial_cnt,
        not_evaluated_count=not_eval_cnt,
        blocking_flag_count=sum(1 for i in prelim_items if i.blocking_flags),
        total_reported=total_reported,
        total_expected=total_expected,
        total_material_variance=total_mat_var,
        total_abs_material_variance=total_abs_mat_var,
        material_variance_by_category=mat_var_by_cat,
        total_rounding_delta=total_round_delta,
        items=prelim_items,
        audit_inquiry_letters=letters,
        manifest_sha256="",
        manifest_summary={},
    )
    payload = report.model_dump(mode="json")
    payload.pop("manifest_sha256", None)
    payload.pop("manifest_summary", None)
    manifest = RunManifest.build(
        run_id=rid,
        rule_version=terms.lpa_version,
        perspective=terms.perspective.value,
        input_files=input_files,
        term_sheet_payload=terms.model_dump(mode="json"),
        output_summary_payload=payload,
    )
    return report.model_copy(
        update={
            "manifest_sha256": manifest.manifest_sha256,
            "manifest_summary": manifest.model_dump(mode="json"),
        }
    )


def _compute_period_fee_and_offset_pool(terms: FeeTermSheet):
    return _compute_partner_fee_and_offset_pool(terms)
