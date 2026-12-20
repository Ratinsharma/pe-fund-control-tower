"""Deterministic management fee, step-down proration, side-letter, and offset engine."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from pe_control_tower.core.money import ZERO, largest_remainder_allocate, q_cents, q_rate
from pe_control_tower.models.fund import FundSnapshot, SideLetter
from pe_control_tower.models.outputs import FeeScheduleLine


def compute_quarterly_management_fees(
    snapshot: FundSnapshot,
    period_start: date | None = None,
    period_end: date | None = None,
) -> list[FeeScheduleLine]:
    """Compute quarterly management fees with step-down, side-letter discounts, and 100% monitoring fee offsets."""
    q_start = period_start or snapshot.quarter_start_date
    q_end = period_end or snapshot.as_of_date
    inv_end = snapshot.lpa.investment_period_end

    # Total days in quarter (inclusive)
    total_q_days = (q_end - q_start).days + 1
    day_count_fraction = q_rate(Decimal(total_q_days) / Decimal(365))

    # Active invested cost basis across non-exited investments
    active_invested_cost = sum((inv.usd_cost_basis for inv in snapshot.investments), ZERO)
    fee_paying_commitments = sum(
        (p.commitment for p in snapshot.partners if not p.is_fee_exempt), ZERO
    )
    side_letter_map: dict[str, SideLetter] = {
        sl.partner_id: sl for sl in snapshot.side_letters
    }

    # Determine whether the quarter is entirely investment period, entirely post-step-down, or split
    is_post_step_down = q_start > inv_end
    is_full_inv_period = q_end <= inv_end

    gross_fees: dict[str, Decimal] = {}
    fee_base_types: dict[str, str] = {}
    fee_bases: dict[str, Decimal] = {}
    effective_rates: dict[str, Decimal] = {}
    sl_applied_map: dict[str, bool] = {}

    for p in snapshot.partners:
        if p.is_fee_exempt:
            gross_fees[p.partner_id] = ZERO
            fee_base_types[p.partner_id] = "EXEMPT"
            fee_bases[p.partner_id] = ZERO
            effective_rates[p.partner_id] = ZERO
            sl_applied_map[p.partner_id] = False
            continue

        sl = side_letter_map.get(p.partner_id)
        inv_rate = (
            sl.investment_period_fee_rate
            if sl and sl.investment_period_fee_rate is not None
            else snapshot.lpa.mgmt_fee_rate_investment
        )
        post_rate = (
            sl.post_step_down_fee_rate
            if sl and sl.post_step_down_fee_rate is not None
            else snapshot.lpa.mgmt_fee_rate_post_step_down
        )
        sl_applied = bool(
            sl and (sl.investment_period_fee_rate is not None or sl.post_step_down_fee_rate is not None)
        )
        sl_applied_map[p.partner_id] = sl_applied

        # Deal-by-deal active invested basis excluding deals from which this partner is excused
        excused_ids = set(sl.excused_investments) if sl else set()
        partner_invested_base = ZERO
        for inv in snapshot.investments:
            if inv.investment_id in excused_ids or p.partner_id in inv.excused_partner_ids:
                continue
            part_comm = sum(
                (
                    op.commitment
                    for op in snapshot.partners
                    if not op.is_fee_exempt
                    and op.partner_id not in inv.excused_partner_ids
                    and inv.investment_id
                    not in (side_letter_map[op.partner_id].excused_investments if op.partner_id in side_letter_map else [])
                ),
                ZERO,
            )
            if part_comm > ZERO:
                partner_invested_base += q_cents(inv.usd_cost_basis * (p.commitment / part_comm))

        if is_post_step_down:
            fee_base_types[p.partner_id] = "ACTIVE_INVESTED_COST"
            fee_bases[p.partner_id] = partner_invested_base
            effective_rates[p.partner_id] = post_rate
            gross_fees[p.partner_id] = q_cents(partner_invested_base * post_rate * day_count_fraction)
        elif is_full_inv_period:
            fee_base_types[p.partner_id] = "COMMITMENT"
            fee_bases[p.partner_id] = p.commitment
            effective_rates[p.partner_id] = inv_rate
            gross_fees[p.partner_id] = q_cents(p.commitment * inv_rate * day_count_fraction)
        else:
            # Mid-quarter step-down proration (ACT/365)
            inv_days = max((inv_end - q_start).days + 1, 0)
            post_days = max(total_q_days - inv_days, 0)
            fee_1 = p.commitment * inv_rate * (Decimal(inv_days) / Decimal(365))
            fee_2 = partner_invested_base * post_rate * (Decimal(post_days) / Decimal(365))
            fee_base_types[p.partner_id] = "ACTIVE_INVESTED_COST"
            fee_bases[p.partner_id] = partner_invested_base
            effective_rates[p.partner_id] = post_rate
            gross_fees[p.partner_id] = q_cents(fee_1 + fee_2)

    # 100% Monitoring fee offset allocated pro-rata across fee-paying partners
    total_offset_pool = q_cents(
        snapshot.monitoring_fees_qtd * snapshot.lpa.monitoring_fee_offset_pct
        + snapshot.prior_fee_offset_carryforward
    )
    fee_paying_weights = {
        p.partner_id: (ZERO if p.is_fee_exempt else p.commitment)
        for p in snapshot.partners
    }
    offset_allocs = largest_remainder_allocate(total_offset_pool, fee_paying_weights)

    lines: list[FeeScheduleLine] = []
    for p in snapshot.partners:
        gf = gross_fees[p.partner_id]
        raw_off = q_cents(offset_allocs[p.partner_id] + p.prior_offset_carryforward)
        applied_off = min(gf, raw_off)
        carryforward_end = q_cents(max(raw_off - applied_off, ZERO))
        net_fee = q_cents(gf - applied_off)

        lines.append(
            FeeScheduleLine(
                partner_id=p.partner_id,
                partner_name=p.name,
                fee_base_type=fee_base_types[p.partner_id],  # type: ignore[arg-type]
                fee_base_amount=fee_bases[p.partner_id],
                annual_rate=effective_rates[p.partner_id],
                day_count_fraction=day_count_fraction,
                gross_fee=gf,
                monitoring_fee_offset=applied_off,
                net_fee_charged=net_fee,
                offset_carryforward_end=carryforward_end,
                side_letter_applied=sl_applied_map[p.partner_id],
            )
        )
    return lines
