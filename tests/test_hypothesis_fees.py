"""Hypothesis property-based tests for penny-exact Decimal allocations & non-negative net fees."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from hypothesis import given, settings
from hypothesis import strategies as st

from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.money import ZERO, largest_remainder_allocate, q_cents
from pe_control_tower.schemas.fee_terms import (
    FeeTermSheet,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
)
from pe_control_tower.schemas.verification import ItemCategory, NoticeLineItem


@given(
    total_cents=st.integers(min_value=1, max_value=100_000_000_00),
    weights_list=st.lists(st.integers(min_value=1, max_value=10_000), min_size=1, max_size=15),
)
@settings(max_examples=50)
def test_largest_remainder_always_ties_to_exact_cent(total_cents: int, weights_list: list[int]):
    total = Decimal(total_cents) / Decimal("100")
    weights = {f"P-{i}": Decimal(w) for i, w in enumerate(weights_list)}
    alloc = largest_remainder_allocate(total, weights)
    assert sum(alloc.values(), ZERO) == q_cents(total)
    assert all(v >= ZERO for v in alloc.values())


@given(
    commitment_m=st.integers(min_value=10, max_value=200),
    offset_k=st.integers(min_value=0, max_value=5000),
)
@settings(max_examples=30)
def test_net_fee_never_negative_under_large_offsets(commitment_m: int, offset_k: int):
    terms = FeeTermSheet(
        fund_id="HYP-FUND",
        fund_name="Hypothesis Test Fund",
        period_label="Q1 2026",
        period_start=date(2026, 1, 1),
        period_end=date(2026, 3, 31),
        day_count="QUARTERLY_1_4",
        partners=[
            PartnerFeeOverride(
                partner_id="LP-01",
                commitment_usd=Decimal(commitment_m) * Decimal("1000000.00"),
            )
        ],
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="TXN-1",
                portfolio_company="PortCo",
                fee_type="TRANSACTION",
                gross_amount=Decimal(offset_k) * Decimal("1000.00"),
            )
        ],
    )
    items = [
        NoticeLineItem(
            item_id="L1",
            partner_id="LP-01",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=ZERO,
        )
    ]
    rep = verify_fee_notice(terms, items)
    assert rep.items[0].expected_amount is not None
    assert rep.items[0].expected_amount >= ZERO
