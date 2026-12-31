/**
 * Step 6: Multi-fund summary registry for opening 20+ funds together.
 */

import { periodLabel } from "./facts.ts";
import type { FundWorkspaceFile } from "./ledger.ts";
import { reviewPeriod } from "./review.ts";

export interface FundSummaryRow {
  fundId: string;
  fundName: string;
  periodLabel: string;
  status: string;
  investorCount: number;
  billed: string | null;
  expected: string | null;
  difference: string | null;
  signed: boolean;
  integrityOk: boolean;
}

export function summarizeFundWorkspace(ws: FundWorkspaceFile): FundSummaryRow {
  const tv = ws.termsVersions.find((v) => v.version === ws.activeTermsVersion) ?? ws.termsVersions[0]!;
  const bv = ws.billVersions.find((v) => v.version === ws.activeBillVersion) ?? null;
  const r = reviewPeriod(tv, bv);
  const signed = ws.signOffs.some(
    (s) => s.termsVersion === ws.activeTermsVersion && s.billVersion === ws.activeBillVersion,
  );
  return {
    fundId: tv.terms.fund_id,
    fundName: tv.terms.fund_name,
    periodLabel: periodLabel(tv.terms.period_start, tv.terms.period_end),
    status: ws.integrityFailure
      ? "History check failed"
      : signed
        ? "Signed off"
        : r.report
          ? r.report.disagreementCount > 0
            ? `${r.report.disagreementCount} difference(s)`
            : r.report.notEvaluatedCount > 0 ||
                r.report.missingPartnerIds.length > 0 ||
                r.report.unknownPartnerIds.length > 0 ||
                r.report.partialCount > 0 ||
                r.report.status !== "VERIFIED"
              ? "Not all checked"
              : "Matched"
          : "Draft",
    investorCount: tv.terms.partners?.length ?? 0,
    billed: r.report?.totalReported ?? bv?.totalReported ?? null,
    expected: r.report?.totalExpected ?? r.expected?.totalNetFee ?? null,
    difference: r.report?.totalMaterialVariance ?? null,
    signed,
    integrityOk: !ws.integrityFailure,
  };
}
