/**
 * Diagnostic engine exports for Step 2 of `docs/caliper-enterprise-plan.md`:
 * - `testRuleHypotheses`: every single-rule test against the billed amount
 * - `findCausePair`: two-mistake solver (exact match, reports ambiguous if >1 pair fits)
 * - `evaluateOpenQuestionReadings`: runs engine once per reading and returns range
 * - `computeDailyFeeSeries`: exact day-by-day fee & cumulative series
 *
 * Zero floats, zero dependencies, zero Node/Bun built-ins.
 */

import { cmpYmd, formatYmd, nextDay, parseYmd } from "./calendar.ts";
import { computePeriodFeesForComparison } from "./feeEngine.ts";
import { cmpRat, formatCents, parseDecimal, ratToCents, ZERO } from "./rational.ts";
import type { FeeTermSheetInput, PortfolioCompanyFeeInput } from "./types.ts";

export interface RuleTestResult {
  code: string;
  predictedNetFee: string;
  missFromBilled: string;
  matchesBilled: boolean;
  sameAsCorrect: boolean;
}

export interface CausePairResult {
  status: "SINGLE_MATCH" | "MATCHED_PAIR" | "AMBIGUOUS" | "NOT_FOUND";
  singleMatches: string[];
  pair?: {
    first: string;
    second: string;
    combinedNetFee: string;
    firstImpact: string;
    secondImpact: string;
  };
  matchingPairCount: number;
}

export interface ReadingInput {
  label: string;
  patch: Partial<FeeTermSheetInput>;
}

export interface ReadingEvaluation {
  label: string;
  grossFee: string;
  appliedOffset: string;
  netFee: string;
  clauseRef: string;
}

export interface OpenQuestionRangeResult {
  partnerId: string;
  lowNetFee: string;
  highNetFee: string;
  readings: ReadingEvaluation[];
}

export interface DailyFeePoint {
  date: string;
  dailyFee: string;
  cumulativeFee: string;
}

function centsOf(raw: string): bigint {
  const r = parseDecimal(raw);
  if (r === null) throw new Error(`invalid decimal amount: ${raw}`);
  return ratToCents(r);
}

function positive(value: string | number | null | undefined): boolean {
  if (value === undefined || value === null) return false;
  const r = parseDecimal(String(value));
  return r !== null && cmpRat(r, ZERO) > 0;
}

function sameNumber(a: string | number, b: string | number): boolean {
  const x = parseDecimal(String(a));
  const y = parseDecimal(String(b));
  return x !== null && y !== null && cmpRat(x, y) === 0;
}

function withoutEvent(
  deals: readonly PortfolioCompanyFeeInput[],
  event: string,
): PortfolioCompanyFeeInput[] {
  return deals.map((d) => {
    if (event === "ACQUISITION" && d.acquired_date) return { ...d, acquired_date: null };
    if (d.event_type !== event) return d;
    return {
      ...d,
      event_type: d.acquired_date ? ("ACQUISITION" as const) : null,
      effective_date: d.acquired_date ?? null,
      acquired_date: null,
    };
  });
}

