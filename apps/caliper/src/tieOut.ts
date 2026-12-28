/** Fund-level tie-out: audited accounts + fee clause -> fund total. Arithmetic only. */
import { addRat, cmpRat, divRat, formatCents, mulRat, parseDecimal, parseYmd, cmpYmd, ratToCents, subRat, ZERO, type Rat } from "@caliper/engine";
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
}
export const EMPTY_TIE_OUT: TieOutInput = {
  fundName: "", currency: "USD", periodStart: "", periodEnd: "", basis: "INVESTED_CAPITAL",
  annualRate: "", stepDownDate: "", rateAfter: "", basisAmount: "", basisDocument: "", basisPage: "",
  totalCommitments: "", filedFee: "", feeDocument: "", feePage: "", roundingUnit: "1000",
  offsetDisclosed: "", waiverDisclosed: "", nearTiePct: "", periodFraction: "QUARTER",
};
export type TieOutVerdict = "MATCH" | "MISMATCH" | "NEAR_TIE";
export interface TieOutResult {
  problems: Problem[]; verdict: TieOutVerdict | null; wording: string | null;
  expected: string | null; filed: string | null; difference: string | null; tolerance: string | null;
  notDisclosed: string[]; unseen: readonly string[]; draftQuestion: string;
}
const money = (s: string): Rat | null => (s.trim() ? parseDecimal(s.trim()) : null);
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
    notDisclosed, unseen: GP_ONLY_FACTS,
    draftQuestion: gpFactsQuestion(input.fundName, periodLabel(input.periodStart, input.periodEnd)),
  };
  if (input.basis === "NAV") add("basis", "Not modelled: NAV basis is not supported until step-7 evidence. No number is shown.");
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
  const totalDays = days(input.periodStart, input.periodEnd);
  if (input.stepDownDate.trim() && rateAfter && totalDays) {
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
  expected = subRat(subRat(expected, offset), waiver);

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
    if (nearLimit && cmpRat(absDiff, nearLimit) <= 0) {
      verdict = "NEAR_TIE";
      wording = `Near-tie within ${input.nearTiePct.trim()}% — not exact. The basis in the accounts is an average Caliper cannot reproduce from period-end figures.`;
    } else {
      verdict = "MISMATCH";
      wording = `Arithmetic does not match. Difference ${fmt(diff)}, beyond filing rounding (±${fmt(tolerance)}). Cause not identified.`;
    }
  }
  return { ...base, verdict, wording, expected: fmt(expected), filed: fmt(filed), difference: fmt(diff), tolerance: fmt(tolerance) };
}
export function tieOutWorkpaper(input: TieOutInput, r: TieOutResult): string {
  const lines = [
    `Tie out fund total — ${input.fundName || "Unnamed fund"} — ${periodLabel(input.periodStart, input.periodEnd)}`,
    `Basis: ${input.basis} ${input.basisAmount} (${input.basisDocument}, p.${input.basisPage})`,
    `Annual rate: ${input.annualRate}${input.stepDownDate ? `, step-down ${input.stepDownDate} to ${input.rateAfter}` : ""}`,
    `Filed fee: ${input.filedFee} (${input.feeDocument}, p.${input.feePage}), rounding unit ${input.roundingUnit}`,
    `Expected: ${r.expected ?? "Not known"}  Filed: ${r.filed ?? "Not known"}  Difference: ${r.difference ?? "Not known"}  Tolerance: ±${r.tolerance ?? "Not known"}`,
    r.wording ?? "No verdict — problems must be resolved first.",
    "",
    "Arithmetic checked. Facts only the GP knows — not verified",
    ...GP_ONLY_FACTS.map((f) => `- ${f}`),
    ...(r.notDisclosed.length ? [`Not disclosed in the accounts you entered: ${r.notDisclosed.join(", ")}. Blank was treated as not disclosed, never as zero.`] : []),
    "",
    r.draftQuestion,
    "",
    "Recorded approval, identity not verified. Inputs, sources and engine version are in the fund file history.",
  ];
  return lines.join("\n");
}
