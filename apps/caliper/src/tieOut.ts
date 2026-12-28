/** Fund-level tie-out: audited accounts + fee clause -> fund total. Arithmetic only. */
import { addRat, cmpRat, computeNavBasis, divRat, formatCents, mulRat, parseDecimal, parseYmd, cmpYmd, ratToCents, subRat, ZERO, type NavVariant, type Rat } from "@caliper/engine";
import { GP_ONLY_FACTS, gpFactsQuestion } from "./review.ts";
import { periodLabel, type Problem } from "./facts.ts";

export type TieOutBasis = "COMMITTED_CAPITAL" | "INVESTED_CAPITAL" | "NAV";
export interface TieOutInput {
  fundName: string; currency: string; periodStart: string; periodEnd: string;
  basis: TieOutBasis; annualRate: string; stepDownDate: string; rateAfter: string;
  basisAmount: string; basisDocument: string; basisPage: string;
  totalCommitments: string;
  filedFee: string; feeDocument: string; feePage: string;
  roundingUnit: string; // "1" | "1000" | "1000000"
  offsetDisclosed: string; waiverDisclosed: string;
  nearTiePct: string; // e.g. "2" for average-basis funds, blank = none
  periodFraction: "QUARTER" | "YEAR";
  // NAV basis (step 7): variant + definition checklist. Unknown = no verdict.
  navVariant: NavVariant; navPriorAmount: string;
  navFeeTiming: "PRE_FEE" | "POST_FEE" | "UNKNOWN";
  navCash: "INCLUDED" | "EXCLUDED" | "UNKNOWN";
  navLeverage: "INCLUDED" | "EXCLUDED" | "UNKNOWN";
  navUndrawn: "INCLUDED" | "EXCLUDED" | "UNKNOWN";
  navUnrealisedGains: "INCLUDED" | "EXCLUDED" | "UNKNOWN";
  navSubLine: "INCLUDED" | "EXCLUDED" | "UNKNOWN";
  navScope: "FUND" | "LP" | "UNKNOWN"; lpCommitment: string;
  navVintage: "ESTIMATED" | "AUDITED" | "RESTATED" | "UNKNOWN";
  valuationLagDays: string; trueUpExpected: "YES" | "NO" | "";
  netFlows: string; // evergreen subs-redemptions, signed, optional
  fundCurrency: string; fxRate: string; fxDate: string; // reporting per fund unit
}
export const EMPTY_TIE_OUT: TieOutInput = {
  fundName: "", currency: "USD", periodStart: "", periodEnd: "", basis: "INVESTED_CAPITAL",
  annualRate: "", stepDownDate: "", rateAfter: "", basisAmount: "", basisDocument: "", basisPage: "",
  totalCommitments: "", filedFee: "", feeDocument: "", feePage: "", roundingUnit: "1000",
  offsetDisclosed: "", waiverDisclosed: "", nearTiePct: "", periodFraction: "QUARTER",
  navVariant: "POINT_IN_TIME", navPriorAmount: "",
  navFeeTiming: "UNKNOWN", navCash: "UNKNOWN", navLeverage: "UNKNOWN",
  navUndrawn: "UNKNOWN", navUnrealisedGains: "UNKNOWN", navSubLine: "UNKNOWN",
  navScope: "UNKNOWN", lpCommitment: "", navVintage: "UNKNOWN",
  valuationLagDays: "", trueUpExpected: "", netFlows: "",
  fundCurrency: "", fxRate: "", fxDate: "",
};
export type TieOutVerdict = "MATCH" | "MISMATCH" | "NEAR_TIE";
export interface TieOutResult {
  problems: Problem[]; verdict: TieOutVerdict | null; wording: string | null;
  expected: string | null; filed: string | null; difference: string | null; tolerance: string | null;
  // Residual rigor: filed fee back-solved to the basis it implies.
  impliedBasis: string | null; enteredBasis: string | null;
  basisDifference: string | null; basisDifferencePct: string | null;
  quantifiedQuestion: string | null;
  notDisclosed: string[]; unseen: readonly string[]; draftQuestion: string;
  // NAV split verdict + labels (null/empty for non-NAV bases).
  navSplitVerdict: string | null; navLabels: string[]; navWarnings: string[];
  navAssumptions: string[]; crossingWarning: string | null; flowBand: string | null;
}
export type ResidualPattern = "RANDOM_ROUNDING" | "SYSTEMATIC_POSITIVE" | "SYSTEMATIC_NEGATIVE" | "MIXED";
export interface ResidualPeriod { label: string; diffPct: string } // (filed-expected)/expected x100
export interface ResidualPatternResult {
  pattern: ResidualPattern; periods: number; positive: number; negative: number; zero: number;
  meanDiffPct: string; maxAbsDiffPct: string; explanation: string;
}
/**
 * Sign/magnitude consistency across periods. Rounding alone is tiny and
 * sign-random; a same-sign run beyond the rounding band is a systematic
 * GP-only fact (e.g. intra-quarter issuance adjustment), not noise.
 * Systematic = >=75% of non-zero periods one sign and |mean| beyond band.
 */
