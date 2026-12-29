"""Unfunded-commitment helper for the fee verifier (cross-check guard only)."""

from __future__ import annotations

from decimal import Decimal

from pe_control_tower.core.money import ZERO, q_cents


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
