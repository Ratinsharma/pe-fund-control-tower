/** NAV fee basis (plan v6 step 7, evidence gate passed 6/10).
 * NAV is GP-valued and definition-dependent: unknown definition = no verdict.
 * Arithmetic only — valuation is never verified here. Exact rational, no float.
 */
import { addRat, cmpRat, divRat, mulRat, subRat, ONE, ZERO, type Rat } from "./rational.ts";

export type NavVariant = "POINT_IN_TIME" | "AVERAGE_TWO_QUARTER_ENDS" | "LESSER_OF_NAV_COMMITMENTS" | "GREATER_OF_NAV_COMMITMENTS";
export type NavFeeTiming = "PRE_FEE" | "POST_FEE" | "UNKNOWN";
export type NavInclusion = "INCLUDED" | "EXCLUDED" | "UNKNOWN";
export interface NavDefinition {
  feeTiming: NavFeeTiming; // circularity: is entered NAV before or after this fee?
  cash: NavInclusion; leverage: NavInclusion; undrawnCommitments: NavInclusion;
  unrealisedGains: NavInclusion; subscriptionLineDebt: NavInclusion;
}
export type NavScope = "FUND" | "LP" | "UNKNOWN";
export type NavVintage = "ESTIMATED" | "AUDITED" | "RESTATED" | "UNKNOWN";
export interface NavBasisInput {
  variant: NavVariant; annualRate: Rat; periodFraction: Rat; // 1/4 quarter, 1 year
  navCurrent: Rat; navPrior?: Rat | null; commitments?: Rat | null;
  definition: NavDefinition; scope: NavScope;
  lpCommitment?: Rat | null; fundCommitments?: Rat | null;
  valuationLagDays?: number | null; trueUpExpected?: boolean;
  netFlows?: Rat | null; // evergreen subs-redemptions in period (signed)
  fxRate?: Rat | null; // reporting per 1 fund-currency unit; null = same currency
  vintage: NavVintage;
}
export interface NavBasisResult {
  problems: string[]; warnings: string[]; assumptions: string[];
  /** Effective basis the fee is charged on (post circularity/cap), fund currency. */
  basis: Rat | null; fee: Rat | null; // fee in reporting currency if fxRate given
  /** ± fee uncertainty from evergreen flows: flows could have been present all period or none. */
  flowBand: Rat | null;
  crossingWarning: string | null;
  labels: string[]; // lag / true-up / vintage labels for the workpaper
  splitVerdict: string; // always: valuation not verified
}
export const NAV_SPLIT_VERDICT =
  "Arithmetic checked against the entered NAV definition. Valuation not verified — NAV is GP-valued; marks, lag and undisclosed adjustments are facts only the GP knows.";

const DEFINITION_LABELS: [keyof NavDefinition, string][] = [
  ["feeTiming", "pre-fee or post-fee NAV"], ["cash", "cash included or excluded"],
  ["leverage", "leverage gross-up included or excluded"],
  ["undrawnCommitments", "undrawn commitments added or not"],
  ["unrealisedGains", "unrealised gains included or excluded"],
  ["subscriptionLineDebt", "subscription-line debt included or excluded"],
];

