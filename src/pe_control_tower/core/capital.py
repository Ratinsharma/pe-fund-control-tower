"""Deterministic capital call, distribution, excuse-right, recallable, and equalization engine."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from pe_control_tower.core.money import ZERO, largest_remainder_allocate, q_cents, q_rate
from pe_control_tower.models.events import CapitalEvent
from pe_control_tower.models.fund import FundSnapshot, Partner
from pe_control_tower.models.outputs import EqualizationSchedule, PartnerAllocation


def allocate_capital_event(
    snapshot: FundSnapshot,
    event: CapitalEvent,
    excused_partner_ids: list[str] | None = None,
) -> list[PartnerAllocation]:
    """Allocate a capital call or distribution across participating partners to exact $0.00."""
    excused_set = set(excused_partner_ids or [])
    if event.investment_id:
        for inv in snapshot.investments:
            if inv.investment_id == event.investment_id:
                excused_set.update(inv.excused_partner_ids)
        for sl in snapshot.side_letters:
            if event.investment_id in sl.excused_investments:
                excused_set.add(sl.partner_id)

    total_comm = sum((p.commitment for p in snapshot.partners), ZERO)
    participating_weights = {
        p.partner_id: (ZERO if p.partner_id in excused_set else p.commitment)
        for p in snapshot.partners
    }
    part_sum = sum(participating_weights.values(), ZERO)

    if event.event_type == "CALL" and (event.deal_amount > ZERO or event.fee_and_expense_amount > ZERO):
        deal_allocs = largest_remainder_allocate(event.deal_amount, participating_weights)
        # Fee/expense portion is allocated across all partners by commitment
        all_weights = {p.partner_id: p.commitment for p in snapshot.partners}
        fee_allocs = largest_remainder_allocate(event.fee_and_expense_amount, all_weights)
        total_allocs = {
            p.partner_id: q_cents(deal_allocs[p.partner_id] + fee_allocs[p.partner_id])
            for p in snapshot.partners
        }
    else:
        total_allocs = largest_remainder_allocate(event.total_amount, participating_weights)
        deal_allocs = total_allocs
        fee_allocs = {p.partner_id: ZERO for p in snapshot.partners}

    results: list[PartnerAllocation] = []
    for p in snapshot.partners:
        comm_w = q_rate(p.commitment / total_comm) if total_comm > ZERO else ZERO
        part_w = (
            q_rate(participating_weights[p.partner_id] / part_sum)
            if part_sum > ZERO and participating_weights[p.partner_id] > ZERO
            else ZERO
        )
        results.append(
            PartnerAllocation(
                event_id=event.event_id,
                partner_id=p.partner_id,
                partner_name=p.name,
                commitment_weight=comm_w,
                participating_weight=part_w,
                is_excused=p.partner_id in excused_set,
                allocated_amount=total_allocs[p.partner_id],
                deal_component=deal_allocs[p.partner_id],
                fee_expense_component=fee_allocs[p.partner_id],
            )
        )
    return results


def compute_subsequent_close_equalization(
    snapshot: FundSnapshot,
    late_partner: Partner,
    prior_called_pct_of_commitment: Decimal = Decimal("0.22"),
    first_close_date: date = date(2023, 1, 15),
) -> EqualizationSchedule:
    """Compute Close-2 catch-up principal and 8% ACT/365 equalization interest."""
    catchup_principal = q_cents(late_partner.commitment * prior_called_pct_of_commitment)
    days_elapsed = max((late_partner.close_date - first_close_date).days, 0)
    rate = snapshot.lpa.equalization_interest_rate
    eq_interest = q_cents(
        catchup_principal * rate * Decimal(days_elapsed) / Decimal(365)
    )

    close1_weights = {
        p.partner_id: p.commitment
        for p in snapshot.partners
        if p.close_round < late_partner.close_round
    }
    recipient_allocs = largest_remainder_allocate(eq_interest, close1_weights)

    return EqualizationSchedule(
        close_round=late_partner.close_round,
        equalization_date=late_partner.close_date,
        late_partner_id=late_partner.partner_id,
        late_partner_name=late_partner.name,
        catchup_principal=catchup_principal,
        equalization_interest=eq_interest,
        days_elapsed=days_elapsed,
        annual_rate=rate,
        recipient_allocations=recipient_allocs,
    )


def compute_unfunded_commitment(
    commitment: Decimal,
    itd_contributions: Decimal,
    itd_recallable_distributions: Decimal,
) -> Decimal:
    """Unfunded = Commitment - Net Contributions + Recallable Distributions, bounded [0, Commitment]."""
    raw = q_cents(commitment - itd_contributions + itd_recallable_distributions)
    if raw < ZERO:
        return ZERO
    if raw > commitment:
        return commitment
    return raw
