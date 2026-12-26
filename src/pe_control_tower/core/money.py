"""Pure-Decimal monetary, day-count, allocation, and XIRR primitives.

Zero `float` is permitted anywhere in `pe_control_tower.core`.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal, ROUND_HALF_UP, localcontext
from fractions import Fraction
from typing import Iterable, Mapping, Sequence

CENT = Decimal("0.01")
RATE_Q = Decimal("0.00000001")
ZERO = Decimal("0.00")
ONE = Decimal("1")


def D(value: Decimal | int | str) -> Decimal:
    """Strict Decimal constructor that rejects float inputs."""
    if isinstance(value, float):
        raise TypeError(
            f"Float value {value!r} is forbidden in deterministic accounting core; pass str, int, or Decimal."
        )
    if isinstance(value, Decimal):
        return value
    return Decimal(str(value))


def q_cents(value: Decimal) -> Decimal:
    """Round a Decimal to 2 decimal places using ROUND_HALF_UP."""
    return D(value).quantize(CENT, rounding=ROUND_HALF_UP)


def q_rate(value: Decimal) -> Decimal:
    """Round a rate/ratio to 8 decimal places using ROUND_HALF_UP."""
    return D(value).quantize(RATE_Q, rounding=ROUND_HALF_UP)


def sum_decimals(values: Iterable[Decimal]) -> Decimal:
    """Sum an iterable of Decimals starting from Decimal('0.00')."""
    total = ZERO
    for v in values:
        total += D(v)
    return total


def decimal_pow(base: Decimal, exponent: Decimal) -> Decimal:
    """Compute base ** exponent using pure Decimal arithmetic (no float pow)."""
    b = D(base)
    e = D(exponent)
    if e == ZERO:
        return ONE
    if b == ZERO:
        if e < ZERO:
            raise ZeroDivisionError("0.0 cannot be raised to a negative power")
        return ZERO
    if b < ZERO:
        raise ValueError("Fractional/Decimal exponentiation requires a non-negative base")
    with localcontext() as ctx:
        ctx.prec = 34
        return (e * b.ln()).exp()


def _is_leap_year(year: int) -> bool:
    return year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)


def _inclusive_days(start_date: date, end_date: date) -> int:
    return (end_date - start_date).days + 1


def _next_day(d: date) -> date:
    return date.fromordinal(d.toordinal() + 1)


def _quarter_bounds(d: date) -> tuple[date, date]:
    start_month = ((d.month - 1) // 3) * 3 + 1
    start = date(d.year, start_month, 1)
    if start_month == 10:
        end = date(d.year, 12, 31)
    else:
        end = date.fromordinal(date(d.year, start_month + 3, 1).toordinal() - 1)
    return start, end


def _quarterly_year_fraction_exact(start_date: date, end_date: date) -> Fraction:
    """Exact rational sum of (days covered / days in that calendar quarter) / 4."""
    total = Fraction(0)
    cursor = start_date
    while cursor <= end_date:
        _q_start, q_end = _quarter_bounds(cursor)
        seg_end = end_date if end_date < q_end else q_end
        covered = _inclusive_days(cursor, seg_end)
        q_len = _inclusive_days(_q_start, q_end)
        total += Fraction(covered, q_len * 4)
        cursor = _next_day(seg_end)
    return total


def _quarterly_year_fraction(start_date: date, end_date: date) -> Decimal:
    """Sum of (days covered / days in that calendar quarter) / 4."""
    frac = _quarterly_year_fraction_exact(start_date, end_date)
    return D(frac.numerator) / D(frac.denominator)


def _act_act_year_fraction_exact(start_date: date, end_date: date) -> Fraction:
    """Exact rational year fraction where each calendar year contributes its own length."""
    total = Fraction(0)
    cursor = start_date
    while cursor <= end_date:
        year_end = date(cursor.year, 12, 31)
        seg_end = end_date if end_date < year_end else year_end
        year_len = 366 if _is_leap_year(cursor.year) else 365
        total += Fraction(_inclusive_days(cursor, seg_end), year_len)
        cursor = _next_day(seg_end)
    return total


def _act_act_year_fraction(start_date: date, end_date: date) -> Decimal:
    """Each calendar year contributes its own length."""
    frac = _act_act_year_fraction_exact(start_date, end_date)
    return D(frac.numerator) / D(frac.denominator)


def _thirty_360_day_number(d: date) -> int:
    """30/360 day number. Day 31 counts as day 30. The first of a month is day 1."""
    day = 30 if d.day == 31 else d.day
    return d.year * 360 + d.month * 30 + day


def _thirty_360_inclusive_days(start_date: date, end_date: date) -> int:
    """Inclusive 30/360 days as the difference of two day numbers.

    The count uses the start and the day after the end, so a period split on any
    day adds back to the whole. A whole month is 30 days, including February.
    A whole quarter is 90 days.
    """
    return _thirty_360_day_number(_next_day(end_date)) - _thirty_360_day_number(start_date)


def day_count_fraction_exact(start_date: date, end_date: date, convention: str = "ACT/365") -> Fraction:
    """Exact rational inclusive year fraction for [start_date, end_date]."""
    if end_date < start_date:
        raise ValueError(f"end_date ({end_date}) cannot precede start_date ({start_date})")
    conv = convention.strip().upper()
    if conv == "ACT/365":
        return Fraction(_inclusive_days(start_date, end_date), 365)
    if conv == "ACT/360":
        return Fraction(_inclusive_days(start_date, end_date), 360)
    if conv == "ACT/ACT":
        return _act_act_year_fraction_exact(start_date, end_date)
    if conv == "30/360":
        return Fraction(_thirty_360_inclusive_days(start_date, end_date), 360)
    if conv == "QUARTERLY_1_4":
        return _quarterly_year_fraction_exact(start_date, end_date)
    raise ValueError(f"Unsupported day-count convention: {convention}")


def q_cents_exact(amount: Decimal, rate: Decimal, fraction: Fraction) -> Decimal:
    """Compute round_half_up(amount * rate * fraction) to cents using exact rationals."""
    product = Fraction(D(amount)) * Fraction(D(rate)) * fraction
    scaled_n = product.numerator * 100
    d = product.denominator
    neg = scaled_n < 0
    abs_n = -scaled_n if neg else scaled_n
    q, r = divmod(abs_n, d)
    if r * 2 >= d:
        q += 1
    if neg:
        q = -q
    return q_cents(Decimal(q) / Decimal(100))


def day_count_fraction(start_date: date, end_date: date, convention: str = "ACT/365") -> Decimal:
    """Inclusive year fraction for [start_date, end_date].

    QUARTERLY_1_4 sums each calendar quarter's covered days over that quarter's length, then divides by 4.
    ACT/ACT uses each calendar year's own length. 30/360 is the difference of two day numbers, using the start and the day after the end, so a split period adds up and a whole quarter is 90 days.
    ACT/365 and ACT/360 use the inclusive day count over a fixed denominator.
    """
    frac = day_count_fraction_exact(start_date, end_date, convention)
    return D(frac.numerator) / D(frac.denominator)


def largest_remainder_allocate(
    total: Decimal,
    weights: Mapping[str, Decimal],
) -> dict[str, Decimal]:
    """Allocate `total` to the exact cent across keys using Hamilton's largest-remainder method."""
    target = q_cents(D(total))
    if not weights:
        raise ValueError("Cannot allocate across empty weights mapping")

    total_weight = sum_decimals(weights.values())
    if total_weight <= ZERO:
        raise ValueError("Total weight must be positive for pro-rata allocation")

    sign = ONE if target >= ZERO else Decimal("-1")
    abs_target_cents = int((abs(target) * 100).to_integral_value(rounding=ROUND_HALF_UP))

    exact_cents: dict[str, Decimal] = {}
    floors: dict[str, int] = {}
    remainders: list[tuple[Decimal, str]] = []

    for key, w in weights.items():
        if D(w) < ZERO:
            raise ValueError(f"Negative weight for {key}: {w}")
        exact = (D(abs_target_cents) * D(w)) / total_weight
        floored = int(exact)
        exact_cents[key] = exact
        floors[key] = floored
        remainders.append((exact - D(floored), key))

    allocated_cents = sum(floors.values())
    leftover = abs_target_cents - allocated_cents

    # Deterministic tie-breaking: largest remainder first, then lexicographical key
    remainders.sort(key=lambda item: (-item[0], item[1]))
    for idx in range(leftover):
        _, key = remainders[idx]
        floors[key] += 1

    return {
        key: q_cents((D(floors[key]) / D(100)) * sign)
        for key in weights
    }