function candidatePatches(terms: FeeTermSheetInput): [string, (t: FeeTermSheetInput) => FeeTermSheetInput][] {
  const deals = terms.portfolio_fee_items ?? [];
  const partners = terms.partners ?? [];
  const preBasis = terms.fee_basis_pre_step_down ?? "COMMITTED_CAPITAL";
  const postBasis = terms.fee_basis_post_step_down ?? "INVESTED_CAPITAL";
  const preRate = terms.annual_fee_rate_pre ?? "0.02";
  const postRate = terms.annual_fee_rate_post ?? "0.015";
  const start = parseYmd(terms.period_start);
  const end = parseYmd(terms.period_end);
  const stepDown = terms.step_down_date ? parseYmd(terms.step_down_date) : null;
  const dated = (terms.step_down_trigger ?? "INVESTMENT_PERIOD_END") !== "NONE";
  const out: [string, (t: FeeTermSheetInput) => FeeTermSheetInput][] = [];

  if (dated && stepDown && start && end && cmpYmd(stepDown, end) < 0) {
    out.push(["STEP_DOWN_IGNORED", (t) => ({ ...t, step_down_trigger: "NONE" })]);
    if (preBasis !== postBasis && !sameNumber(preRate, postRate)) {
      out.push(["RATE_NOT_REDUCED", (t) => ({ ...t, annual_fee_rate_post: t.annual_fee_rate_pre ?? "0.02" })]);
      out.push(["BASIS_NOT_REDUCED", (t) => ({ ...t, fee_basis_post_step_down: t.fee_basis_pre_step_down ?? "COMMITTED_CAPITAL" })]);
    }
  }
  if (deals.some((d) => positive(d.write_down_amount)) && (terms.traps?.apply_write_down_step_down ?? true)) {
    out.push(["WRITE_DOWN_IGNORED", (t) => ({ ...t, traps: { ...t.traps, apply_write_down_step_down: false } })]);
  }
  if (deals.some((d) => d.event_type === "REALIZATION")) {
    out.push(["SALE_IGNORED", (t) => ({ ...t, portfolio_fee_items: withoutEvent(t.portfolio_fee_items ?? [], "REALIZATION") })]);
  }
  if (deals.some((d) => d.event_type === "ACQUISITION" || d.acquired_date)) {
    out.push(["PURCHASE_DATE_IGNORED", (t) => ({ ...t, portfolio_fee_items: withoutEvent(t.portfolio_fee_items ?? [], "ACQUISITION") })]);
  }
  if (positive(terms.offset_percentage ?? "1") && deals.some((d) => positive(d.gross_amount))) {
    out.push(["OFFSET_NOT_APPLIED", (t) => ({ ...t, offset_percentage: "0" })]);
  }
  if (partners.some((p) => positive(p.prior_offset_carryforward))) {
    out.push([
      "CARRYFORWARD_NOT_APPLIED",
      (t) => ({ ...t, partners: (t.partners ?? []).map((p) => ({ ...p, prior_offset_carryforward: "0" })) }),
    ]);
  }
  if (partners.some((p) => positive(p.fee_discount_pct))) {
    out.push([
      "DISCOUNT_NOT_APPLIED",
      (t) => ({ ...t, partners: (t.partners ?? []).map((p) => ({ ...p, fee_discount_pct: "0" })) }),
    ]);
  }
  if (positive(terms.fee_waiver_amount)) {
    out.push(["WAIVER_NOT_APPLIED", (t) => ({ ...t, fee_waiver_amount: "0" })]);
  }
  if (terms.prior_period_true_up && !sameNumber(terms.prior_period_true_up, "0")) {
    out.push(["TRUE_UP_NOT_APPLIED", (t) => ({ ...t, prior_period_true_up: "0" })]);
  }
  return out;
}

function partnerNetFee(terms: FeeTermSheetInput, partnerId: string): string {
  const res = computePeriodFeesForComparison(terms);
  const p = res.partners.find((x) => x.partnerId === partnerId);
  return p ? p.netFee : "0.00";
}

export function testRuleHypotheses(
  terms: FeeTermSheetInput,
  partnerId: string,
  billedAmount: string,
): RuleTestResult[] {
  const billedCents = centsOf(billedAmount);
  const correctCents = centsOf(partnerNetFee(terms, partnerId));
  return candidatePatches(terms).map(([code, apply]) => {
    const predicted = partnerNetFee(apply(terms), partnerId);
    const predCents = centsOf(predicted);
    return {
      code,
      predictedNetFee: predicted,
      missFromBilled: formatCents(predCents - billedCents),
      matchesBilled: predCents === billedCents,
      sameAsCorrect: predCents === correctCents,
    };
  });
}

