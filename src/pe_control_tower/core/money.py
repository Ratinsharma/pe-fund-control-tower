"""Deterministic exact-money arithmetic, largest-remainder allocation, and XIRR."""

from __future__ import annotations

from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Iterable

CENT = Decimal("0.01")
RATE_PREC = Decimal("0.000001")
ZERO = Decimal("0.00")


def D(val: int | float | str | Decimal) -> Decimal:
    """Convert any numeric or string input into a Decimal cleanly."""
    if isinstance(val, Decimal):
        return val
    return Decimal(str(val))


def q_cents(val: Decimal) -> Decimal:
    """Round a Decimal to 2 decimal places using standard accounting ROUND_HALF_UP."""
    return val.quantize(CENT, rounding=ROUND_HALF_UP)


def q_rate(val: Decimal) -> Decimal:
    """Round a rate/weight to 6 decimal places."""
    return val.quantize(RATE_PREC, rounding=ROUND_HALF_UP)


def largest_remainder_allocate(
    total_amount: Decimal,
    weights: dict[str, Decimal],
) -> dict[str, Decimal]:
    """Allocate `total_amount` across keys by `weights` using Hamilton's largest-remainder method.

    Guarantees:
    - sum(result.values()) == q_cents(total_amount) to the exact penny ($0.00).
    - Deterministic tie-breaking by sorted key order.
    """
    target = q_cents(total_amount)
    if not weights:
        return {}
    weight_sum = sum(weights.values(), ZERO)
    if weight_sum <= ZERO:
        return {k: ZERO for k in weights}

    sign = Decimal("-1") if target < ZERO else Decimal("1")
    abs_target_cents = int((abs(target) * 100).to_integral_value(rounding=ROUND_HALF_UP))

    floors: dict[str, int] = {}
    remainders: list[tuple[Decimal, str]] = []
    for key in sorted(weights.keys()):
        w = weights[key]
        if w <= ZERO:
            floors[key] = 0
            remainders.append((ZERO, key))
            continue
        exact_cents = (Decimal(abs_target_cents) * w) / weight_sum
        floor_c = int(exact_cents)
        floors[key] = floor_c
        remainders.append((exact_cents - Decimal(floor_c), key))

    allocated_cents = sum(floors.values())
    leftover = abs_target_cents - allocated_cents
    remainders.sort(key=lambda item: (-item[0], item[1]))
    for i in range(leftover):
        _, key = remainders[i]
        floors[key] += 1

    return {k: sign * (Decimal(floors[k]) / Decimal(100)) for k in weights.keys()}


def compute_xirr(cashflows: Iterable[tuple[date, Decimal]]) -> Decimal:
    """Compute annualized XIRR (ACT/365) deterministically via Newton-Raphson + bisection."""
    flows = [(dt, float(amt)) for dt, amt in cashflows if amt != ZERO]
    if len(flows) < 2:
        return ZERO
    has_pos = any(a > 0 for _, a in flows)
    has_neg = any(a < 0 for _, a in flows)
    if not (has_pos and has_neg):
        return ZERO

    flows.sort(key=lambda x: x[0])
    d0 = flows[0][0]
    years = [((dt - d0).days / 365.0, amt) for dt, amt in flows]

    def npv(rate: float) -> float:
        if rate <= -0.9999:
            return float("inf")
        return sum(amt / ((1.0 + rate) ** t) for t, amt in years)

    def d_npv(rate: float) -> float:
        if rate <= -0.9999:
            return float("inf")
        return sum(-t * amt / ((1.0 + rate) ** (t + 1.0)) for t, amt in years if t != 0)

    r = 0.15
    for _ in range(80):
        f_val = npv(r)
        df_val = d_npv(r)
        if abs(f_val) < 1e-7:
            return Decimal(str(round(r, 6)))
        if abs(df_val) < 1e-10:
            break
        nxt = r - f_val / df_val
        if nxt <= -0.99 or nxt > 10.0:
            break
        if abs(nxt - r) < 1e-8:
            return Decimal(str(round(nxt, 6)))
        r = nxt

    lo, hi = -0.95, 5.0
    f_lo, f_hi = npv(lo), npv(hi)
    if f_lo * f_hi > 0:
        return ZERO
    for _ in range(120):
        mid = (lo + hi) / 2.0
        f_mid = npv(mid)
        if abs(f_mid) < 1e-7 or (hi - lo) < 1e-8:
            return Decimal(str(round(mid, 6)))
        if f_lo * f_mid <= 0:
            hi = mid
            f_hi = f_mid
        else:
            lo = mid
            f_lo = f_mid
    return Decimal(str(round((lo + hi) / 2.0, 6)))
