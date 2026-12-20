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
    largest_remainder_allocate,
    q_cents,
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
    OffsetDuplicationRule,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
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


def _compute_period_fraction(
    period_start: date,
    period_end: date,
    convention: str,
) -> Decimal:
    """Compute inclusive period fraction matching PE quarterly conventions."""
    conv = convention.strip().upper()
    if conv == "QUARTERLY_1_4":
        return Decimal("0.25")
    if conv in ("ACT/365", "ACT/360", "ACT/ACT"):
        days = (period_end - period_start).days + 1
        is_leap = period_start.year % 4 == 0 and (
            period_start.year % 100 != 0 or period_start.year % 400 == 0
        )
        denom = D(366 if (conv == "ACT/ACT" and is_leap) else (360 if conv == "ACT/360" else 365))
        return D(days) / denom
    return day_count_fraction(period_start, period_end, conv)


def _effective_deal_basis(
    item: PortfolioCompanyFeeInput,
    period_start: date,
    period_end: date,
) -> Decimal:
    """Compute time-weighted active cost basis for a deal (handles mid-quarter dates)."""
    total_days = max((period_end - period_start).days + 1, 1)
    net_static = max(item.lpa_basis_amount - item.write_down_amount, ZERO)

    if item.effective_date is None or item.event_type is None:
        return net_static

    eff = item.effective_date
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
        weighted_wd = item.write_down_amount * (days_from_eff / total_d)
        return q_cents(max(item.lpa_basis_amount - weighted_wd, ZERO))
    return net_static


