/**
 * Finds what caused a wrong bill by testing it.
 *
 * Each candidate changes exactly one rule and recalculates the period. A cause
 * is named only when that recalculation reproduces the billed amount. When
 * nothing does, the cause is unknown and must be reported as unknown.
 *
 * Mirrors Python `fee_verifier._cause_hypotheses`. Codes and order must match.
 */

import { cmpYmd, formatYmd, parseYmd, prevDay } from "./calendar.ts";
import { computePeriodFeesForComparison } from "./feeEngine.ts";
import { cmpRat, parseDecimal, ZERO } from "./rational.ts";
import type { FeeTermSheetInput, PartnerFeeResult, PortfolioCompanyFeeInput } from "./types.ts";

export const CAUSE_NOT_IDENTIFIED = "Cause not identified.";

const CAUSE_TEXT: Record<string, string> = {
  STEP_DOWN_IGNORED:
    "The step-down was ignored: the rate and basis from before the step-down reproduce the billed amount.",
  STEP_DOWN_SPLIT_BY_DAYS:
    "The period was split by days at the step-down instead of using the opening rate and basis for the whole period.",
  STEP_DOWN_WHOLE_PERIOD:
    "The later rate and basis were used for the whole period, including the days before the step-down.",
  RATE_NOT_REDUCED: "The basis changed at the step-down, but the earlier rate was still used.",
  BASIS_NOT_REDUCED: "The rate changed at the step-down, but the earlier basis was still used.",
  WRITE_DOWN_IGNORED: "A write-down was left out of the fee basis.",
  SALE_IGNORED: "An investment that was sold was still in the fee basis.",
  PURCHASE_DATE_IGNORED: "An investment was charged for days before it was bought.",
  EXCUSED_INVESTMENT_LEFT_IN:
    "An investment this investor is excused from was left in their fee basis.",
  OFFSET_NOT_APPLIED: "The credit for income from portfolio companies was left out.",
  DEFERRED_INTEREST_OFFSET_MISSING:
    "Interest on deferred portfolio-company fees was left out of the fee offset.",
  CARRYFORWARD_NOT_APPLIED: "The offset credit brought forward from earlier periods was left out.",
  DISCOUNT_NOT_APPLIED: "This investor's fee discount was left out.",
  RATE_OVERRIDE_NOT_APPLIED: "This investor's own fee rate was not used.",
  WAIVER_NOT_APPLIED: "The fee waiver was left out.",
  TRUE_UP_NOT_APPLIED: "The prior-period adjustment was left out.",
};

const DAY_COUNTS = ["ACT/365", "ACT/360", "ACT/ACT", "30/360", "QUARTERLY_1_4"] as const;

export interface CauseHypothesis {
  code: string;
  partners: Map<string, PartnerFeeResult>;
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
    // Without its sale, the investment still counts only from its purchase.
    return {
      ...d,
      event_type: d.acquired_date ? ("ACQUISITION" as const) : null,
      effective_date: d.acquired_date ?? null,
      acquired_date: null,
    };
  });
}

