/** Exact rational. Reduced, denominator always positive. No floating point. */

export type Rat = { n: bigint; d: bigint };

export const ZERO: Rat = { n: 0n, d: 1n };
export const ONE: Rat = { n: 1n, d: 1n };

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function rat(n: bigint, d: bigint): Rat {
  if (d === 0n) throw new Error("zero denominator");
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}

export function addRat(a: Rat, b: Rat): Rat {
  return rat(a.n * b.d + b.n * a.d, a.d * b.d);
}

export function subRat(a: Rat, b: Rat): Rat {
  return rat(a.n * b.d - b.n * a.d, a.d * b.d);
}

export function mulRat(a: Rat, b: Rat): Rat {
  return rat(a.n * b.n, a.d * b.d);
}

export function divRat(a: Rat, b: Rat): Rat {
  if (b.n === 0n) throw new Error("division by zero");
  return rat(a.n * b.d, a.d * b.n);
}

export function cmpRat(a: Rat, b: Rat): number {
  const left = a.n * b.d;
  const right = b.n * a.d;
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function maxRat(a: Rat, b: Rat): Rat {
  return cmpRat(a, b) >= 0 ? a : b;
}

export function minRat(a: Rat, b: Rat): Rat {
  return cmpRat(a, b) <= 0 ? a : b;
}

export function sumRat(values: readonly Rat[]): Rat {
  let total = ZERO;
  for (const value of values) total = addRat(total, value);
  return total;
}

export function isZero(value: Rat): boolean {
  return value.n === 0n;
}

/** Round n/d to an integer, ties away from zero. Matches decimal.ROUND_HALF_UP. */
export function roundRatioToInt(n: bigint, d: bigint): bigint {
  if (d <= 0n) throw new Error("denominator must be positive");
  const neg = n < 0n;
  const absN = neg ? -n : n;
  const q = absN / d;
  const r = absN % d;
  const mag = r * 2n >= d ? q + 1n : q;
  return neg ? -mag : mag;
}

/** Half-up to cents. */
export function ratToCents(value: Rat): bigint {
  return roundRatioToInt(value.n * 100n, value.d);
}

export function centsToRat(cents: bigint): Rat {
  return rat(cents, 100n);
}

export function formatCents(cents: bigint): string {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const whole = abs / 100n;
  const frac = abs % 100n;
  const fracText = frac < 10n ? `0${frac}` : `${frac}`;
  return `${neg ? "-" : ""}${whole.toString()}.${fracText}`;
}

/** Terminating ratios as decimals. Everything else stays n/d so nothing is rounded early. */
export function formatRat(value: Rat): string {
  if (value.d <= 0n) throw new Error("denominator must be positive");
  let d = value.d;
  let twos = 0;
  let fives = 0;
  while (d % 2n === 0n) {
    d /= 2n;
    twos += 1;
  }
  while (d % 5n === 0n) {
    d /= 5n;
    fives += 1;
  }
  if (d !== 1n || twos > 10000 || fives > 10000) {
    return `${value.n.toString()}/${value.d.toString()}`;
  }
  const scale = twos > fives ? twos : fives;
  let num = value.n < 0n ? -value.n : value.n;
  const sign = value.n < 0n ? "-" : "";
  let factor = 1n;
  for (let i = 0; i < scale - twos; i += 1) factor *= 2n;
  for (let i = 0; i < scale - fives; i += 1) factor *= 5n;
  num *= factor;
  if (scale === 0) return sign + num.toString();
  const digits = num.toString().padStart(scale + 1, "0");
  const cut = digits.length - scale;
  const whole = digits.slice(0, cut);
  const frac = digits.slice(cut).replace(/0+$/, "");
  if (frac === "") return sign + whole;
  return `${sign}${whole}.${frac}`;
}

const DECIMAL_RE = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/;

export function parseDecimal(raw: string): Rat | null {
  const match = DECIMAL_RE.exec(raw);
  if (match === null) return null;
  const sign = match[1] === "-" ? -1n : 1n;
  const fracOnly = match[4];
  let digits: string;
  let scale: bigint;
  if (fracOnly !== undefined) {
    digits = fracOnly;
    scale = BigInt(fracOnly.length);
  } else {
    const whole = match[2] ?? "0";
    const frac = match[3] ?? "";
    digits = `${whole}${frac}`;
    scale = BigInt(frac.length);
  }
  if (digits.length === 0) return null;
  let n = BigInt(digits) * sign;
  let d = 10n ** scale;
  const expText = match[5];
  if (expText !== undefined) {
    const exp = BigInt(expText);
    if (exp > 10000n || exp < -10000n) return null;
    if (exp >= 0n) n *= 10n ** exp;
    else d *= 10n ** -exp;
  }
  return rat(n, d);
}
