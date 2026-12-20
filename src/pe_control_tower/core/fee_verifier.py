"""Pure-Decimal GP & LP-only Fee, Offset, and Capital-Call Verification Engine.

Zero `float`, zero LLM math, fail-closed coverage & blocking states, and
cryptographic RunManifest provenance.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path

from pe_control_tower.core.manifest import RunManifest
from pe_control_tower.core.money import (
    ONE,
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
    FeeBasisType,
    FeeTermSheet,
    OffsetDuplicationRule,
    PartnerFeeOverride,
    StepDownTrigger,
    VerificationPerspective,
)
from pe_control_tower.schemas.verification import (
    AmendmentStatus,
    AuditInquiryLetter,
    BlockingFlag,
    CoverageStatus,
    FeeVerificationItem,
    FeeVerificationReport,
    ItemCategory,
    NoticeLineItem,
    RuleShapeRequest,
    VarianceBucket,
)


def build_rule_shape_snippet(clause_text: str, target_field: str = "gross_fee") -> RuleShapeRequest:
    """Strip any digits/currency from clause text before optional LLM rule-shape synthesis."""
    import re

    sanitized = re.sub(r"\$?[0-9][0-9,]*(\.[0-9]+)?%?", "<AMOUNT>", clause_text)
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
        # Inclusive of both start and end dates in PE fee notices
        days = (period_end - period_start).days + 1
        denom = D(366 if (conv == "ACT/ACT" and period_start.year % 4 == 0 and (period_start.year % 100 != 0 or period_start.year % 400 == 0)) else (360 if conv == "ACT/360" else 365))
        return D(days) / denom
    return day_count_fraction(period_start, period_end, conv)


def _compute_partner_fee_and_offset_pool(
    terms: FeeTermSheet,
) -> tuple[
    dict[str, Decimal],
    dict[str, Decimal],
    dict[str, str],
    list[BlockingFlag],
    list[str],
]:
    """Deterministically compute expected management fee and offset credit per partner."""
    global_flags: list[BlockingFlag] = []
    sec_tags: list[str] = []

    if terms.mfn_clauses_unmodeled or terms.unmodeled_clauses:
        global_flags.append(BlockingFlag.POLICY_JUDGMENT_REQUIRED)
    if any(p.permanent_impairment_flag for p in terms.portfolio_fee_items):
        global_flags.append(BlockingFlag.POLICY_JUDGMENT_REQUIRED)

    # Validate any custom rules first via boundary tests (fail closed)
    for rule in terms.custom_rules:
        verify_custom_rule_boundaries(rule)

    # Determine step-down regime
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

    # Compute active invested capital basis (respecting basis_level & write-downs)
    total_commitments = sum((p.commitment_usd for p in terms.partners), ZERO)
    fee_paying_commitments = sum(
        (
            p.commitment_usd
            for p in terms.partners
            if not p.fee_exempt and not (terms.traps.exclude_gp_commitment_from_fee_base and p.is_gp)
        ),
        ZERO,
    )

    if terms.basis_level == BasisLevel.SECURITY_LEVEL:
        # Sum security-level LPA basis minus write-downs (Insight 2023 + EIC 2022)
        active_invested_base = ZERO
        for item in terms.portfolio_fee_items:
            net_item_basis = max(item.lpa_basis_amount - item.write_down_amount, ZERO)
            active_invested_base += net_item_basis
        if active_invested_base == ZERO:
            active_invested_base = sum(
                (max(i.lpa_basis_amount - i.write_down_amount, ZERO) for i in terms.portfolio_fee_items),
                ZERO,
            )
    else:
        active_invested_base = sum(
            (max(i.lpa_basis_amount - i.write_down_amount, ZERO) for i in terms.portfolio_fee_items),
            ZERO,
        )

    # Compute eligible offset pool (TZP 2025: include deferred fee interest, no cross-fund duplication)
    total_offset_pool = ZERO
    for item in terms.portfolio_fee_items:
        if item.fee_type not in terms.offset_sources and not (
            item.deferred_interest_amount > ZERO
            and terms.traps.include_deferred_fee_interest_in_offset
        ):
            continue
        base_fee_amt = item.gross_amount
        if terms.traps.include_deferred_fee_interest_in_offset:
            base_fee_amt += item.deferred_interest_amount

        if (
            terms.offset_duplication_rule == OffsetDuplicationRule.NO_DUPLICATION_ACROSS_FUNDS
            and terms.traps.prevent_cross_fund_offset_duplication
        ):
            # Fund receives its exact ownership share, not duplicated 100% across each affiliated fund
            fund_share_amt = q_cents(base_fee_amt * item.fund_ownership_share)
        else:
            fund_share_amt = q_cents(base_fee_amt * item.fund_ownership_share)

        total_offset_pool += q_cents(fund_share_amt * terms.offset_percentage)

    fee_paying_weights: dict[str, Decimal] = {}
    for p in terms.partners:
        exempt = p.fee_exempt or (terms.traps.exclude_gp_commitment_from_fee_base and p.is_gp)
        fee_paying_weights[p.partner_id] = ZERO if exempt else p.commitment_usd

    if sum(fee_paying_weights.values(), ZERO) > ZERO:
        partner_offset_share = largest_remainder_allocate(total_offset_pool, fee_paying_weights)
    else:
        partner_offset_share = {p.partner_id: ZERO for p in terms.partners}

    expected_fees: dict[str, Decimal] = {}
    expected_offsets: dict[str, Decimal] = {}
    clause_refs: dict[str, str] = {}

    full_fraction = _compute_period_fraction(
        terms.period_start, terms.period_end, terms.day_count.value
    )

    for p in terms.partners:
        exempt = p.fee_exempt or (terms.traps.exclude_gp_commitment_from_fee_base and p.is_gp)
        if exempt:
            expected_fees[p.partner_id] = ZERO
            expected_offsets[p.partner_id] = ZERO
            clause_refs[p.partner_id] = f"{terms.lpa_version} §Fee-Exempt/GP-Exclusion"
            continue

        share = (
            p.commitment_usd / fee_paying_commitments
            if fee_paying_commitments > ZERO
            else (p.commitment_usd / total_commitments if total_commitments > ZERO else ZERO)
        )
        partner_invested = q_cents(active_invested_base * share)
        rate_pre = p.fee_rate_override if p.fee_rate_override is not None else terms.annual_fee_rate_pre
        rate_post = p.fee_rate_override if p.fee_rate_override is not None else terms.annual_fee_rate_post

        if is_split_quarter and terms.step_down_date is not None:
            f1 = _compute_period_fraction(terms.period_start, terms.step_down_date, terms.day_count.value)
            post_start = date.fromordinal(terms.step_down_date.toordinal() + 1)
            f2 = _compute_period_fraction(post_start, terms.period_end, terms.day_count.value)
            b1 = p.commitment_usd if terms.fee_basis_pre_step_down == FeeBasisType.COMMITTED_CAPITAL else partner_invested
            b2 = partner_invested if terms.fee_basis_post_step_down != FeeBasisType.COMMITTED_CAPITAL else p.commitment_usd
            gross = q_cents(b1 * rate_pre * f1 + b2 * rate_post * f2)
            clause_refs[p.partner_id] = f"{terms.lpa_version} §Step-Down Proration ({terms.step_down_date})"
        elif is_post_step_down:
            basis = (
                p.commitment_usd
                if terms.fee_basis_post_step_down == FeeBasisType.COMMITTED_CAPITAL
                else partner_invested
            )
            gross = q_cents(basis * rate_post * full_fraction)
            clause_refs[p.partner_id] = f"{terms.lpa_version} §Post-Step-Down ({terms.fee_basis_post_step_down.value})"
        else:
            basis = (
                p.commitment_usd
                if terms.fee_basis_pre_step_down == FeeBasisType.COMMITTED_CAPITAL
                else partner_invested
            )
            gross = q_cents(basis * rate_pre * full_fraction)
            clause_refs[p.partner_id] = f"{terms.lpa_version} §Investment-Period ({terms.fee_basis_pre_step_down.value})"

        # Apply any human-approved custom rule for gross_fee
        for rule in terms.custom_rules:
            if rule.target_field == "gross_fee" and rule.approved_by:
                gross = q_cents(
                    eval_rule_node(
                        rule.ast,
                        {
                            "committed_capital": p.commitment_usd,
                            "invested_capital": partner_invested,
                            "net_invested_capital": partner_invested,
                            "annual_rate": rate_post if is_post_step_down else rate_pre,
                            "day_fraction": full_fraction,
                            "offset_pct": terms.offset_percentage,
                            "fee_credit_pool": partner_offset_share[p.partner_id],
                            "write_down_amount": ZERO,
                        },
                    )
                )

        avail_offset = q_cents(partner_offset_share[p.partner_id] + p.prior_offset_carryforward)
        applied_offset = min(gross, avail_offset)
        expected_offsets[p.partner_id] = applied_offset
        expected_fees[p.partner_id] = q_cents(gross - applied_offset)

    return expected_fees, expected_offsets, clause_refs, global_flags, sec_tags


def _classify_sec_pattern(
    terms: FeeTermSheet,
    item: NoticeLineItem,
    variance: Decimal,
) -> str | None:
    """Tag breaks matching known SEC enforcement error patterns."""
    if variance == ZERO:
        return None
    desc = item.description.lower()
    if any(i.deferred_interest_amount > ZERO or i.affiliated_fund_count > 1 for i in terms.portfolio_fee_items) or "offset" in desc or "tzp" in desc:
        if item.category == ItemCategory.FEE_OFFSET or "offset" in desc or any(i.deferred_interest_amount > ZERO for i in terms.portfolio_fee_items):
            return "SEC_TZP_2025_OFFSET_OR_INTEREST"
    if terms.basis_level == BasisLevel.SECURITY_LEVEL or "security" in desc or "insight" in desc:
        return "SEC_INSIGHT_2023_SECURITY_LEVEL_BASIS"
    if (
        terms.step_down_date is not None
        and terms.period_start > terms.step_down_date
    ) or any(i.write_down_amount > ZERO for i in terms.portfolio_fee_items):
        return "SEC_EIC_2022_STEP_DOWN_OR_WRITEDOWN"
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
    expected_fees, expected_offsets, clause_refs, global_flags, _ = _compute_period_fee_and_offset_pool(terms)

    partner_map: dict[str, PartnerFeeOverride] = {p.partner_id: p for p in terms.partners}
    fee_paying_weights = {
        p.partner_id: (ZERO if (p.fee_exempt or (terms.traps.exclude_gp_commitment_from_fee_base and p.is_gp)) else p.commitment_usd)
        for p in terms.partners
    }

    # Detect duplicate (partner_id, category, deal_id) items -> AMBIGUOUS_MATCH
    seen_keys: dict[tuple[str, ItemCategory, str], int] = {}
    for it in notice_items:
        key = (it.partner_id, it.category, it.deal_id)
        seen_keys[key] = seen_keys.get(key, 0) + 1

    # Precompute capital call expected amounts per deal_id if CAPITAL_CALL items exist
    call_totals_by_deal: dict[str, Decimal] = {}
    for it in notice_items:
        if it.category == ItemCategory.CAPITAL_CALL:
            call_totals_by_deal[it.deal_id] = call_totals_by_deal.get(it.deal_id, ZERO) + D(it.reported_amount)

    call_expected_map: dict[tuple[str, str], Decimal] = {}
    for deal_id, total_call in call_totals_by_deal.items():
        deal_weights: dict[str, Decimal] = {}
        for p in terms.partners:
            if deal_id and deal_id in p.excused_deal_ids:
                deal_weights[p.partner_id] = ZERO
            else:
                deal_weights[p.partner_id] = p.commitment_usd
        if sum(deal_weights.values(), ZERO) > ZERO:
            alloc = largest_remainder_allocate(total_call, deal_weights)
            for pid, amt in alloc.items():
                call_expected_map[(deal_id, pid)] = amt

    # First pass: compute raw variances
    prelim_items: list[FeeVerificationItem] = []
    rounding_candidate_sum = ZERO

    for it in notice_items:
        key = (it.partner_id, it.category, it.deal_id)
        flags = list(global_flags)
        if seen_keys[key] > 1 or it.partner_id not in partner_map:
            flags.append(BlockingFlag.AMBIGUOUS_MATCH)

        # LP_ONLY perspective cannot verify undisclosed portfolio-company fee offsets
        if (
            terms.perspective == VerificationPerspective.LP_ONLY
            and it.category == ItemCategory.FEE_OFFSET
            and not terms.portfolio_fee_items
        ):
            prelim_items.append(
                FeeVerificationItem(
                    item_id=it.item_id,
                    partner_id=it.partner_id,
                    category=it.category,
                    reported_amount=q_cents(it.reported_amount),
                    expected_amount=None,
                    variance=None,
                    abs_variance=None,
                    coverage_status=CoverageStatus.NOT_EVALUATED,
                    variance_bucket=VarianceBucket.UNVERIFIED,
                    blocking_flags=flags + [BlockingFlag.MISSING_DISCLOSURE],
                    lpa_clause_ref=f"{terms.lpa_version} §Fee-Offset (LP-Only Undisclosed)",
                    explanation="Portfolio-company fee detail not disclosed in LP-only documents; cannot verify offset.",
                    source_ref=it.source_ref,
                )
            )
            continue

        if BlockingFlag.AMBIGUOUS_MATCH in flags:
            prelim_items.append(
                FeeVerificationItem(
                    item_id=it.item_id,
                    partner_id=it.partner_id,
                    category=it.category,
                    reported_amount=q_cents(it.reported_amount),
                    expected_amount=None,
                    variance=None,
                    abs_variance=None,
                    coverage_status=CoverageStatus.NOT_EVALUATED,
                    variance_bucket=VarianceBucket.UNVERIFIED,
                    blocking_flags=flags,
                    lpa_clause_ref=clause_refs.get(it.partner_id, terms.lpa_version),
                    explanation="Unknown partner ID or duplicate line item requires human disambiguation.",
                    source_ref=it.source_ref,
                )
            )
            continue

        if it.category == ItemCategory.MANAGEMENT_FEE:
            expected = expected_fees[it.partner_id]
        elif it.category == ItemCategory.FEE_OFFSET:
            expected = expected_offsets[it.partner_id]
        else:
            expected = call_expected_map.get((it.deal_id, it.partner_id), ZERO)

        reported = q_cents(it.reported_amount)
        variance = q_cents(reported - expected)
        abs_var = abs(variance)

        if abs_var == ZERO:
            cov = CoverageStatus.PARTIAL if BlockingFlag.POLICY_JUDGMENT_REQUIRED in flags else CoverageStatus.VERIFIED_FULL
            bucket = VarianceBucket.EXACT_MATCH
            sec_tag = None
            expl = "Exact penny match against Fee-Term Sheet."
        elif abs_var <= terms.rounding_tolerance_per_lp:
            rounding_candidate_sum += abs_var
            cov = CoverageStatus.PARTIAL if BlockingFlag.POLICY_JUDGMENT_REQUIRED in flags else CoverageStatus.VERIFIED_FULL
            bucket = VarianceBucket.ROUNDING_CONVENTION_DELTA
            sec_tag = None
            expl = f"Within per-LP rounding tolerance (${terms.rounding_tolerance_per_lp})."
        else:
            cov = CoverageStatus.DISAGREEMENT
            bucket = VarianceBucket.MATERIAL_DISAGREEMENT
            sec_tag = _classify_sec_pattern(terms, it, variance)
            expl = (
                f"Material variance of ${variance:,.2f} (reported ${reported:,.2f} vs. "
                f"expected ${expected:,.2f}) under {clause_refs.get(it.partner_id, terms.lpa_version)}."
            )

        prelim_items.append(
            FeeVerificationItem(
                item_id=it.item_id,
                partner_id=it.partner_id,
                category=it.category,
                reported_amount=reported,
                expected_amount=expected,
                variance=variance,
                abs_variance=abs_var,
                coverage_status=cov,
                variance_bucket=bucket,
                blocking_flags=flags,
                lpa_clause_ref=clause_refs.get(it.partner_id, terms.lpa_version),
                explanation=expl,
                source_ref=it.source_ref,
                sec_pattern_tag=sec_tag,
            )
        )

    # Fund-level rounding cap: if cumulative small deltas exceed rounding_tolerance_fund, upgrade to MATERIAL_DISAGREEMENT
    if rounding_candidate_sum > terms.rounding_tolerance_fund:
        for idx, item in enumerate(prelim_items):
            if item.variance_bucket == VarianceBucket.ROUNDING_CONVENTION_DELTA:
                prelim_items[idx] = item.model_copy(
                    update={
                        "coverage_status": CoverageStatus.DISAGREEMENT,
                        "variance_bucket": VarianceBucket.MATERIAL_DISAGREEMENT,
                        "explanation": (
                            f"Aggregate rounding delta (${rounding_candidate_sum:,.2f}) exceeded fund "
                            f"cap (${terms.rounding_tolerance_fund:,.2f}); promoted to MATERIAL_DISAGREEMENT."
                        ),
                    }
                )

    # Build LP-to-GP Audit Inquiry Letters for material breaks
    letters: list[AuditInquiryLetter] = []
    for item in prelim_items:
        if item.variance_bucket == VarianceBucket.MATERIAL_DISAGREEMENT and item.variance is not None:
            letters.append(
                AuditInquiryLetter(
                    inquiry_id=f"INQ-{item.item_id}",
                    subject=f"Fee Verification Inquiry: {item.partner_id} ({item.category.value})",
                    partner_id=item.partner_id,
                    sec_pattern_tag=item.sec_pattern_tag,
                    dollar_impact=item.variance,
                    lpa_clause_ref=item.lpa_clause_ref,
                    body_markdown=(
                        f"Dear Fund Administrator / General Partner,\n\n"
                        f"During our independent recalculation of {terms.fund_name} ({terms.period_label}) "
                        f"under {item.lpa_clause_ref}, we identified a variance on item **{item.item_id}** "
                        f"for partner **{item.partner_id}**:\n"
                        f"- Reported: ${item.reported_amount:,.2f}\n"
                        f"- Expected: ${item.expected_amount:,.2f}\n"
                        f"- Variance: ${item.variance:,.2f}\n"
                        f"- Pattern: {item.sec_pattern_tag or 'LPA_TERM_MISMATCH'}\n\n"
                        f"Please provide the supporting calculation schedule or confirm an adjustment.\n"
                    ),
                )
            )

    if terms.perspective == VerificationPerspective.GP_PRE_RELEASE:
        amendment_status = AmendmentStatus.NOT_APPLICABLE
    elif terms.side_letters_provided_count >= terms.amendment_count_known and not terms.mfn_clauses_unmodeled:
        amendment_status = AmendmentStatus.COMPLETE_VERIFIED
    else:
        amendment_status = AmendmentStatus.PROVISIONAL_UNCONFIRMED_AMENDMENTS

    total_reported = q_cents(sum((i.reported_amount for i in prelim_items), ZERO))
    total_expected = q_cents(sum((i.expected_amount for i in prelim_items if i.expected_amount is not None), ZERO))
    total_mat_var = q_cents(
        sum(
            (i.variance for i in prelim_items if i.variance_bucket == VarianceBucket.MATERIAL_DISAGREEMENT and i.variance is not None),
            ZERO,
        )
    )
    total_round_delta = q_cents(
        sum(
            (i.variance for i in prelim_items if i.variance_bucket == VarianceBucket.ROUNDING_CONVENTION_DELTA and i.variance is not None),
            ZERO,
        )
    )

    summary_payload = {
        "items_checked": len(prelim_items),
        "disagreements": sum(1 for i in prelim_items if i.coverage_status == CoverageStatus.DISAGREEMENT),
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
        perspective=terms.perspective.value,
        amendment_status=amendment_status,
        items_checked=len(prelim_items),
        verified_full_count=sum(1 for i in prelim_items if i.coverage_status == CoverageStatus.VERIFIED_FULL),
        rounding_delta_count=sum(1 for i in prelim_items if i.variance_bucket == VarianceBucket.ROUNDING_CONVENTION_DELTA),
        disagreement_count=sum(1 for i in prelim_items if i.coverage_status == CoverageStatus.DISAGREEMENT),
        partial_count=sum(1 for i in prelim_items if i.coverage_status == CoverageStatus.PARTIAL),
        not_evaluated_count=sum(1 for i in prelim_items if i.coverage_status == CoverageStatus.NOT_EVALUATED),
        blocking_flag_count=sum(1 for i in prelim_items if i.blocking_flags),
        total_reported=total_reported,
        total_expected=total_expected,
        total_material_variance=total_mat_var,
        total_rounding_delta=total_round_delta,
        items=prelim_items,
        audit_inquiry_letters=letters,
        manifest_sha256=manifest.manifest_sha256,
        manifest_summary=manifest.model_dump(mode="json"),
    )


def _compute_period_fee_and_offset_pool(terms: FeeTermSheet):
    return _compute_partner_fee_and_offset_pool(terms)
