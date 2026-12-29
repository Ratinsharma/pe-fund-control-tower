/**
 * Part 3: Start the next period from a signed period.
 * Takes unused credits from `computePeriodFees` (`carryforwardOut`), never from bill lines.
 * Leaves the signed period version completely unchanged in history.
 */

import {
  cmpYmd,
  computePeriodFees,
  formatCents,
  formatYmd,
  nextDay,
  parseDecimal,
  parseYmd,
  quarterBounds,
  ratToCents,
} from "@caliper/engine";
import { periodLabel, preparePeriod } from "./facts.ts";
import { record, type FundWorkspaceFile, type TermSourceRef, type TermsVersion } from "./ledger.ts";

export function nextPeriodDates(oldStart: string, oldEnd: string): { start: string; end: string } {
  const s = parseYmd(oldStart);
  const e = parseYmd(oldEnd);
  if (!e) throw new Error("Current period end date is missing or invalid.");
  const ns = nextDay(e);
  const isWholeQuarter =
    s !== null &&
    (() => {
      const q = quarterBounds(s);
      return cmpYmd(q.start, s) === 0 && cmpYmd(q.end, e) === 0;
    })();
  return {
    start: formatYmd(ns),
    end: isWholeQuarter ? formatYmd(quarterBounds(ns).end) : "",
  };
}

export function buildNextPeriod(
  ws: FundWorkspaceFile,
  who: string,
): { nextWs: FundWorkspaceFile; oldValue: string; newValue: string } {
  const active = ws.termsVersions.find((v) => v.version === ws.activeTermsVersion);
  if (!active) throw new Error("No active terms version found.");
  const isSigned = ws.signOffs.some(
    (s) => s.termsVersion === ws.activeTermsVersion && s.billVersion === ws.activeBillVersion,
  );
  if (!isSigned) throw new Error("Current period must be signed off before starting the next period.");
  if (ws.integrityFailure) throw new Error("Cannot start the next period on a file that failed its history check.");

  const { terms: preparedTerms, problems } = preparePeriod(active.terms, active.facts);
  if (problems.length > 0) {
    throw new Error(
      `Cannot start the next period yet. Reopen this period in History, answer what is missing and sign off again. ${problems.map((p) => p.message).join(" ")}`,
    );
  }
  const calc = computePeriodFees(preparedTerms);
  if (calc.status === "NOT_MODELLED") {
    throw new Error(`Cannot carry forward credits: ${calc.notModelled.map((n) => n.reason).join(" ")}`);
  }

  const carryByPartner = new Map<string, string>();
  let totalCarriedCents = 0n;
  for (const p of calc.partners) {
    carryByPartner.set(p.partnerId, p.carryforwardOut);
    const r = parseDecimal(p.carryforwardOut);
    if (r) totalCarriedCents += ratToCents(r);
  }

  const { start, end } = nextPeriodDates(active.terms.period_start, active.terms.period_end);
  const nextVersion = Math.max(...ws.termsVersions.map((v) => v.version)) + 1;
  const oldLabel = periodLabel(active.terms.period_start, active.terms.period_end);
  const newLabel = end ? periodLabel(start, end) : `${start} (end date needed)`;

  const copiedSources: Record<string, TermSourceRef> = structuredClone(active.sources);
  for (const key of ["period_start", "period_end"] as const) {
    copiedSources[key] = {
      document: copiedSources[key]?.document ?? "",
      page: copiedSources[key]?.page ?? "",
      confirmed: false,
    };
  }

  const newTermsVersion: TermsVersion = {
    version: nextVersion,
    savedAt: new Date().toISOString(),
    savedBy: who,
    terms: {
      ...structuredClone(active.terms),
      period_label: newLabel,
      period_start: start,
      period_end: end,
      prior_period_true_up: "0.00",
      fee_waiver_amount: "0.00",
      portfolio_fee_items: [],
      partners: (active.terms.partners ?? []).map((p) => ({
        ...structuredClone(p),
        prior_offset_carryforward: carryByPartner.get(p.partner_id) ?? "0.00",
      })),
    },
    sources: copiedSources,
    facts: {
      ...structuredClone(active.facts),
      noIncomeThisPeriod: false,
      waiverAnswer: "",
      waiverAmount: "",
      waiverDocument: "",
      waiverPage: "",
      waiverSharedByCommitment: "",
      waiverScope: "",
      lateInvestorAnswer: "",
      agreementChanged: "",
      // Keep offsetAnswer, investedTiming, costIncludesNonPaying, investments, companyFees.
    },
  };

  return {
    nextWs: {
      ...ws,
      activeTermsVersion: nextVersion,
      activeBillVersion: 0,
      termsVersions: [...ws.termsVersions, newTermsVersion],
    },
    oldValue: `${oldLabel} (v${active.version})`,
    newValue: `${newLabel} (v${nextVersion}), credit carried ${formatCents(totalCarriedCents)}`,
  };
}

export async function startNextPeriod(
  ws: FundWorkspaceFile,
  who: string,
): Promise<FundWorkspaceFile> {
  const { nextWs, oldValue, newValue } = buildNextPeriod(ws, who);
  return record(nextWs, who, "START_NEXT_PERIOD", oldValue, newValue);
}