export function computeNavBasis(input: NavBasisInput): NavBasisResult {
  const problems: string[] = []; const warnings: string[] = [];
  const assumptions: string[] = []; const labels: string[] = [];
  const a = mulRat(input.annualRate, input.periodFraction); // period rate
  for (const [key, label] of DEFINITION_LABELS) {
    if (input.definition[key] === "UNKNOWN")
      problems.push(`NAV definition unknown: ${label}. No verdict — each definition is a different basis.`);
  }
  if (input.scope === "UNKNOWN")
    problems.push("NAV scope unknown: whole-fund NAV or this LP's capital-account NAV? No verdict (fund-vs-share).");
  if (cmpRat(input.navCurrent, ZERO) <= 0) problems.push("NAV must be above zero.");
  if (cmpRat(a, ZERO) <= 0 || cmpRat(a, ONE) >= 0) problems.push("Period rate must be between 0 and 100%.");
  let rawNav = input.navCurrent;
  if (input.variant === "AVERAGE_TWO_QUARTER_ENDS") {
    if (!input.navPrior || cmpRat(input.navPrior, ZERO) <= 0)
      problems.push("Average of two quarter-ends needs the prior quarter-end NAV.");
    else rawNav = divRat(addRat(input.navCurrent, input.navPrior), { n: 2n, d: 1n });
  }
  const cap = input.variant === "LESSER_OF_NAV_COMMITMENTS" || input.variant === "GREATER_OF_NAV_COMMITMENTS";
  if (cap && (!input.commitments || cmpRat(input.commitments, ZERO) <= 0))
    problems.push("Lesser/greater-of needs total commitments.");
  // Scope guard: LP NAV cannot exceed the whole fund; LP NAV far above own
  // commitment early is the classic whole-fund-entered-as-share mistake.
  if (input.scope === "LP" && input.fundCommitments && cmpRat(rawNav, input.fundCommitments) > 0)
    problems.push("LP NAV is above total fund commitments — this looks like whole-fund NAV entered as one LP's share. No verdict.");
  if (input.scope === "LP" && input.lpCommitment && cmpRat(rawNav, mulRat(input.lpCommitment, { n: 2n, d: 1n })) > 0)
    warnings.push("LP NAV is more than twice the LP commitment — confirm this is the LP share, not whole-fund NAV (gains can explain it, mix-up is likelier).");
  if (input.vintage === "UNKNOWN") problems.push("NAV vintage unknown: estimated, audited or restated? No verdict.");
  else labels.push(`NAV vintage: ${input.vintage.toLowerCase()}${input.vintage === "RESTATED" ? " (supersedes earlier estimate; fee may have been billed on the estimate)" : ""}.`);
  if (input.valuationLagDays != null && input.valuationLagDays > 0) {
    labels.push(`Valuation lag: NAV as of ${input.valuationLagDays} days before period end.`);
    if (input.trueUpExpected) labels.push("True-up expected when final NAV lands — a later correction is not by itself a systematic bias.");
    else warnings.push("Lagged NAV with no true-up stated — fee is charged on stale marks.");
  }
  if (input.fxRate && cmpRat(input.fxRate, ZERO) <= 0) problems.push("FX rate must be above zero.");

  const base: NavBasisResult = {
    problems, warnings, assumptions, basis: null, fee: null, flowBand: null,
    crossingWarning: null, labels, splitVerdict: NAV_SPLIT_VERDICT,
  };
  if (problems.length) return base;

  // Circularity: POST_FEE entered NAV is after deducting this fee, so
  // gross basis B satisfies B = NAV + a*B  =>  B = NAV/(1-a), fee = a*B.
  // With a cap, solve each branch and keep the consistent one.
  const post = input.definition.feeTiming === "POST_FEE";
  assumptions.push(post
    ? "Entered NAV is post-fee; circularity solved exactly: basis = NAV/(1 − period rate)."
    : "Entered NAV is pre-fee; fee = period rate × basis, no circularity.");
  const navBranchBasis = post ? divRat(rawNav, subRat(ONE, a)) : rawNav;
  let basis = navBranchBasis;
  let crossingWarning: string | null = null;
  if (cap) {
    const c = input.commitments!;
    const lesser = input.variant === "LESSER_OF_NAV_COMMITMENTS";
    // Cap branch: fee = a*C; consistent if (post-fee) NAV + a*C is beyond cap.
    const capImpliedNav = post ? subRat(c, mulRat(a, c)) : c;
    const navBranchValid = lesser ? cmpRat(navBranchBasis, c) <= 0 : cmpRat(navBranchBasis, c) >= 0;
    const capBranchValid = lesser ? cmpRat(rawNav, capImpliedNav) >= 0 : cmpRat(rawNav, capImpliedNav) <= 0;
    basis = navBranchValid ? navBranchBasis : c;
    if (!navBranchValid && !capBranchValid) warnings.push("Cap branch inconsistency — check NAV/commitments inputs.");
    // Crossing sensitivity: within 2% of commitments, small NAV moves flip formula.
    const diff = cmpRat(rawNav, c) < 0 ? subRat(c, rawNav) : subRat(rawNav, c);
    if (cmpRat(diff, mulRat(c, { n: 1n, d: 50n })) <= 0)
      crossingWarning = `NAV is within 2% of commitments: the ${lesser ? "lesser" : "greater"}-of formula is near its crossing — a small NAV revision flips which basis applies.`;
  }
  let fee = mulRat(a, basis);
  // Evergreen flow band: flows present for whole period vs none bounds fee.
  let flowBand: Rat | null = null;
  if (input.netFlows && cmpRat(input.netFlows, ZERO) !== 0) {
    const absFlows = cmpRat(input.netFlows, ZERO) < 0 ? subRat(ZERO, input.netFlows) : input.netFlows;
    flowBand = mulRat(a, absFlows);
    labels.push("Evergreen flows in period: point/average NAV cannot reproduce flow-adjusted fee exactly; verdict band widened by flow amount × period rate.");
  }
  if (input.fxRate) {
    fee = mulRat(fee, input.fxRate);
    if (flowBand) flowBand = mulRat(flowBand, input.fxRate);
    assumptions.push("Fee converted at the entered FX rate; spot vs period-average choice is the user's stated assumption.");
  }
  return { ...base, basis, fee, flowBand, crossingWarning };
}
