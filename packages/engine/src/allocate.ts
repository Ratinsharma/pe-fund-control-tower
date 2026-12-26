import type { Rat } from "./rational.ts";
import { centsToRat, cmpRat, mulRat, rat, ratToCents, subRat, sumRat, ZERO, divRat } from "./rational.ts";

export type Weight = { id: string; w: Rat };

export function allocateCents(totalCents: bigint, weights: readonly Weight[], policy: string): Map<string, bigint> {
  if (weights.length === 0) {
    throw new Error("weights must not be empty");
  }
  const seen = new Set<string>();
  for (const weight of weights) {
    if (seen.has(weight.id)) {
      throw new Error(`duplicate allocation id: ${weight.id}`);
    }
    seen.add(weight.id);
    if (weight.w.n < 0n) {
      throw new Error(`negative weight for ${weight.id}`);
    }
  }
  const totalWeight = sumRat(weights.map((weight) => weight.w));
  if (cmpRat(totalWeight, ZERO) <= 0) {
    throw new Error("total weight must be positive");
  }
  if (policy === "ROUND_HALF_UP_CENTS") {
    const out = new Map<string, bigint>();
    for (const weight of weights) {
      out.set(weight.id, ratToCents(mulRat(centsToRat(totalCents), divRat(weight.w, totalWeight))));
    }
    return out;
  }
  if (policy !== "LARGEST_REMAINDER_FUND_ALLOC") {
    throw new Error(`rounding policy ${policy} is not modelled`);
  }
  return largestRemainder(totalCents, weights, totalWeight);
}

function largestRemainder(totalCents: bigint, weights: readonly Weight[], totalWeight: Rat): Map<string, bigint> {
  const sign = totalCents < 0n ? -1n : 1n;
  const absTarget = totalCents < 0n ? -totalCents : totalCents;
  const rows = weights.map((weight) => {
    const exact = mulRat(rat(absTarget, 1n), divRat(weight.w, totalWeight));
    const floored = exact.n / exact.d;
    const rem = subRat(exact, rat(floored, 1n));
    return { id: weight.id, floored, rem };
  });
  let allocated = 0n;
  for (const row of rows) allocated += row.floored;
  const leftover = absTarget - allocated;
  if (leftover < 0n || leftover > BigInt(rows.length)) {
    throw new Error(`allocation leftover ${leftover.toString()} is out of range`);
  }
  const order = [...rows].sort((a, b) => {
    const byRem = cmpRat(b.rem, a.rem);
    if (byRem !== 0) return byRem;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
  const extra = new Map<string, bigint>();
  for (let i = 0n; i < leftover; i += 1n) {
    const row = order[Number(i)];
    if (row === undefined) throw new Error("allocation index");
    extra.set(row.id, (extra.get(row.id) ?? 0n) + 1n);
  }
  const out = new Map<string, bigint>();
  for (const row of rows) {
    out.set(row.id, (row.floored + (extra.get(row.id) ?? 0n)) * sign);
  }
  return out;
}
