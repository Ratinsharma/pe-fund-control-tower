"""Unit and invariant tests for deterministic PE accounting core."""

from datetime import date
from decimal import Decimal

from pe_control_tower.core.capital import (
    allocate_capital_event,
    compute_subsequent_close_equalization,
    compute_unfunded_commitment,
)
from pe_control_tower.core.fees import compute_quarterly_management_fees
from pe_control_tower.core.money import ZERO, largest_remainder_allocate
from pe_control_tower.core.waterfall import compute_waterfall_and_hlbv
from pe_control_tower.data.synthetic_fund import build_synthetic_fund_snapshot
from pe_control_tower.models.events import CapitalEvent


def test_largest_remainder_penny_exact():
    weights = {"A": Decimal("1"), "B": Decimal("1"), "C": Decimal("1")}
    alloc = largest_remainder_allocate(Decimal("100.00"), weights)
    assert sum(alloc.values(), ZERO) == Decimal("100.00")
    assert sorted(alloc.values()) == [Decimal("33.33"), Decimal("33.33"), Decimal("33.34")]


def test_esg_excuse_and_equalization():
    snapshot, events = build_synthetic_fund_snapshot()
    exc_event = CapitalEvent(
        event_id="TEST-INV04",
        event_type="CALL",
        event_date=date(2026, 8, 1),
        due_date=date(2026, 8, 10),
        investment_id="INV-04",
        deal_amount=Decimal("10000000.00"),
        total_amount=Decimal("10000000.00"),
        description="Test excuse",
    )
    allocs = allocate_capital_event(snapshot, exc_event)
    assert sum((a.allocated_amount for a in allocs), ZERO) == Decimal("10000000.00")
    lp02 = next(a for a in allocs if a.partner_id == "LP-02")
    assert lp02.is_excused is True
    assert lp02.allocated_amount == ZERO

    late_lp = next(p for p in snapshot.partners if p.close_round == 2)
    eq = compute_subsequent_close_equalization(snapshot, late_lp)
    assert eq.catchup_principal == Decimal("3300000.00")
    assert sum(eq.recipient_allocations.values(), ZERO) == eq.equalization_interest


def test_mid_quarter_step_down_and_side_letters():
    snapshot, _ = build_synthetic_fund_snapshot()
    # Test Q2->Q3 mid-quarter step-down proration
    fees_split = compute_quarterly_management_fees(
        snapshot, period_start=date(2026, 6, 1), period_end=date(2026, 8, 31)
    )
    gp = next(f for f in fees_split if f.partner_id == "GP-01")
    lp01 = next(f for f in fees_split if f.partner_id == "LP-01")
    assert gp.net_fee_charged == ZERO
    assert lp01.side_letter_applied is True
    assert lp01.gross_fee > ZERO


def test_unfunded_with_recallable_bounds():
    u = compute_unfunded_commitment(
        Decimal("50000000.00"), Decimal("35000000.00"), Decimal("1200000.00")
    )
    assert u == Decimal("16200000.00")


def test_waterfall_conservation_and_clawback():
    snapshot, _ = build_synthetic_fund_snapshot()
    wf = compute_waterfall_and_hlbv(
        snapshot,
        Decimal("189240000.00"),
        Decimal("3960000.00"),
        Decimal("35280000.00"),
        Decimal("720000.00"),
        Decimal("265000000.00"),
    )
    assert sum((t.total_tier_amount for t in wf.tiers), ZERO) == wf.total_distributable_proceeds
    assert wf.hlbv_accrued_carry_itd > ZERO