export function detectResidualPattern(periods: ResidualPeriod[], roundingBandPct = "0.01"): ResidualPatternResult {
  const band = parseDecimal(roundingBandPct) ?? parseDecimal("0.01")!;
  const pcts = periods.map((p) => parseDecimal(p.diffPct)).filter((r): r is Rat => r !== null);
  const n = pcts.length;
  const pos = pcts.filter((r) => cmpRat(r, ZERO) > 0).length;
  const neg = pcts.filter((r) => cmpRat(r, ZERO) < 0).length;
  const abs = (r: Rat) => (cmpRat(r, ZERO) < 0 ? subRat(ZERO, r) : r);
  const sum = pcts.reduce((a, r) => addRat(a, r), ZERO);
  const mean = n ? divRat(sum, parseDecimal(String(n))!) : ZERO;
  const maxAbs = pcts.reduce((a, r) => (cmpRat(abs(r), a) > 0 ? abs(r) : a), ZERO);
  const fmtPct = fmtPct4;
  let pattern: ResidualPattern; let explanation: string;
  if (n < 3) {
    pattern = "MIXED";
    explanation = `Only ${n} period(s): too few to call a pattern. No systematic claim is made.`;
  } else if (cmpRat(maxAbs, band) <= 0) {
    pattern = "RANDOM_ROUNDING";
    explanation = `All ${n} residuals within ±${roundingBandPct}%: consistent with filing rounding alone.`;
  } else if (pos >= Math.ceil(0.75 * (pos + neg)) && cmpRat(mean, band) > 0) {
    pattern = "SYSTEMATIC_POSITIVE";
    explanation = `${pos} of ${n} residuals positive, mean +${fmtPct(mean)}%: systematic, not rounding — a GP-only fact (e.g. intra-quarter basis adjustment) is likely raising the filed fee.`;
  } else if (neg >= Math.ceil(0.75 * (pos + neg)) && cmpRat(mean, subRat(ZERO, band)) < 0) {
    pattern = "SYSTEMATIC_NEGATIVE";
    explanation = `${neg} of ${n} residuals negative, mean ${fmtPct(mean)}%: systematic, not rounding — a GP-only fact (e.g. undisclosed waiver/offset) is likely lowering the filed fee.`;
  } else {
    pattern = "MIXED";
    explanation = `Signs alternate (${pos} positive, ${neg} negative, mean ${fmtPct(mean)}%): no systematic bias; residuals are undisclosed basis components, not a one-direction adjustment.`;
  }
  return { pattern, periods: n, positive: pos, negative: neg, zero: n - pos - neg, meanDiffPct: fmtPct(mean), maxAbsDiffPct: fmtPct(maxAbs), explanation };
}
const money = (s: string): Rat | null => (s.trim() ? parseDecimal(s.trim()) : null);
/** Percent value (already in % units) to 4dp, exact rational rounding. */
export function fmtPct4(r: Rat): string {
  const units = ratToCents(mulRat(r, parseDecimal("100")!)); // r x 10,000
  const sign = units < 0n ? "-" : "";
  const a = units < 0n ? -units : units;
  return `${sign}${a / 10000n}.${String(a % 10000n).padStart(4, "0")}`;
}
function days(a: string, b: string): number | null {
  const x = parseYmd(a), y = parseYmd(b);
  if (!x || !y) return null;
  return Math.round((Date.UTC(y.y, y.m - 1, y.d) - Date.UTC(x.y, x.m - 1, x.d)) / 86400000) + 1;
}
export function tieOut(input: TieOutInput): TieOutResult {
  const problems: Problem[] = [];
  const add = (id: string, message: string) => problems.push({ id, message });
  const notDisclosed: string[] = [];
  if (!input.offsetDisclosed.trim()) notDisclosed.push("offset");
  if (!input.waiverDisclosed.trim()) notDisclosed.push("waiver");
  const base: TieOutResult = {
    problems, verdict: null, wording: null, expected: null, filed: null, difference: null, tolerance: null,
    impliedBasis: null, enteredBasis: null, basisDifference: null, basisDifferencePct: null, quantifiedQuestion: null,
    notDisclosed, unseen: GP_ONLY_FACTS, navSplitVerdict: null, navLabels: [],
    navWarnings: [], navAssumptions: [], crossingWarning: null, flowBand: null,
    draftQuestion: gpFactsQuestion(input.fundName, periodLabel(input.periodStart, input.periodEnd)),
  };
  const start = parseYmd(input.periodStart), end = parseYmd(input.periodEnd);
  if (!start || !end || cmpYmd(end, start) < 0) add("period", "Period start and end must be real dates, end after start.");
  const rate = money(input.annualRate);
  if (!rate || cmpRat(rate, ZERO) <= 0 || cmpRat(rate, parseDecimal("0.1")!) > 0) add("rate", "Annual rate is missing or implausible. Enter 1.5% as 0.015.");
  const basisAmt = money(input.basisAmount);
  if (!basisAmt || cmpRat(basisAmt, ZERO) <= 0) add("basis_amount", "Not known: basis amount from the accounts is missing. Blank is never treated as zero.");
  if (!input.basisDocument.trim() || !input.basisPage.trim()) add("basis_source", "Basis amount needs a source document and page.");
  const filed = money(input.filedFee);
  if (!filed) add("filed_fee", "Not known: filed/audited management fee is missing. Blank is never treated as zero.");
  if (!input.feeDocument.trim() || !input.feePage.trim()) add("fee_source", "Filed fee needs a source document and page.");
  const commitments = money(input.totalCommitments);
  if (input.basis === "INVESTED_CAPITAL" && basisAmt && commitments && cmpRat(basisAmt, commitments) > 0) {
    add("basis_scope", "Basis amount is above total commitments — this looks like the whole fund's cost entered against a smaller commitment total (fund-vs-share mix-up). No verdict is shown.");
  }
  let rateAfter: Rat | null = null;
  if (input.stepDownDate.trim()) {
    if (!parseYmd(input.stepDownDate)) add("step_down", "Step-down date must be a real date written YYYY-MM-DD.");
    rateAfter = money(input.rateAfter);
    if (!rateAfter || cmpRat(rateAfter, ZERO) <= 0) add("rate_after", "Rate after the step-down is missing. Enter 0.75% as 0.0075.");
  }
  for (const [id, label, v] of [["offset", "Offset disclosed", input.offsetDisclosed], ["waiver", "Waiver disclosed", input.waiverDisclosed]] as const) {
    if (v.trim() && (!money(v) || cmpRat(money(v)!, ZERO) < 0)) add(id, `${label} must be an amount at or above zero, or blank for not disclosed.`);
  }
  if (problems.length > 0 || !rate || !basisAmt || !filed) return base;

  const fraction = input.periodFraction === "YEAR" ? parseDecimal("1")! : divRat(parseDecimal("1")!, parseDecimal("4")!);
  let expected = mulRat(mulRat(basisAmt, rate), fraction);
  let navExtra: Partial<TieOutResult> = {};
  let effectiveBasis = basisAmt;
  if (input.basis === "NAV") {
    const lag = input.valuationLagDays.trim() ? Number(input.valuationLagDays) : null;
    if (lag !== null && (!Number.isInteger(lag) || lag < 0)) add("nav_lag", "Valuation lag must be whole days at or above zero.");
    if (input.fxRate.trim() && !input.fxDate.trim()) add("fx_date", "FX conversion needs the rate date (spot vs average is an assumption).");
    const nav = computeNavBasis({
      variant: input.navVariant, annualRate: rate, periodFraction: fraction,
      navCurrent: basisAmt, navPrior: money(input.navPriorAmount),
      commitments, definition: {
        feeTiming: input.navFeeTiming, cash: input.navCash, leverage: input.navLeverage,
        undrawnCommitments: input.navUndrawn, unrealisedGains: input.navUnrealisedGains,
        subscriptionLineDebt: input.navSubLine,
      },
      scope: input.navScope, lpCommitment: money(input.lpCommitment),
      fundCommitments: commitments, valuationLagDays: lag,
      trueUpExpected: input.trueUpExpected === "YES",
      netFlows: money(input.netFlows), fxRate: money(input.fxRate),
      vintage: input.navVintage,
    });
    nav.problems.forEach((m, i) => add(`nav_${i}`, m));
    if (problems.length > 0 || !nav.fee || !nav.basis) return { ...base, problems };
    expected = nav.fee; effectiveBasis = nav.basis;
    navExtra = {
      navSplitVerdict: nav.splitVerdict, navLabels: nav.labels,
      navWarnings: nav.warnings, navAssumptions: nav.assumptions,
      crossingWarning: nav.crossingWarning,
      flowBand: nav.flowBand ? formatCents(ratToCents(nav.flowBand)) : null,
    };
  }
  const totalDays = days(input.periodStart, input.periodEnd);
  if (input.basis !== "NAV" && input.stepDownDate.trim() && rateAfter && totalDays) {
    const sd = parseYmd(input.stepDownDate)!;
    if (cmpYmd(sd, start!) > 0 && cmpYmd(sd, end!) <= 0) {
      const before = days(input.periodStart, input.stepDownDate)! - 1;
      const shareBefore = divRat(parseDecimal(String(before))!, parseDecimal(String(totalDays))!);
      const shareAfter = subRat(parseDecimal("1")!, shareBefore);
      expected = mulRat(mulRat(basisAmt, fraction), addRat(mulRat(rate, shareBefore), mulRat(rateAfter, shareAfter)));
    } else if (cmpYmd(sd, start!) <= 0) {
      expected = mulRat(mulRat(basisAmt, rateAfter), fraction);
    }
  }
  const offset = money(input.offsetDisclosed) ?? ZERO;
  const waiver = money(input.waiverDisclosed) ?? ZERO;
  const grossExpected = expected;
  expected = subRat(subRat(expected, offset), waiver);
  // Back-solve: effective factor (incl. step-down blend) = gross / basis.
  // Implied basis = (filed + disclosed offset + waiver) / factor.
  const factor = divRat(grossExpected, effectiveBasis);
  const impliedBasis = divRat(addRat(addRat(filed, offset), waiver), factor);
  const basisDiff = subRat(impliedBasis, effectiveBasis);
  const basisDiffPct = mulRat(divRat(basisDiff, effectiveBasis), parseDecimal("100")!);

  const unit = money(input.roundingUnit) ?? parseDecimal("1000")!;
  const tolerance = divRat(unit, parseDecimal("2")!);
  const diff = subRat(filed, expected);
  const absDiff = cmpRat(diff, ZERO) < 0 ? subRat(ZERO, diff) : diff;
  const fmt = (r: Rat) => formatCents(ratToCents(r));
  let verdict: TieOutVerdict; let wording: string;
  if (cmpRat(absDiff, tolerance) <= 0) {
    verdict = "MATCH";
    wording = `Arithmetic matches within filing rounding (±${fmt(tolerance)}).`;
  } else {
    const pct = money(input.nearTiePct);
    const nearLimit = pct && cmpRat(filed, ZERO) !== 0
      ? mulRat(cmpRat(filed, ZERO) < 0 ? subRat(ZERO, filed) : filed, divRat(pct, parseDecimal("100")!)) : null;
    const flowLimit = navExtra.flowBand ? money(navExtra.flowBand) : null;
    if ((nearLimit && cmpRat(absDiff, nearLimit) <= 0) || (flowLimit && cmpRat(absDiff, addRat(tolerance, flowLimit)) <= 0)) {
      verdict = "NEAR_TIE";
      wording = input.basis === "NAV" ? `Near-tie — not exact. NAV fees with flows, lag or undisclosed adjustments do not reproduce to the cent from period-end NAV.` : `Near-tie within ${input.nearTiePct.trim()}% — not exact. The basis in the accounts is an average Caliper cannot reproduce from period-end figures.`;
    } else {
      verdict = "MISMATCH";
      wording = `Arithmetic does not match. Difference ${fmt(diff)}, beyond filing rounding (±${fmt(tolerance)}). Cause not identified.`;
    }
  }
  const quantifiedQuestion =
    `Our recalculation implies a fee basis of ${fmt(impliedBasis)} ${input.currency} for ${periodLabel(input.periodStart, input.periodEnd)}, ` +
    `against ${fmt(effectiveBasis)} ${input.currency} disclosed (${input.basisDocument}, p.${input.basisPage}) — a difference of ${fmt(basisDiff)} (${fmtPct4(basisDiffPct)}%). ` +
    `Please confirm the component that explains this difference, or the correct basis.`;
  return {
    ...base, ...navExtra, verdict, wording, expected: fmt(expected), filed: fmt(filed), difference: fmt(diff), tolerance: fmt(tolerance),
    impliedBasis: fmt(impliedBasis), enteredBasis: fmt(effectiveBasis),
    basisDifference: fmt(basisDiff), basisDifferencePct: fmtPct4(basisDiffPct), quantifiedQuestion,
  };
}
export function tieOutWorkpaper(input: TieOutInput, r: TieOutResult): string {
  const lines = [
    `Tie out fund total — ${input.fundName || "Unnamed fund"} — ${periodLabel(input.periodStart, input.periodEnd)}`,
    `Basis: ${input.basis} ${input.basisAmount} (${input.basisDocument}, p.${input.basisPage})`,
    `Annual rate: ${input.annualRate}${input.stepDownDate ? `, step-down ${input.stepDownDate} to ${input.rateAfter}` : ""}`,
    `Filed fee: ${input.filedFee} (${input.feeDocument}, p.${input.feePage}), rounding unit ${input.roundingUnit}`,
    `Expected: ${r.expected ?? "Not known"}  Filed: ${r.filed ?? "Not known"}  Difference: ${r.difference ?? "Not known"}  Tolerance: ±${r.tolerance ?? "Not known"}`,
    r.wording ?? "No verdict — problems must be resolved first.",
    ...(r.navSplitVerdict ? [r.navSplitVerdict, ...r.navLabels, ...r.navAssumptions, ...r.navWarnings, ...(r.crossingWarning ? [r.crossingWarning] : []), ...(r.flowBand ? [`Evergreen flow band: ±${r.flowBand}.`] : [])] : []),
    ...(r.impliedBasis ? [`Implied basis (back-solved from filed fee): ${r.impliedBasis} vs entered ${r.enteredBasis}; difference ${r.basisDifference} (${r.basisDifferencePct}%).`] : []),
    "",
    "Arithmetic checked. Facts only the GP knows — not verified",
    ...GP_ONLY_FACTS.map((f) => `- ${f}`),
    ...(r.notDisclosed.length ? [`Not disclosed in the accounts you entered: ${r.notDisclosed.join(", ")}. Blank was treated as not disclosed, never as zero.`] : []),
    "",
    ...(r.quantifiedQuestion ? [r.quantifiedQuestion, ""] : []),
    r.draftQuestion,
    "",
    "Recorded approval, identity not verified. Inputs, sources and engine version are in the fund file history.",
  ];
  return lines.join("\n");
}