def compute_xirr(cashflows: Sequence[tuple[date, Decimal]]) -> Decimal | None:
    """Compute annual XIRR using pure-Decimal bisection (no float)."""
    if len(cashflows) < 2:
        return None
    amounts = [D(amt) for _, amt in cashflows]
    if not (any(a < ZERO for a in amounts) and any(a > ZERO for a in amounts)):
        return None

    t0 = min(d for d, _ in cashflows)
    with localcontext() as ctx:
        ctx.prec = 28

        def npv(rate: Decimal) -> Decimal:
            base = ONE + rate
            if base <= ZERO:
                return Decimal("1E50")
            total = ZERO
            for d, amt in cashflows:
                years = D((d - t0).days) / D("365")
                total += amt / decimal_pow(base, years)
            return total

        low = Decimal("-0.9999")
        high = Decimal("10.0")
        f_low = npv(low)
        f_high = npv(high)

        # Expand upper bound if needed
        for _ in range(10):
            if f_low * f_high <= ZERO:
                break
            high *= Decimal("2")
            f_high = npv(high)

        if f_low * f_high > ZERO:
            return None

        for _ in range(80):
            mid = (low + high) / Decimal("2")
            f_mid = npv(mid)
            if abs(f_mid) < Decimal("1E-12"):
                return q_rate(mid)
            if f_low * f_mid <= ZERO:
                high = mid
                f_high = f_mid
            else:
                low = mid
                f_low = f_mid
        return q_rate((low + high) / Decimal("2"))