export function findCausePair(
  terms: FeeTermSheetInput,
  partnerId: string,
  billedAmount: string,
): CausePairResult {
  const billedCents = centsOf(billedAmount);
  const correctCents = centsOf(partnerNetFee(terms, partnerId));
  const candidates = candidatePatches(terms);

  const singleMatches: string[] = [];
  for (const [code, apply] of candidates) {
    if (centsOf(partnerNetFee(apply(terms), partnerId)) === billedCents) {
      singleMatches.push(code);
    }
  }
  if (singleMatches.length === 1) {
    return { status: "SINGLE_MATCH", singleMatches, matchingPairCount: 0 };
  }
  if (singleMatches.length > 1) {
    return { status: "AMBIGUOUS", singleMatches, matchingPairCount: 0 };
  }

  const pairMatches: NonNullable<CausePairResult["pair"]>[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const [c1, a1] = candidates[i]!;
    for (let j = i + 1; j < candidates.length; j += 1) {
      const [c2, a2] = candidates[j]!;
      const combinedStr = partnerNetFee(a2(a1(terms)), partnerId);
      if (centsOf(combinedStr) === billedCents) {
        const i1 = centsOf(partnerNetFee(a1(terms), partnerId)) - correctCents;
        const i2 = centsOf(partnerNetFee(a2(terms), partnerId)) - correctCents;
        pairMatches.push({
          first: c1,
          second: c2,
          combinedNetFee: combinedStr,
          firstImpact: formatCents(i1),
          secondImpact: formatCents(i2),
        });
      }
    }
  }

  if (pairMatches.length === 1) {
    return {
      status: "MATCHED_PAIR",
      singleMatches: [],
      pair: pairMatches[0]!,
      matchingPairCount: 1,
    };
  }
  if (pairMatches.length > 1) {
    return {
      status: "AMBIGUOUS",
      singleMatches: [],
      matchingPairCount: pairMatches.length,
    };
  }
  return { status: "NOT_FOUND", singleMatches: [], matchingPairCount: 0 };
}

export function evaluateOpenQuestionReadings(
  terms: FeeTermSheetInput,
  partnerId: string,
  readings: readonly ReadingInput[],
): OpenQuestionRangeResult {
  if (readings.length === 0) {
    throw new Error("readings must not be empty");
  }
  const results: ReadingEvaluation[] = readings.map((reading) => {
    const calc = computePeriodFeesForComparison({ ...terms, ...reading.patch });
    const p = calc.partners.find((x) => x.partnerId === partnerId);
    return {
      label: reading.label,
      grossFee: p?.grossFee ?? "0.00",
      appliedOffset: p?.appliedOffset ?? "0.00",
      netFee: p?.netFee ?? "0.00",
      clauseRef: p?.clauseRef ?? "",
    };
  });
  let low = centsOf(results[0]!.netFee);
  let high = low;
  for (const r of results) {
    const c = centsOf(r.netFee);
    if (c < low) low = c;
    if (c > high) high = c;
  }
  return {
    partnerId,
    lowNetFee: formatCents(low),
    highNetFee: formatCents(high),
    readings: results,
  };
}

export function computeDailyFeeSeries(
  terms: FeeTermSheetInput,
  partnerId: string,
): DailyFeePoint[] {
  const start = parseYmd(terms.period_start);
  const end = parseYmd(terms.period_end);
  if (!start || !end || cmpYmd(end, start) < 0) {
    throw new Error("invalid period dates for daily series");
  }
  const out: DailyFeePoint[] = [];
  let cursor = start;
  let cumCents = 0n;
  while (cmpYmd(cursor, end) <= 0) {
    const dStr = formatYmd(cursor);
    const dayFeeStr = partnerNetFee(
      {
        ...terms,
        period_start: dStr,
        period_end: dStr,
        offset_percentage: "0",
        fee_waiver_amount: "0",
        prior_period_true_up: "0",
      },
      partnerId,
    );
    const dayCents = centsOf(dayFeeStr);
    cumCents += dayCents;
    out.push({
      date: dStr,
      dailyFee: formatCents(dayCents),
      cumulativeFee: formatCents(cumCents),
    });
    cursor = nextDay(cursor);
  }
  return out;
}
