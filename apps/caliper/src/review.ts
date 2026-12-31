/** Decides whether a result may be shown, and whether the period may be signed off. */

import {
  computePeriodFees,
  formatCents,
  parseDecimal,
  ratToCents,
  verifyFeeNotice,
  type FeeTermSheetInput,
  type NoticeVerificationItem,
  type NoticeVerificationReport,
  type PeriodFeeResult,
} from "@caliper/engine";
import { GP_ONLY_CAVEAT } from "./caveat.ts";
import { preparePeriod, type Problem } from "./facts.ts";
import { currentDecision, findDecision, type BillVersion, type FundWorkspaceFile, type LineDecision, type TermsVersion } from "./ledger.ts";

export const TERM_LABELS = {
  currency: "Currency",
  period_start: "Period start",
  period_end: "Period end",
  fee_basis_pre_step_down: "Fee is charged on",
  annual_fee_rate_pre: "Annual rate",
  step_down_trigger: "Step-down",
  step_down_date: "Last day before the step-down",
  step_down_period_rule: "Period containing a step-down",
  fee_basis_post_step_down: "After the step-down, fee is charged on",
  annual_fee_rate_post: "Annual rate after the step-down",
  day_count: "Day-count method",
  offset_rule: "Credit for portfolio-company income",
} as const;

export type TermKey = keyof typeof TERM_LABELS;

const STEP_DOWN_KEYS = new Set<TermKey>(["step_down_date", "fee_basis_post_step_down", "annual_fee_rate_post"]);

/** Terms that must be confirmed against a document. Unused step-down terms are left out. */
export function requiredTermKeys(terms: FeeTermSheetInput): TermKey[] {
  return (Object.keys(TERM_LABELS) as TermKey[]).filter((k) => {
    if (k === "step_down_period_rule") {
      return terms.step_down_trigger !== "NONE" && terms.billing_timing === "IN_ADVANCE";
    }
    return terms.step_down_trigger !== "NONE" || !STEP_DOWN_KEYS.has(k);
  });
}

export interface Review {
  problems: Problem[];
  unconfirmed: TermKey[];
  /** Null unless every input is known, confirmed and modelled. */
  report: NoticeVerificationReport | null;
  /** Expected fee calculation when all terms are confirmed and no problems remain. */
  expected: PeriodFeeResult | null;
}

export function reviewPeriod(version: TermsVersion, bill: BillVersion | null): Review {
  const unconfirmed = requiredTermKeys(version.terms).filter((k) => !version.sources[k]?.confirmed);
  const { terms, problems } = preparePeriod(version.terms, version.facts);
  if (
    bill &&
    bill.items.some((i) => i.category === "EQUALIZATION_PRINCIPAL" || i.category === "EQUALIZATION_INTEREST") &&
    version.facts.lateInvestorAnswer !== "YES"
  ) {
    problems.push({
      id: "late_investor_conflict",
      message:
        "This bill includes a late-investor catch-up line, but you did not answer Yes to the late-investor question.",
    });
  }
  if (version.version > 1 && version.facts.agreementChanged === "") {
    problems.push({
      id: "agreement_changed",
      message: "Not answered: has the agreement changed since the last period?",
    });
  }
  if (problems.length > 0) return { problems, unconfirmed, report: null, expected: null };
  try {
    const calc = computePeriodFees(terms);
    if (calc.status === "NOT_MODELLED") {
      return {
        problems: calc.notModelled.map((n) => ({ id: n.field, message: n.reason })),
        unconfirmed,
        report: null,
        expected: null,
      };
    }
    const expected = unconfirmed.length === 0 ? calc : null;
    const report =
      bill && bill.items.length > 0 && unconfirmed.length === 0 ? verifyFeeNotice(terms, bill.items) : null;
    return { problems, unconfirmed, report, expected };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      problems: [{ id: "terms", message: `Cannot calculate: ${message}.` }],
      unconfirmed,
      report: null,
      expected: null,
    };
  }
}

export function absCentsOf(raw: string | null | undefined): bigint {
  const r = raw ? parseDecimal(raw) : null;
  if (!r) return 0n;
  const c = ratToCents(r);
  return c < 0n ? -c : c;
}

