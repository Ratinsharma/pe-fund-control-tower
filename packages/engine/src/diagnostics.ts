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
import { cmpRat, formatCents, formatRat, mulRat, ONE, parseDecimal, rat, ratToCents, subRat, ZERO } from "./rational.ts";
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

export interface DiscountBacksolveResult {
  matched: boolean;
  discountPct: string | null;
  predictedNetFee: string | null;
}

export interface DailyFeePoint {
  date: string;
  basisAmount: string;
  annualRate: string;
  dailyFee: string;
  cumulativeFee: string;
  events: string[];
}

export interface BridgeStep {
  label: string;
  delta: string;
}

export interface QuarterBridgeResult {
  partnerId: string;
  priorNetFee: string;
  currentNetFee: string;
  steps: BridgeStep[];
  reconciled: boolean;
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
  if (partners.some((p) => (p.excused_deal_ids ?? []).length > 0)) {
    out.push([
      "EXCUSED_INVESTMENT_LEFT_IN",
      (t) => ({ ...t, partners: (t.partners ?? []).map((p) => ({ ...p, excused_deal_ids: [] })) }),
    ]);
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

export function backsolveRoundDiscount(
  terms: FeeTermSheetInput,
  partnerId: string,
  billedAmount: string,
): DiscountBacksolveResult {
  const billedCents = centsOf(billedAmount);
  for (let halfPct = 1; halfPct <= 100; halfPct += 1) {
    const disc = formatRat(rat(BigInt(halfPct), 200n));
    const trial: FeeTermSheetInput = {
      ...terms,
      partners: (terms.partners ?? []).map((p) =>
        p.partner_id === partnerId ? { ...p, fee_discount_pct: disc } : p,
      ),
    };
    const net = partnerNetFee(trial, partnerId);
    if (centsOf(net) === billedCents) {
      return { matched: true, discountPct: disc, predictedNetFee: net };
    }
  }
  return { matched: false, discountPct: null, predictedNetFee: null };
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
  const eventMap = new Map<string, string[]>();
  for (const d of terms.portfolio_fee_items ?? []) {
    if (d.effective_date && d.event_type) {
      const list = eventMap.get(d.effective_date) ?? [];
      list.push(`${d.event_type}:${d.portfolio_company}`);
      eventMap.set(d.effective_date, list);
    }
  }
  const partner = (terms.partners ?? []).find((p) => p.partner_id === partnerId);
  const stepDown = terms.step_down_date ? parseYmd(terms.step_down_date) : null;
  const out: DailyFeePoint[] = [];
  let cursor = start;
  let cumCents = 0n;
  while (cmpYmd(cursor, end) <= 0) {
    const dStr = formatYmd(cursor);
    const isPost =
      (terms.step_down_trigger ?? "INVESTMENT_PERIOD_END") !== "NONE" &&
      stepDown !== null &&
      cmpYmd(cursor, stepDown) > 0;
    const baseRateStr = isPost
      ? String(terms.annual_fee_rate_post ?? "0.015")
      : String(terms.annual_fee_rate_pre ?? "0.02");
    const overrideStr = partner?.fee_rate_override !== undefined && partner?.fee_rate_override !== null
      ? String(partner.fee_rate_override)
      : baseRateStr;
    const effRate = mulRat(
      parseDecimal(overrideStr) ?? ZERO,
      subRat(ONE, parseDecimal(String(partner?.fee_discount_pct ?? "0")) ?? ZERO),
    );
    const res = computePeriodFeesForComparison({
      ...terms,
      period_start: dStr,
      period_end: dStr,
      offset_percentage: "0",
      fee_waiver_amount: "0",
      prior_period_true_up: "0",
    });
    const pRes = res.partners.find((x) => x.partnerId === partnerId);
    const dayCents = centsOf(pRes?.netFee ?? "0.00");
    cumCents += dayCents;
    out.push({
      date: dStr,
      basisAmount: pRes?.feeBaseAmount ?? "0.00",
      annualRate: formatRat(effRate),
      dailyFee: formatCents(dayCents),
      cumulativeFee: formatCents(cumCents),
      events: eventMap.get(dStr) ?? [],
    });
    cursor = nextDay(cursor);
  }
  return out;
}

export function computeQuarterBridge(
  priorTerms: FeeTermSheetInput,
  currentTerms: FeeTermSheetInput,
  partnerId: string,
): QuarterBridgeResult {
  const netCentsOf = (t: FeeTermSheetInput) => centsOf(partnerNetFee(t, partnerId));
  const priorCents = netCentsOf(priorTerms);
  const currentCents = netCentsOf(currentTerms);

  let stage: FeeTermSheetInput = priorTerms;
  const steps: BridgeStep[] = [];
  const step = (label: string, updated: FeeTermSheetInput) => {
    const before = netCentsOf(stage);
    const after = netCentsOf(updated);
    stage = updated;
    steps.push({ label, delta: formatCents(after - before) });
  };

  step("days", {
    ...stage,
    period_start: currentTerms.period_start,
    period_end: currentTerms.period_end,
    day_count: currentTerms.day_count,
    step_down_trigger: currentTerms.step_down_trigger,
    step_down_date: currentTerms.step_down_date,
  });
  step("rate", {
    ...stage,
    annual_fee_rate_pre: currentTerms.annual_fee_rate_pre,
    annual_fee_rate_post: currentTerms.annual_fee_rate_post,
  });
  step("basis", {
    ...stage,
    fee_basis_pre_step_down: currentTerms.fee_basis_pre_step_down,
    fee_basis_post_step_down: currentTerms.fee_basis_post_step_down,
    portfolio_fee_items: currentTerms.portfolio_fee_items,
  });
  step("discounts", { ...stage, partners: currentTerms.partners });
  step("credits", { ...stage, offset_percentage: currentTerms.offset_percentage });
  step("waiver", { ...stage, fee_waiver_amount: currentTerms.fee_waiver_amount });
  step("true_up", { ...stage, prior_period_true_up: currentTerms.prior_period_true_up });

  let sumDelta = 0n;
  for (const s of steps) sumDelta += centsOf(s.delta);
  return {
    partnerId,
    priorNetFee: formatCents(priorCents),
    currentNetFee: formatCents(currentCents),
    steps,
    reconciled: priorCents + sumDelta === currentCents,
  };
}
