/** Fund-level tie-out: audited accounts + fee clause -> fund total. Arithmetic only. */
import { addRat, centsToRat, cmpRat, dayCount, divRat, formatCents, mulRat, nextDay, parseDecimal, parseYmd, cmpYmd, ratToCents, subRat, ZERO, type Rat } from "@caliper/engine";
import { GP_ONLY_CAVEAT_SENTENCE } from "./caveat.ts";
import { record, type FundWorkspaceFile, type TieOutRecord } from "./ledger.ts";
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
  billingTiming: "" | "IN_ARREARS" | "IN_ADVANCE" | "NOT_SURE";
  stepDownPeriodRule?: "" | "SPLIT_BY_DAYS" | "OPENING_WHOLE_PERIOD" | "OTHER" | "NOT_SURE";
  nearTiePct: string; // e.g. "2" for average-basis funds, blank = none
  periodFraction: "QUARTER" | "YEAR";
}
export const EMPTY_TIE_OUT: TieOutInput = {
  fundName: "", currency: "USD", periodStart: "", periodEnd: "", basis: "INVESTED_CAPITAL",
  annualRate: "", stepDownDate: "", rateAfter: "", basisAmount: "", basisDocument: "", basisPage: "",
  totalCommitments: "", filedFee: "", feeDocument: "", feePage: "", roundingUnit: "1000",
  offsetDisclosed: "", waiverDisclosed: "", billingTiming: "", stepDownPeriodRule: "", nearTiePct: "", periodFraction: "QUARTER",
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
export function tieOut(input: TieOutInput): TieOutResult {
  const problems: Problem[] = [];
  const add = (id: string, message: string) => problems.push({ id, message });
  const notDisclosed: string[] = [];
  if (!input.offsetDisclosed.trim()) notDisclosed.push("offset");
  if (!input.waiverDisclosed.trim()) notDisclosed.push("waiver");
  const base: TieOutResult = {
    problems, verdict: null, wording: null, expected: null, filed: null, difference: null, tolerance: null,
    impliedBasis: null, enteredBasis: null, basisDifference: null, basisDifferencePct: null, quantifiedQuestion: null,
    notDisclosed, unseen: GP_ONLY_FACTS,
    draftQuestion: gpFactsQuestion(input.fundName, periodLabel(input.periodStart, input.periodEnd)),
  };
  if (input.basis === "NAV") {
    // NAV verdict path removed until the core is right: NAV is GP-valued and
    // definition-dependent, and a point/average snapshot cannot reproduce a
    // flow-adjusted fee. No number, no verdict.
    add("nav_not_evaluated", "NOT_EVALUATED: a NAV fee basis is not modelled. No verdict is shown for NAV-basis fees.");
    return base;
  }
  const start = parseYmd(input.periodStart), end = parseYmd(input.periodEnd);
  if (!start || !end || cmpYmd(end, start) < 0) add("period", "Period start and end must be real dates, end after start.");
  if (!input.billingTiming) {
    add("billing_timing", "Not answered: is the fee billed after the period (in arrears) or before it (in advance)?");
  } else if (input.billingTiming === "NOT_SURE") {
    add("billing_timing", "Not known: you are not sure whether the fee is billed in advance or in arrears. No verdict is shown.");
  }
  const sdRule = input.stepDownPeriodRule ?? "";
  if (sdRule === "OTHER") {
    add("step_down_period_rule", "Not modelled: another step-down period rule is not modelled. No verdict is shown.");
  } else if (sdRule === "NOT_SURE") {
    add("step_down_period_rule", "Not known: you are not sure how the agreement charges a period containing a step-down. No verdict is shown.");
  }
  // Blank offset/waiver is not disclosed, never zero: without an explicit
  // disclosed amount (0 only when the accounts disclose none) there is
  // no verdict and no number.
  if (!input.offsetDisclosed.trim()) {
    add("offset_not_disclosed", "Not known: offset disclosed is blank. Blank is never treated as zero — enter the disclosed offset as an actual amount (not $000), or 0 only if the accounts disclose no offset.");
  }
  if (!input.waiverDisclosed.trim()) {
    add("waiver_not_disclosed", "Not known: waiver disclosed is blank. Blank is never treated as zero — enter the disclosed waiver as an actual amount (not $000), or 0 only if the accounts disclose no waiver.");
  }
  const rate = money(input.annualRate);
  if (!rate || cmpRat(rate, ZERO) <= 0 || cmpRat(rate, parseDecimal("0.1")!) > 0) add("rate", "Annual rate is missing, above 10% a year, or a percent trap. Rates are stored as decimals: 1.5% is 0.015, never 1.5.");
  const basisAmt = money(input.basisAmount);
  if (!basisAmt || cmpRat(basisAmt, ZERO) <= 0) add("basis_amount", "Not known: basis amount from the accounts is missing. Blank is never treated as zero.");
  if (!input.basisDocument.trim() || !input.basisPage.trim()) add("basis_source", "Basis amount needs a source document and page.");
  // Filed fee is entered AS PRINTED and scaled by its rounding unit:
  // 310 in $000 is $310,000, never $310.
  const unitRaw = input.roundingUnit.trim();
  const unit = ["1", "1000", "1000000"].includes(unitRaw) ? parseDecimal(unitRaw)! : null;
  if (!unit) add("rounding_unit", "Rounding unit must be $, $000 or $m — it scales the filed fee as printed.");
  const filedPrinted = money(input.filedFee);
  if (!filedPrinted) add("filed_fee", "Not known: filed/audited management fee is missing. Blank is never treated as zero.");
  const filed = filedPrinted && unit ? mulRat(filedPrinted, unit) : null;
  if (!input.feeDocument.trim() || !input.feePage.trim()) add("fee_source", "Filed fee needs a source document and page.");
  const commitments = money(input.totalCommitments);
  if (input.basis === "INVESTED_CAPITAL" && basisAmt && commitments && cmpRat(basisAmt, commitments) > 0) {
    add("basis_scope", "Basis amount is above total commitments — this looks like the whole fund's cost entered against a smaller commitment total (fund-vs-share mix-up). No verdict is shown.");
  }
  let rateAfter: Rat | null = null;
  if (input.stepDownDate.trim()) {
    if (!parseYmd(input.stepDownDate)) add("step_down", "Step-down date must be a real date written YYYY-MM-DD.");
    rateAfter = money(input.rateAfter);
    if (!rateAfter || cmpRat(rateAfter, ZERO) <= 0 || cmpRat(rateAfter, parseDecimal("0.1")!) > 0) add("rate_after", "Rate after the step-down is missing, above 10% a year, or a percent trap. Rates are stored as decimals: 0.75% is 0.0075, never 0.75.");
  }
  if (input.nearTiePct.trim()) {
    const pct = money(input.nearTiePct);
    if (!pct || cmpRat(pct, ZERO) < 0 || cmpRat(pct, parseDecimal("10")!) > 0) {
      add("near_tie_pct", "Near-tie tolerance must be a percent between 0% and 10%, e.g. 2 for 2%. A wider band would call a wrong fee right.");
    }
  }
  for (const [id, label, v] of [["offset", "Offset disclosed", input.offsetDisclosed], ["waiver", "Waiver disclosed", input.waiverDisclosed]] as const) {
    if (v.trim() && (!money(v) || cmpRat(money(v)!, ZERO) < 0)) add(id, `${label} must be an actual amount at or above zero (not $000), or 0 if none is disclosed.`);
  }
  // $000 scale trap: a period fee above the whole basis amount is impossible
  // at any rate up to the 10%/yr cap. It almost always means the filed fee
  // was entered unscaled and then multiplied by its rounding unit.
  if (filed && basisAmt && cmpRat(filed, basisAmt) > 0) {
    add("filed_fee_scale", "Filed fee after scaling is more than the whole basis amount — check the rounding unit. A fee printed in $000 is entered as printed (310 means $310,000); an actual amount needs the $1 unit. No verdict is shown.");
  }
  if (problems.length > 0 || !rate || !basisAmt || !filed || !unit) return base;

  const conv = input.periodFraction === "YEAR" ? "ACT/ACT" : "QUARTERLY_1_4";
  const effectiveBasis = basisAmt;
  const sd = input.stepDownDate.trim() ? parseYmd(input.stepDownDate) : null;
  const hasMidPeriodStepDown =
    sd !== null && rateAfter !== null && cmpYmd(start!, sd) <= 0 && cmpYmd(sd, end!) < 0;
  if (input.billingTiming === "IN_ADVANCE" && hasMidPeriodStepDown && !sdRule) {
    add("step_down_period_rule", "Not answered: how does the agreement charge a period billed in advance that contains a step-down?");
    return { ...base, problems };
  }
  const isPostStepDown = sd !== null && rateAfter !== null && cmpYmd(start!, sd) > 0;
  const isSplit = hasMidPeriodStepDown && sdRule !== "OPENING_WHOLE_PERIOD";
  // Exact factor matches the engine's inclusive-start / inclusive-step-down-end
  // day split; segment cent rounding matches computePeriodFees to the cent.
  let factor: Rat;
  let grossExpectedCents: bigint;
  if (isSplit && sd !== null && rateAfter !== null) {
    const f1 = dayCount(start!, sd, conv);
    const f2 = dayCount(nextDay(sd), end!, conv);
    const g1 = mulRat(mulRat(basisAmt, rate), f1.fraction);
    const g2 = mulRat(mulRat(basisAmt, rateAfter), f2.fraction);
    factor = addRat(mulRat(rate, f1.fraction), mulRat(rateAfter, f2.fraction));
    grossExpectedCents = ratToCents(g1) + ratToCents(g2);
  } else {
    const f = dayCount(start!, end!, conv);
    const activeRate = isPostStepDown && rateAfter !== null ? rateAfter : rate;
    factor = mulRat(activeRate, f.fraction);
    grossExpectedCents = ratToCents(mulRat(basisAmt, factor));
  }
  const grossExpected = centsToRat(grossExpectedCents);
  // Blanks were refused above, so these are disclosed amounts, never zeros by default.
  const offset = money(input.offsetDisclosed)!;
  const waiver = money(input.waiverDisclosed)!;
  if (cmpRat(addRat(offset, waiver), grossExpected) > 0) {
    add(
      "offset_exceeds_gross",
      "Disclosed offset plus waiver is more than the gross fee. That is a $000 scale mix-up (enter actual amounts, not $000 figures) or an excess credit carried forward, which the tie-out does not model. No verdict is shown.",
    );
    return { ...base, problems };
  }
  const expected = subRat(subRat(grossExpected, offset), waiver);
  // Back-solve: effective factor (incl. step-down blend) computed from engine dayCount.
  // Implied basis = (filed + disclosed offset + waiver) / factor.
  const impliedBasis = divRat(addRat(addRat(filed, offset), waiver), factor);
  const basisDiff = subRat(impliedBasis, effectiveBasis);
  const basisDiffPct = mulRat(divRat(basisDiff, effectiveBasis), parseDecimal("100")!);

  const tolerance = divRat(unit, parseDecimal("2")!);
  const diff = subRat(filed, expected);
  const absDiff = cmpRat(diff, ZERO) < 0 ? subRat(ZERO, diff) : diff;
  const fmt = (r: Rat) => formatCents(ratToCents(r));
  let verdict: TieOutVerdict; let wording: string;
  const absExpected = cmpRat(expected, ZERO) < 0 ? subRat(ZERO, expected) : expected;
  // $000/$m rounding must not swallow a wrong fee: if half the rounding
  // unit is more than 1% of the expected fee, "within rounding" is too
  // coarse to call a match.
  const coarseRounding =
    cmpRat(tolerance, mulRat(absExpected, parseDecimal("0.01")!)) > 0;
  if (cmpRat(absDiff, tolerance) <= 0 && coarseRounding) {
    verdict = "NEAR_TIE";
    wording = `Within filing rounding (±${fmt(tolerance)}), but that rounding is too coarse to call this a match — it is more than 1% of the expected fee, so a wrong fee could hide inside it. Not exact.`;
  } else if (cmpRat(absDiff, tolerance) <= 0) {
    verdict = "MATCH";
    wording = `Arithmetic matches within filing rounding (±${fmt(tolerance)}).`;
  } else {
    const pct = money(input.nearTiePct);
    const nearLimit = pct && cmpRat(filed, ZERO) !== 0
      ? mulRat(cmpRat(filed, ZERO) < 0 ? subRat(ZERO, filed) : filed, divRat(pct, parseDecimal("100")!)) : null;
    if (nearLimit && cmpRat(absDiff, nearLimit) <= 0) {
      verdict = "NEAR_TIE";
      wording = `Near-tie within ${input.nearTiePct.trim()}% — not exact. The basis in the accounts is an average Caliper cannot reproduce from period-end figures.`;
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
    ...base, verdict, wording, expected: fmt(expected), filed: fmt(filed), difference: fmt(diff), tolerance: fmt(tolerance),
    impliedBasis: fmt(impliedBasis), enteredBasis: fmt(effectiveBasis),
    basisDifference: fmt(basisDiff), basisDifferencePct: fmtPct4(basisDiffPct), quantifiedQuestion,
  };
}
export function tieOutWorkpaper(
  input: TieOutInput,
  r: TieOutResult,
  saved: { savedBy: string; savedAt: string } | null = null,
): string {
  const lines = [
    `Tie out fund total — ${input.fundName || "Unnamed fund"} — ${periodLabel(input.periodStart, input.periodEnd)}`,
    `Basis: ${input.basis} ${input.basisAmount} (${input.basisDocument}, p.${input.basisPage})`,
    `Annual rate: ${input.annualRate}${input.stepDownDate ? `, step-down ${input.stepDownDate} to ${input.rateAfter}` : ""}`,
    `Filed fee as printed: ${input.filedFee} x rounding unit ${input.roundingUnit} = ${r.filed ?? "Not known"} (${input.feeDocument}, p.${input.feePage})`,
    `Expected: ${r.expected ?? "Not known"}  Filed: ${r.filed ?? "Not known"}  Difference: ${r.difference ?? "Not known"}  Tolerance: ±${r.tolerance ?? "Not known"}`,
    r.wording ?? "No verdict — problems must be resolved first.",
    ...(r.impliedBasis ? [`Implied basis (back-solved from filed fee): ${r.impliedBasis} vs entered ${r.enteredBasis}; difference ${r.basisDifference} (${r.basisDifferencePct}%).`] : []),
    "",
    GP_ONLY_CAVEAT_SENTENCE,
    ...GP_ONLY_FACTS.map((f) => `- ${f}`),
    ...(r.notDisclosed.length ? [`Not disclosed in the accounts you entered: ${r.notDisclosed.join(", ")}. Blank is not disclosed, never zero, so no verdict is shown until a disclosed amount (or disclosed 0) is entered.`] : []),
    "",
    ...(r.quantifiedQuestion ? [r.quantifiedQuestion, ""] : []),
    r.draftQuestion,
    "",
    saved
      ? `Saved in the fund file history by ${saved.savedBy} at ${saved.savedAt} (name typed, not proven), with these inputs and this result.`
      : "NOT saved in the fund file yet: these inputs and this result exist only on this screen. Save the tie-out to put them in the fund file history. Recorded approval, identity not verified.",
  ];
  return lines.join("\n");
}

/** Prefill tie-out from the loaded fund. Filed fee is never invented. */
export function tieOutPrefill(fund: {
  fundName: string; currency: string; periodStart: string; periodEnd: string;
  basis: string; annualRate: string; stepDownDate: string | null; rateAfter: string;
  totalCommitments: string; billingTiming?: TieOutInput["billingTiming"];
  stepDownPeriodRule?: TieOutInput["stepDownPeriodRule"];
}): TieOutInput {
  const basis: TieOutBasis =
    fund.basis === "COMMITTED_CAPITAL" ? "COMMITTED_CAPITAL"
    : fund.basis === "NAV" ? "NAV" : "INVESTED_CAPITAL";
  return {
    ...EMPTY_TIE_OUT,
    fundName: fund.fundName, currency: fund.currency || "USD",
    periodStart: fund.periodStart, periodEnd: fund.periodEnd, basis,
    annualRate: fund.annualRate, stepDownDate: fund.stepDownDate ?? "",
    rateAfter: fund.stepDownDate ? fund.rateAfter : "",
    totalCommitments: fund.totalCommitments,
    billingTiming: fund.billingTiming ?? "",
    stepDownPeriodRule: fund.stepDownPeriodRule ?? "",
    basisAmount: basis === "COMMITTED_CAPITAL" ? fund.totalCommitments : "",
  };
}

/** Builds the tie-out record to store in the fund file (inputs + result +
 * the exact workpaper text that print/audit exports reproduce). */
export function makeTieOutRecord(
  ws: FundWorkspaceFile,
  savedBy: string,
  termsVersion: number,
  input: TieOutInput,
  savedAt = new Date().toISOString(),
): TieOutRecord {
  const result = tieOut(input);
  return {
    version: Math.max(0, ...(ws.tieOuts ?? []).map((t) => t.version)) + 1,
    savedAt,
    savedBy,
    termsVersion,
    input: structuredClone(input),
    result,
    workpaper: tieOutWorkpaper(input, result, { savedBy, savedAt }),
  };
}

export function tieOutSummary(rec: TieOutRecord): string {
  const r = rec.result;
  return (
    `tie-out v${rec.version} (terms v${rec.termsVersion}): ${r.verdict ?? "no verdict"}, ` +
    `expected ${r.expected ?? "not known"}, filed ${r.filed ?? "not known"}, ` +
    `difference ${r.difference ?? "not known"} ${rec.input.currency}`
  );
}

/** Saves a tie-out into the fund file and its history log. */
export async function recordTieOut(
  ws: FundWorkspaceFile,
  savedBy: string,
  termsVersion: number,
  input: TieOutInput,
  savedAt = new Date().toISOString(),
): Promise<FundWorkspaceFile> {
  const rec = makeTieOutRecord(ws, savedBy, termsVersion, input, savedAt);
  const prior = (ws.tieOuts ?? []).filter((t) => t.termsVersion === termsVersion);
  return record(
    { ...ws, tieOuts: [...(ws.tieOuts ?? []), rec] },
    savedBy,
    "SAVE_TIE_OUT",
    prior.length > 0 ? tieOutSummary(prior[prior.length - 1]!) : "no tie-out saved",
    tieOutSummary(rec),
  );
}