/** Null when the limit is not a readable amount. Then every line needs a second person. */
export function approvalLimitCents(ws: FundWorkspaceFile): bigint | null {
  const r = parseDecimal(ws.approvalLimitUsd.trim());
  if (!r) return null;
  const c = ratToCents(r);
  return c < 0n ? null : c;
}

/** Every line that is not a full match needs a person's decision, including lines with no check. */
export function needsDecision(item: NoticeVerificationItem): boolean {
  return item.coverageStatus !== "VERIFIED_FULL";
}

/** When the size of a difference is unknown, the whole billed amount is at stake. */
export function needsSecondPerson(ws: FundWorkspaceFile, item: NoticeVerificationItem): boolean {
  if (!needsDecision(item)) return false;
  const limit = approvalLimitCents(ws);
  return limit === null || absCentsOf(item.variance ?? item.reportedAmount) > limit;
}

export function isResolved(ws: FundWorkspaceFile, item: NoticeVerificationItem): boolean {
  if (!needsDecision(item)) return true;
  const decision = currentDecision(ws, item);
  return decision !== null && (!needsSecondPerson(ws, item) || Boolean(decision.secondApprover));
}

/** The reason sign-off is blocked, or null when it is allowed. */
export function signOffBlocker(
  ws: FundWorkspaceFile,
  report: NoticeVerificationReport | null,
  chainOk: boolean,
): string | null {
  if (ws.integrityFailure || !chainOk) return "The file failed its history check.";
  if (!report) return "There is no result to sign off.";
  if (approvalLimitCents(ws) === null && report.items.some(needsDecision)) {
    return "Enter in Fund setup the difference above which a second person must approve.";
  }
  const open = report.items.filter((i) => !isResolved(ws, i)).length;
  return open > 0 ? `${open} line(s) still need a decision or a second approval.` : null;
}

export interface SignedLine {
  partnerId: string;
  category: string;
  billed: string;
  /** Recorded with the decision. Null when no decision was recorded for the line. */
  expected: string | null;
  difference: string | null;
  decision: LineDecision | null;
}

/** The bill and decisions as stored, for a signed period that can no longer be recalculated. */
export function signedLines(ws: FundWorkspaceFile, bill: BillVersion): SignedLine[] {
  const cents = (raw: string) => {
    const r = parseDecimal(raw);
    return r ? ratToCents(r) : null;
  };
  return bill.items.map((item) => {
    const billed = cents(String(item.reported_amount));
    const d = findDecision(ws, ws.activeTermsVersion, bill.version, item.item_id);
    const decision =
      d &&
      billed !== null &&
      d.termsVersion === ws.activeTermsVersion &&
      d.billVersion === bill.version &&
      cents(d.reported) === billed
        ? d
        : null;
    const expected = decision?.expected == null ? null : cents(decision.expected);
    return {
      partnerId: item.partner_id,
      category: item.category,
      billed: String(item.reported_amount),
      expected: decision?.expected ?? null,
      difference: billed === null || expected === null ? null : formatCents(billed - expected),
      decision,
    };
  });
}

/**
 * Split verdict: Caliper can only verify arithmetic on entered facts.
 * These are facts only the GP/administrator knows; an arithmetic match
 * must never be presented as a clean bill while they are undisclosed.
 */
export const GP_ONLY_FACTS: readonly string[] = [
  "Portfolio-company income that reduces the fee (transaction, monitoring, directors' and break-up fees), including interest on deferred fees",
  "Write-downs or impairments that should lower the invested-capital fee basis",
  "Fee waivers, holidays or rebates agreed for this period",
  "Side-letter terms for other investors that change the shared fee basis or offset pool",
];

export function gpFactsQuestion(fundName: string, periodLabel: string): string {
  return [
    `For ${fundName || "this fund"}, ${periodLabel || "this period"}, please confirm in writing:`,
    "1. All portfolio-company income credited against the management fee, including any deferred amounts and interest on them;",
    "2. Any write-downs or impairments affecting the fee basis, with dates;",
    "3. Any fee waiver, holiday or rebate for the period;",
    "4. Whether the fee basis and offset pool reflect all side-letter terms.",
    `Our check verified the arithmetic on the terms and amounts entered; ${GP_ONLY_CAVEAT} — it cannot verify facts that were not disclosed to us.`,
  ].join("\n");
}