def _compute_partner_fee_and_offset_pool(
    terms: FeeTermSheet,
) -> tuple[
    dict[str, Decimal],
    dict[str, Decimal],
    dict[str, str],
    dict[str, CalculationProof],
    list[BlockingFlag],
    list[str],
]:
    """Deterministically compute expected fee, offset, and CalculationProof per partner."""
    global_flags: list[BlockingFlag] = []
    sec_tags: list[str] = []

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
    )

    fee_paying_partners = [
        p
        for p in terms.partners
        if not p.fee_exempt and not (terms.traps.exclude_gp_commitment_from_fee_base and p.is_gp)
    ]

    # Compute each partner's deal-by-deal invested basis (excluding excused deals + mid-quarter dates)
    total_fee_paying_comm = sum((p.commitment_usd for p in fee_paying_partners), ZERO)
    partner_invested_map: dict[str, Decimal] = {p.partner_id: ZERO for p in terms.partners}
    for item in terms.portfolio_fee_items:
        deal_basis = _effective_deal_basis(item, terms.period_start, terms.period_end)
        if deal_basis <= ZERO:
            continue
        deal_key = item.deal_id or item.item_id
        participating = [
            p
            for p in fee_paying_partners
            if deal_key not in p.excused_deal_ids and item.portfolio_company not in p.excused_deal_ids
        ]
        if terms.excuse_allocation_mode == ExcuseAllocationMode.REDUCE_DEAL_BASIS:
            denom = total_fee_paying_comm
        else:
            denom = sum((p.commitment_usd for p in participating), ZERO)
        if denom > ZERO:
            for p in participating:
                partner_invested_map[p.partner_id] += q_cents(
                    deal_basis * (p.commitment_usd / denom)
                )

    # Eligible offset pool (ILPA v2.0 sources + deferred interest + org expense cap excess)
    total_offset_pool = ZERO
    for item in terms.portfolio_fee_items:
        is_eligible = item.fee_type in terms.offset_sources or (
            item.deferred_interest_amount > ZERO
            and terms.traps.include_deferred_fee_interest_in_offset
        )
        if not is_eligible:
            continue
        base_fee_amt = item.gross_amount
        if terms.traps.include_deferred_fee_interest_in_offset:
            base_fee_amt += item.deferred_interest_amount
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
        partner_offset_share = largest_remainder_allocate(total_offset_pool, fee_paying_weights)
        true_up_alloc = (
            largest_remainder_allocate(terms.prior_period_true_up, fee_paying_weights)
            if terms.prior_period_true_up != ZERO
            else {p.partner_id: ZERO for p in terms.partners}
        )
        waiver_alloc = (
            largest_remainder_allocate(terms.fee_waiver_amount, fee_paying_weights)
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

    full_fraction = _compute_period_fraction(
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
        base_pre = p.fee_rate_override if p.fee_rate_override is not None else terms.annual_fee_rate_pre
        base_post = p.fee_rate_override if p.fee_rate_override is not None else terms.annual_fee_rate_post
        discount_mult = Decimal("1") - p.fee_discount_pct
        rate_pre = base_pre * discount_mult
        rate_post = base_post * discount_mult

        if is_split_quarter and terms.step_down_date is not None:
            f1 = _compute_period_fraction(terms.period_start, terms.step_down_date, terms.day_count.value)
            post_start = date.fromordinal(terms.step_down_date.toordinal() + 1)
            f2 = _compute_period_fraction(post_start, terms.period_end, terms.day_count.value)
            b1 = p.commitment_usd if terms.fee_basis_pre_step_down == FeeBasisType.COMMITTED_CAPITAL else partner_invested
            b2 = partner_invested if terms.fee_basis_post_step_down != FeeBasisType.COMMITTED_CAPITAL else p.commitment_usd
            gross = q_cents(b1 * rate_pre * f1 + b2 * rate_post * f2)
            basis_used = b2
            basis_type_str = f"SPLIT ({terms.fee_basis_pre_step_down.value} -> {terms.fee_basis_post_step_down.value})"
            rate_used = rate_post
            clause_refs[p.partner_id] = f"{terms.lpa_version} §Step-Down Proration ({terms.step_down_date})"
        elif is_post_step_down:
            basis_used = (
                p.commitment_usd
                if terms.fee_basis_post_step_down == FeeBasisType.COMMITTED_CAPITAL
                else partner_invested
            )
            basis_type_str = terms.fee_basis_post_step_down.value
            rate_used = rate_post
            gross = q_cents(basis_used * rate_used * full_fraction)
            clause_refs[p.partner_id] = f"{terms.lpa_version} §Post-Step-Down ({basis_type_str})"
        else:
            basis_used = (
                p.commitment_usd
                if terms.fee_basis_pre_step_down == FeeBasisType.COMMITTED_CAPITAL
                else partner_invested
            )
            basis_type_str = terms.fee_basis_pre_step_down.value
            rate_used = rate_pre
            gross = q_cents(basis_used * rate_used * full_fraction)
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
        true_up = true_up_alloc[p.partner_id]
        waiver = min(q_cents(gross - applied_offset), waiver_alloc[p.partner_id])
        net_expected = q_cents(max(gross - applied_offset - waiver + true_up, ZERO))

        expected_offsets[p.partner_id] = applied_offset
        expected_fees[p.partner_id] = net_expected

        steps = [
            f"Fee Base ({basis_type_str}): {csym}{basis_used:,.2f}",
            f"Gross Fee: {csym}{basis_used:,.2f} × {(rate_used * 100):.4f}% × {full_fraction:.6f} ({terms.day_count.value}) = {csym}{gross:,.2f}",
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

    return expected_fees, expected_offsets, clause_refs, proofs, global_flags, sec_tags


def _classify_sec_pattern(
    terms: FeeTermSheet,
    item: NoticeLineItem,
    variance: Decimal,
) -> str | None:
    """Internal analyst classification tag (never placed in client-facing GP emails)."""
    if variance == ZERO:
        return None
    desc = item.description.lower()
    if any(
        i.deferred_interest_amount > ZERO or i.affiliated_fund_count > 1
        for i in terms.portfolio_fee_items
    ) or "offset" in desc or "tzp" in desc:
        if item.category == ItemCategory.FEE_OFFSET or "offset" in desc or any(
            i.deferred_interest_amount > ZERO for i in terms.portfolio_fee_items
        ):
            return "SEC_TZP_2025_OFFSET_OR_INTEREST"
    if terms.basis_level == BasisLevel.SECURITY_LEVEL or "security" in desc or "insight" in desc:
        return "SEC_INSIGHT_2023_SECURITY_LEVEL_BASIS"
    if (
        terms.step_down_date is not None
        and terms.period_start > terms.step_down_date
    ) or any(i.write_down_amount > ZERO for i in terms.portfolio_fee_items):
        return "SEC_EIC_2022_STEP_DOWN_OR_WRITEDOWN"
    return None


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
    expected_fees, expected_offsets, clause_refs, proofs, global_flags, _ = (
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

    event_totals: dict[tuple[ItemCategory, str], Decimal] = {}
    for it in notice_items:
        if it.category in (
            ItemCategory.CAPITAL_CALL,
            ItemCategory.DISTRIBUTION,
            ItemCategory.RECALLABLE_DISTRIBUTION,
        ):
            k = (it.category, it.deal_id)
            event_totals[k] = event_totals.get(k, ZERO) + D(it.reported_amount)

    event_expected_map: dict[tuple[ItemCategory, str, str], Decimal] = {}
    event_proof_map: dict[tuple[ItemCategory, str, str], CalculationProof] = {}
    for (cat, deal_id), total_amt in event_totals.items():
        deal_weights: dict[str, Decimal] = {
            p.partner_id: (ZERO if (deal_id and deal_id in p.excused_deal_ids) else p.commitment_usd)
            for p in terms.partners
        }
        w_sum = sum(deal_weights.values(), ZERO)
        if w_sum > ZERO and total_amt >= ZERO:
            alloc = largest_remainder_allocate(total_amt, deal_weights)
            for pid, amt in alloc.items():
                p_obj = partner_map[pid]
                expected_val = amt
                extra_note = ""
                if cat == ItemCategory.CAPITAL_CALL and (
                    p_obj.itd_contributions > ZERO or p_obj.itd_recallable_distributions > ZERO
                ):
                    unfunded = compute_unfunded_commitment(
                        p_obj.commitment_usd,
                        p_obj.itd_contributions,
                        p_obj.itd_recallable_distributions,
                    )
                    if expected_val > unfunded:
                        extra_note = f" | Unfunded Cap Applied: {csym}{unfunded:,.2f} (ITD Recallable Restored: {csym}{p_obj.itd_recallable_distributions:,.2f})"
                        expected_val = unfunded
                event_expected_map[(cat, deal_id, pid)] = expected_val
                share_ratio = (deal_weights[pid] / w_sum) if w_sum > ZERO else ZERO
                steps = [
                    f"Event Pool ({cat.value}, Deal '{deal_id or 'GENERAL'}'): {csym}{total_amt:,.2f}",
                    f"Participating Weight ({pid}): {csym}{deal_weights[pid]:,.2f} / {csym}{w_sum:,.2f} ({(share_ratio * Decimal('100')):.4f}%)",
                    f"Hamilton Largest-Remainder Allocation: {csym}{expected_val:,.2f}{extra_note}",
                ]
                event_proof_map[(cat, deal_id, pid)] = CalculationProof(
                    fee_basis_type=cat.value,
                    fee_base_amount=deal_weights[pid],
                    annual_rate=share_ratio,
                    day_count_convention=terms.day_count.value,
                    day_fraction=Decimal("1"),
                    gross_fee=expected_val,
                    formula_steps=steps,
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
    rounding_candidate_sum = ZERO
    disclosure_requests: list[DisclosureRequestItem] = []
    report_warnings: list[str] = []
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

    for it, rpid in zip(notice_items, resolved_pids):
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

        if it.category == ItemCategory.MANAGEMENT_FEE:
            expected = expected_fees[canon_pid]
            calc_proof = proofs.get(canon_pid)
        elif it.category == ItemCategory.FEE_OFFSET:
            expected = expected_offsets[canon_pid]
            calc_proof = proofs.get(canon_pid)
        elif it.category in (
            ItemCategory.EQUALIZATION_PRINCIPAL,
            ItemCategory.EQUALIZATION_INTEREST,
        ):
            expected = eq_expected_map.get((it.category, canon_pid), ZERO)
            calc_proof = eq_proof_map.get((it.category, canon_pid)) or proofs.get(canon_pid)
        else:
            expected = event_expected_map.get((it.category, it.deal_id, canon_pid), ZERO)
            calc_proof = event_proof_map.get((it.category, it.deal_id, canon_pid)) or proofs.get(canon_pid)

        reported = q_cents(it.reported_amount)
        variance = q_cents(reported - expected)
        abs_var = abs(variance)

        if abs_var == ZERO:
            cov = (
                CoverageStatus.PARTIAL
                if BlockingFlag.POLICY_JUDGMENT_REQUIRED in flags
                else CoverageStatus.VERIFIED_FULL
            )
            bucket = VarianceBucket.EXACT_MATCH
            sec_tag = None
            expl = "Exact penny match against Fee-Term Sheet."
        elif abs_var <= terms.rounding_tolerance_per_lp:
            rounding_candidate_sum += abs_var
            cov = (
                CoverageStatus.PARTIAL
                if BlockingFlag.POLICY_JUDGMENT_REQUIRED in flags
                else CoverageStatus.VERIFIED_FULL
            )
            bucket = VarianceBucket.ROUNDING_CONVENTION_DELTA
            sec_tag = None
            expl = f"Within per-LP rounding tolerance ({csym}{terms.rounding_tolerance_per_lp})."
        else:
            cov = CoverageStatus.DISAGREEMENT
            bucket = VarianceBucket.MATERIAL_DISAGREEMENT
            sec_tag = _classify_sec_pattern(terms, it, variance)
            expl = (
                f"Material variance of {csym}{variance:,.2f} (reported {csym}{reported:,.2f} vs. "
                f"expected {csym}{expected:,.2f}) under {clause_refs.get(canon_pid, terms.lpa_version)}."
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
                sec_pattern_tag=sec_tag,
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
            exp_fee = expected_fees.get(p.partner_id, ZERO)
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

    # Diplomatic, relationship-safe LP-to-GP Audit Inquiry Memoranda (NEVER include internal SEC_* tags)
    letters: list[AuditInquiryLetter] = []
    for item in prelim_items:
        if item.variance_bucket == VarianceBucket.MATERIAL_DISAGREEMENT and item.variance is not None:
            letters.append(
                AuditInquiryLetter(
                    inquiry_id=f"INQ-{item.item_id}",
                    subject=f"Fee Schedule Tie-Out Question: {item.partner_id} ({terms.period_label})",
                    partner_id=item.partner_id,
                    sec_pattern_tag=item.sec_pattern_tag,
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

    total_reported = q_cents(sum((i.reported_amount for i in prelim_items), ZERO))
    total_expected = q_cents(
        sum((i.expected_amount for i in prelim_items if i.expected_amount is not None), ZERO)
    )
    total_mat_var = q_cents(
        sum(
            (
                i.variance
                for i in prelim_items
                if i.variance_bucket == VarianceBucket.MATERIAL_DISAGREEMENT
                and i.variance is not None
            ),
            ZERO,
        )
    )
    total_abs_mat_var = q_cents(
        sum(
            (
                i.abs_variance
                for i in prelim_items
                if i.variance_bucket == VarianceBucket.MATERIAL_DISAGREEMENT
                and i.abs_variance is not None
            ),
            ZERO,
        )
    )
    mat_var_by_cat: dict[str, Decimal] = {}
    for i in prelim_items:
        if i.variance_bucket == VarianceBucket.MATERIAL_DISAGREEMENT and i.variance is not None:
            ck = i.category.value
            mat_var_by_cat[ck] = q_cents(mat_var_by_cat.get(ck, ZERO) + i.variance)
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
    elif not_eval_cnt > 0 or partial_cnt > 0:
        ver_status = VerificationStatus.NOT_EVALUATED
    else:
        ver_status = VerificationStatus.VERIFIED

    if disagreement_cnt > 0 and total_abs_mat_var != abs(total_mat_var):
        cat_parts = ", ".join(
            f"{k} {csym}{v:+,.2f}" for k, v in sorted(mat_var_by_cat.items())
        )
        var_line = (
            f"Identified {disagreement_cnt} material disagreement(s) with gross exposure "
            f"{csym}{total_abs_mat_var:,.2f} (net {csym}{total_mat_var:,.2f}: {cat_parts})."
        )
    elif disagreement_cnt > 0:
        var_line = (
            f"Identified {disagreement_cnt} material disagreement(s) totaling {csym}{total_mat_var:,.2f} "
            f"(reported {csym}{total_reported:,.2f} vs. expected {csym}{total_expected:,.2f})."
        )
    else:
        var_line = (
            f"All {verified_cnt} evaluated line(s) tied cleanly ({csym}{total_reported:,.2f}; "
            f"rounding delta {csym}{total_round_delta:,.2f})."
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

    summary_payload = {
        "items_checked": len(prelim_items),
        "disagreements": disagreement_cnt,
        "total_reported": str(total_reported),
        "total_expected": str(total_expected),
        "total_material_variance": str(total_mat_var),
    }

    manifest = RunManifest.build(
        run_id=rid,
        rule_version=terms.lpa_version,
        perspective=terms.perspective.value,
        input_files=input_files,
        term_sheet_payload=terms.model_dump(mode="json"),
        output_summary_payload=summary_payload,
    )

    return FeeVerificationReport(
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
        manifest_sha256=manifest.manifest_sha256,
        manifest_summary=manifest.model_dump(mode="json"),
    )


def _compute_period_fee_and_offset_pool(terms: FeeTermSheet):
    return _compute_partner_fee_and_offset_pool(terms)