/** One changed rule per entry. Rules that do not apply to these terms are skipped. */
export function causeCandidatePatches(
  terms: FeeTermSheetInput,
): [string, Partial<FeeTermSheetInput>][] {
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
  const candidates: [string, Partial<FeeTermSheetInput>][] = [];

  if (dated && stepDown && start && end && cmpYmd(stepDown, end) < 0) {
    if (terms.step_down_period_rule === "OPENING_WHOLE_PERIOD" && cmpYmd(start, stepDown) <= 0) {
      candidates.push(["STEP_DOWN_SPLIT_BY_DAYS", { step_down_period_rule: "SPLIT_BY_DAYS" }]);
    } else {
      candidates.push(["STEP_DOWN_IGNORED", { step_down_trigger: "NONE" }]);
    }
    if (cmpYmd(start, stepDown) <= 0) {
      candidates.push(["STEP_DOWN_WHOLE_PERIOD", { step_down_date: formatYmd(prevDay(start)) }]);
    }
    // When only one of the two changes at the step-down, this is the same as ignoring it.
    if (preBasis !== postBasis && !sameNumber(preRate, postRate)) {
      candidates.push(["RATE_NOT_REDUCED", { annual_fee_rate_post: preRate }]);
      candidates.push(["BASIS_NOT_REDUCED", { fee_basis_post_step_down: preBasis }]);
    }
  }
  if (deals.some((d) => positive(d.write_down_amount)) && (terms.traps?.apply_write_down_step_down ?? true)) {
    candidates.push([
      "WRITE_DOWN_IGNORED",
      { traps: { ...terms.traps, apply_write_down_step_down: false } },
    ]);
  }
  if (deals.some((d) => d.event_type === "REALIZATION")) {
    candidates.push(["SALE_IGNORED", { portfolio_fee_items: withoutEvent(deals, "REALIZATION") }]);
  }
  if (deals.some((d) => d.event_type === "ACQUISITION" || d.acquired_date)) {
    candidates.push([
      "PURCHASE_DATE_IGNORED",
      { portfolio_fee_items: withoutEvent(deals, "ACQUISITION") },
    ]);
  }
  if (partners.some((p) => (p.excused_deal_ids ?? []).length > 0)) {
    candidates.push([
      "EXCUSED_INVESTMENT_LEFT_IN",
      { partners: partners.map((p) => ({ ...p, excused_deal_ids: [] })) },
    ]);
  }
  candidates.push(["OFFSET_NOT_APPLIED", { offset_percentage: "0" }]);
  if (deals.some((d) => d.fee_type === "DEFERRED_INTEREST" && positive(d.gross_amount))) {
    candidates.push([
      "DEFERRED_INTEREST_OFFSET_MISSING",
      {
        portfolio_fee_items: deals.map((d) =>
          d.fee_type === "DEFERRED_INTEREST" ? { ...d, gross_amount: "0" } : d,
        ),
      },
    ]);
  }
  if (partners.some((p) => positive(p.prior_offset_carryforward))) {
    candidates.push([
      "CARRYFORWARD_NOT_APPLIED",
      { partners: partners.map((p) => ({ ...p, prior_offset_carryforward: "0" })) },
    ]);
  }
  if (partners.some((p) => positive(p.fee_discount_pct))) {
    candidates.push([
      "DISCOUNT_NOT_APPLIED",
      { partners: partners.map((p) => ({ ...p, fee_discount_pct: "0" })) },
    ]);
  }
  if (partners.some((p) => p.fee_rate_override !== undefined && p.fee_rate_override !== null)) {
    candidates.push([
      "RATE_OVERRIDE_NOT_APPLIED",
      { partners: partners.map((p) => ({ ...p, fee_rate_override: null })) },
    ]);
  }
  if (positive(terms.fee_waiver_amount)) {
    candidates.push(["WAIVER_NOT_APPLIED", { fee_waiver_amount: "0" }]);
  }
  if (terms.prior_period_true_up && !sameNumber(terms.prior_period_true_up, "0")) {
    candidates.push(["TRUE_UP_NOT_APPLIED", { prior_period_true_up: "0" }]);
  }
  const used = terms.day_count ?? "ACT/365";
  for (const convention of DAY_COUNTS) {
    if (convention !== used) {
      candidates.push([`DAY_COUNT_${convention}`, { day_count: convention }]);
    }
  }

  return candidates;
}

export function causeHypotheses(terms: FeeTermSheetInput): CauseHypothesis[] {
  return causeCandidatePatches(terms).map(([code, change]) => ({
    code,
    partners: new Map(
      computePeriodFeesForComparison({ ...terms, ...change }).partners.map((p) => [p.partnerId, p]),
    ),
  }));
}

/** Plain words for one cause code. */
export function causeLabel(code: string): string {
  return singleCause(code);
}

function singleCause(code: string): string {
  if (code.startsWith("DAY_COUNT_")) {
    return `The day-count method ${code.slice("DAY_COUNT_".length)} was used instead of the agreed one.`;
  }
  return CAUSE_TEXT[code] ?? CAUSE_NOT_IDENTIFIED;
}

/** Plain words for the codes that reproduced the bill. Several matches are not a finding. */
export function describeCauses(codes: readonly string[]): string {
  if (codes.length === 0) return CAUSE_NOT_IDENTIFIED;
  if (codes.length === 1) return singleCause(codes[0]!);
  const options = codes.map((c, i) => `(${i + 1}) ${singleCause(c)}`).join(" ");
  return `Cause not settled. Each of these reproduces the billed amount: ${options}`;
}
