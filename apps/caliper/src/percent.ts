/**
 * Percent <-> stored-decimal conversion, exact string arithmetic only.
 * UI percent inputs mean what they say: typing 10 stores "0.1" (10%),
 * never 10 (1000%). Bounds are enforced here so every caller fails closed.
 */

/** "0.015" -> "1.5"; "0.1" -> "10"; invalid/blank -> "". */
export function decimalToPercent(raw: string | null | undefined): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(raw ?? "").trim());
  if (!m) return "";
  const frac = (m[3] ?? "").padEnd(2, "0");
  const whole = `${m[2]}${frac.slice(0, 2)}`.replace(/^0+(?=\d)/, "");
  const rest = frac.slice(2).replace(/0+$/, "");
  const out = `${whole}${rest ? `.${rest}` : ""}`;
  return m[1] && out !== "0" ? `-${out}` : out;
}

/** "10" -> "0.1"; "1.5" -> "0.015"; "0.25" -> "0.0025". Null if not a plain number. */
export function percentToDecimal(raw: string): string | null {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw.trim().replace(/%$/, "").trim());
  if (!m) return null;
  const digits = `${m[2]}${m[3] ?? ""}`.replace(/^0+(?=\d)/, "");
  const places = (m[3] ?? "").length + 2;
  const padded = digits.padStart(places + 1, "0");
  const whole = padded.slice(0, padded.length - places).replace(/^0+(?=\d)/, "");
  const frac = padded.slice(padded.length - places).replace(/0+$/, "");
  const out = frac ? `${whole}.${frac}` : whole;
  return m[1] && out !== "0" ? `-${out}` : out;
}

export interface PercentBounds {
  /** Inclusive bounds, in percent units. */
  min: number;
  max: number;
  /** e.g. "Annual rate" — used in the error sentence. */
  label: string;
}

export type PercentParse =
  | { ok: true; decimal: string; percent: string }
  | { ok: false; error: string };

/** Parse a typed percent ("10", "10%", "1.5") within bounds -> stored decimal. */
export function parsePercentInput(raw: string, bounds: PercentBounds): PercentParse {
  const text = raw.trim().replace(/%$/, "").trim();
  if (!text) return { ok: false, error: `${bounds.label} is required — enter a percent, e.g. 2 for 2%.` };
  const decimal = percentToDecimal(text);
  if (decimal === null) return { ok: false, error: `${bounds.label} must be a number in percent, e.g. 2 for 2%.` };
  // Compare in percent units via the exact decimal string scaled back.
  const pct = Number(decimalToPercent(decimal));
  if (!Number.isFinite(pct) || pct < bounds.min || pct > bounds.max) {
    return {
      ok: false,
      error: `${bounds.label} must be between ${bounds.min}% and ${bounds.max}% — you entered ${text}%. Nothing was changed.`,
    };
  }
  return { ok: true, decimal, percent: decimalToPercent(decimal) };
}

/** True when a stored decimal is inside [minPct, maxPct] percent bounds. */
export function decimalWithinPercentBounds(raw: string | null | undefined, minPct: number, maxPct: number): boolean {
  const pctText = decimalToPercent(raw);
  if (!pctText) return false;
  const pct = Number(pctText);
  return Number.isFinite(pct) && pct >= minPct && pct <= maxPct;
}

export const RATE_BOUNDS: PercentBounds = { min: 0, max: 10, label: "Annual rate" };
export const DISCOUNT_BOUNDS: PercentBounds = { min: 0, max: 100, label: "Fee discount" };
export const OFFSET_BOUNDS: PercentBounds = { min: 0, max: 100, label: "Share credited to investors" };
