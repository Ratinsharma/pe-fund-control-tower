"""Pure-Decimal exact Shapley value & interaction attribution (zero float).

Guarantees order-invariant split of compound breaks to exact $0.00 residual
while exposing cross-factor interaction on its own dedicated line.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from decimal import Decimal
from itertools import combinations

from pe_control_tower.core.money import ZERO, D, largest_remainder_allocate, q_cents


@dataclass(frozen=True)
class ShapleyAttribution:
    """Order-invariant Shapley decomposition + explicit interaction term."""

    factors: list[str]
    total_coalition_effect: Decimal
    shapley_shares: dict[str, Decimal]
    standalone_effects: dict[str, Decimal]
    interaction_effect: Decimal
    residual: Decimal


def _signed_largest_remainder(target: Decimal, raw_shares: dict[str, Decimal]) -> dict[str, Decimal]:
    """Round exact rational Shapley shares to cents summing to `target`."""
    t_q = q_cents(D(target))
    if not raw_shares:
        return {}
    if t_q == ZERO and all(q_cents(v) == ZERO for v in raw_shares.values()):
        return {k: ZERO for k in raw_shares}

    # If all non-zero shares have the same sign as target, use Hamilton largest remainder
    pos_all = all(v >= ZERO for v in raw_shares.values()) and t_q >= ZERO
    neg_all = all(v <= ZERO for v in raw_shares.values()) and t_q <= ZERO
    if pos_all and sum(raw_shares.values(), ZERO) > ZERO:
        return largest_remainder_allocate(t_q, raw_shares)
    if neg_all and sum(raw_shares.values(), ZERO) < ZERO:
        abs_map = {k: abs(v) for k, v in raw_shares.items()}
        alloc = largest_remainder_allocate(abs(t_q), abs_map)
        return {k: -v for k, v in alloc.items()}

    # Mixed-sign coalition (rare offsetting factors): round individually then adjust largest |raw|
    rounded = {k: q_cents(v) for k, v in raw_shares.items()}
    diff = q_cents(t_q - sum(rounded.values(), ZERO))
    if diff != ZERO:
        anchor = max(raw_shares.keys(), key=lambda k: (abs(raw_shares[k]), k))
        rounded[anchor] = q_cents(rounded[anchor] + diff)
    return rounded


def compute_shapley_attribution(
    factors: list[str],
    coalition_values: dict[frozenset[str], Decimal],
) -> ShapleyAttribution:
    """Compute exact Shapley shares and interaction term over subsets of `factors`."""
    unique_factors = list(dict.fromkeys(factors))
    n = len(unique_factors)
    if n == 0:
        return ShapleyAttribution(
            factors=[],
            total_coalition_effect=ZERO,
            shapley_shares={},
            standalone_effects={},
            interaction_effect=ZERO,
            residual=ZERO,
        )

    full_set = frozenset(unique_factors)
    v_empty = D(coalition_values.get(frozenset(), ZERO))
    v_full = q_cents(D(coalition_values[full_set]) - v_empty)

    n_fact = D(math.factorial(n))
    raw_phi: dict[str, Decimal] = {}

    for factor in unique_factors:
        others = [f for f in unique_factors if f != factor]
        phi_acc = ZERO
        for r in range(n):
            weight = D(math.factorial(r) * math.factorial(n - r - 1)) / n_fact
            for subset_tuple in combinations(others, r):
                t_set = frozenset(subset_tuple)
                t_with = t_set | {factor}
                v_t = D(coalition_values.get(t_set, ZERO)) - v_empty
                v_tw = D(coalition_values.get(t_with, ZERO)) - v_empty
                phi_acc += weight * (v_tw - v_t)
        raw_phi[factor] = phi_acc

    shapley_shares = _signed_largest_remainder(v_full, raw_phi)
    standalone = {
        f: q_cents(D(coalition_values.get(frozenset({f}), ZERO)) - v_empty)
        for f in unique_factors
    }
    standalone_sum = q_cents(sum(standalone.values(), ZERO))
    interaction_effect = q_cents(v_full - standalone_sum)
    residual = q_cents(v_full - sum(shapley_shares.values(), ZERO))

    return ShapleyAttribution(
        factors=unique_factors,
        total_coalition_effect=v_full,
        shapley_shares=shapley_shares,
        standalone_effects=standalone,
        interaction_effect=interaction_effect,
        residual=residual,
    )
