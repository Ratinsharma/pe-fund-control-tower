import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import {
  computePeriodFees,
  verifyFeeNotice,
  type FeeTermSheetInput,
  type NoticeVerificationReport,
} from "@caliper/engine";
import { buildStandaloneAuditZip } from "../src/auditZip.ts";
import { computeBalanceLine } from "../src/balanceLine.ts";
import { DiagnosticsPanel } from "../src/DiagnosticsPanel.tsx";
import { EMPTY_FACTS, preparePeriod, type PeriodFacts } from "../src/facts.ts";
import { summarizeFundWorkspace } from "../src/multiFund.ts";
import { EMPTY_TIE_OUT, tieOut, type TieOutInput } from "../src/tieOut.ts";
import { sample } from "./workspace.ts";

describe("Step 1 verdict guards", () => {
  test("1. tie-out step-down day split matches engine to the exact cent ($437,500.00 on Q3 2026)", () => {
    const input: TieOutInput = {
      ...EMPTY_TIE_OUT,
      fundName: "Parity Fund",
      periodStart: "2026-07-01",
      periodEnd: "2026-09-30",
      basis: "COMMITTED_CAPITAL",
      annualRate: "0.02",
      stepDownDate: "2026-08-15",
      rateAfter: "0.015",
      basisAmount: "100000000",
      basisDocument: "Accounts",
      basisPage: "1",
      totalCommitments: "100000000",
      filedFee: "437500",
      feeDocument: "Notice",
      feePage: "1",
      roundingUnit: "1",
      offsetDisclosed: "0",
      waiverDisclosed: "0",
      billingTiming: "IN_ARREARS",
      periodFraction: "QUARTER",
    };
    const r = tieOut(input);
    expect(r.problems).toEqual([]);
    expect(r.expected).toBe("437500.00");
    expect(r.verdict).toBe("MATCH");

    // General parity across multiple step-down boundary dates and period fractions.
    const cases: Array<{
      periodStart: string;
      periodEnd: string;
      stepDownDate: string;
      periodFraction: "QUARTER" | "YEAR";
      dayCount: "QUARTERLY_1_4" | "ACT/ACT";
    }> = [
      { periodStart: "2026-07-01", periodEnd: "2026-09-30", stepDownDate: "2026-08-15", periodFraction: "QUARTER", dayCount: "QUARTERLY_1_4" },
      { periodStart: "2026-07-01", periodEnd: "2026-09-30", stepDownDate: "2026-07-01", periodFraction: "QUARTER", dayCount: "QUARTERLY_1_4" },
      { periodStart: "2026-07-01", periodEnd: "2026-09-30", stepDownDate: "2026-09-30", periodFraction: "QUARTER", dayCount: "QUARTERLY_1_4" },
      { periodStart: "2026-07-01", periodEnd: "2026-09-30", stepDownDate: "2026-06-30", periodFraction: "QUARTER", dayCount: "QUARTERLY_1_4" },
      { periodStart: "2026-07-01", periodEnd: "2026-09-30", stepDownDate: "2026-10-01", periodFraction: "QUARTER", dayCount: "QUARTERLY_1_4" },
      { periodStart: "2026-01-01", periodEnd: "2026-12-31", stepDownDate: "2026-06-15", periodFraction: "YEAR", dayCount: "ACT/ACT" },
    ];
    for (const c of cases) {
      const tie = tieOut({
        ...input,
        periodStart: c.periodStart,
        periodEnd: c.periodEnd,
        stepDownDate: c.stepDownDate,
        periodFraction: c.periodFraction,
      });
      const eng = computePeriodFees({
        fund_id: "PAR",
        fund_name: "Parity Fund",
        period_label: "P",
        period_start: c.periodStart,
        period_end: c.periodEnd,
        fee_basis_pre_step_down: "COMMITTED_CAPITAL",
        fee_basis_post_step_down: "COMMITTED_CAPITAL",
        annual_fee_rate_pre: "0.02",
        annual_fee_rate_post: "0.015",
        step_down_trigger: "INVESTMENT_PERIOD_END",
        step_down_date: c.stepDownDate,
        day_count: c.dayCount,
        partners: [{ partner_id: "LP-1", commitment_usd: "100000000" }],
      });
      expect(tie.problems).toEqual([]);
      expect(eng.status).toBe("OK");
      expect(tie.expected).toBe(eng.partners[0]!.netFee);
    }
  });

  test("2. balanceLine flags unchecked money (allChecked=false) and multiFund refuses Matched", async () => {
    const uncheckedReport: NoticeVerificationReport = {
      status: "NOT_EVALUATED",
      fundId: "F",
      fundName: "F",
      periodLabel: "Q1 2027",
      currency: "USD",
      notModelled: [],
      missingPartnerIds: [],
      unknownPartnerIds: [],
      itemsChecked: 1,
      verifiedFullCount: 0,
      roundingDeltaCount: 0,
      disagreementCount: 0,
      partialCount: 0,
      notEvaluatedCount: 1,
      totalReported: "1000.00",
      totalExpected: "0.00",
      totalMaterialVariance: "0.00",
      totalAbsMaterialVariance: "0.00",
      totalRoundingDelta: "0.00",
      items: [
        {
          itemId: "L1",
          partnerId: "LP-1",
          category: "MANAGEMENT_FEE",
          reportedAmount: "1000.00",
          expectedAmount: null,
          variance: null,
          absVariance: null,
          toleranceUsed: null,
          coverageStatus: "NOT_EVALUATED",
          varianceBucket: "UNVERIFIED",
          blockingFlags: [],
          lpaClauseRef: "",
          explanation: "Not checked",
          plainCause: null,
          causeCode: null,
          countsInTotal: 1,
          partnerWorking: null,
        },
      ],
    };
    const bl = computeBalanceLine(uncheckedReport);
    expect(bl.reconciled).toBe(true);
    expect(bl.allChecked).toBe(false);
    expect(bl.formatted.notChecked).toBe("1000.00");

    const terms: FeeTermSheetInput = {
      fund_id: "F",
      fund_name: "F",
      period_label: "Q1 2027",
      period_start: "2027-01-01",
      period_end: "2027-03-31",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      partners: [
        { partner_id: "LP-1", commitment_usd: "10000000" },
        { partner_id: "LP-2", commitment_usd: "10000000" },
      ],
    };
    const baseWs = sample();
    // Add an extra partner so missingPartnerIds is non-empty while the billed line matches.
    const baseTv = baseWs.termsVersions[0]!;
    const baseBill = baseWs.billVersions[0]!;
    const firstItem = baseBill.items[0]!;
    const termsWithExtra: FeeTermSheetInput = {
      ...baseTv.terms,
      partners: [
        ...(baseTv.terms.partners ?? []),
        { partner_id: "LP-MISSING", commitment_usd: "10000000" },
      ],
    };
    const firstPartnerExpected = computePeriodFees(
      preparePeriod(termsWithExtra, baseTv.facts).terms,
    ).partners.find((p) => p.partnerId === firstItem.partner_id)!.netFee;
    const wsMissing = {
      ...baseWs,
      signOffs: [],
      activeTermsVersion: baseTv.version,
      termsVersions: [{ ...baseTv, terms: termsWithExtra }],
      activeBillVersion: baseBill.version,
      billVersions: [
        {
          ...baseBill,
          items: [{ ...firstItem, reported_amount: firstPartnerExpected }],
        },
      ],
    };
    const summary = summarizeFundWorkspace(wsMissing);
    expect(summary.status).not.toBe("Matched");
    expect(summary.status).toBe("Not all checked");
  });

  test("4. App.tsx computes Money at risk in exact integer cents and separates unchecked lines", () => {
    const appSrc = readFileSync(resolve(import.meta.dir, "../src/App.tsx"), "utf8");
    expect(appSrc).not.toContain("Math.abs(Number(i.variance ?? 0))");
    expect(appSrc).toContain("formatCents(atRiskCents)");
    expect(appSrc).toContain("uncheckedExceptions");
    expect(appSrc).toContain("formatCents(uncheckedReportedCents)");
  });

  test("3. DiagnosticsPanel skips non-management-fee lines", () => {
    const terms: FeeTermSheetInput = {
      fund_id: "F",
      fund_name: "F",
      period_label: "Q1 2027",
      period_start: "2027-01-01",
      period_end: "2027-03-31",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      partners: [{ partner_id: "LP-1", commitment_usd: "10000000" }],
    };
    const html = renderToStaticMarkup(
      React.createElement(DiagnosticsPanel, {
        terms,
        item: {
          itemId: "OFF-1",
          partnerId: "LP-1",
          category: "FEE_OFFSET",
          reportedAmount: "100.00",
          expectedAmount: "0.00",
          variance: "100.00",
          absVariance: "100.00",
          toleranceUsed: "0.05",
          coverageStatus: "DISAGREEMENT",
          varianceBucket: "MATERIAL_DISAGREEMENT",
          blockingFlags: [],
          lpaClauseRef: "",
          explanation: "",
          plainCause: null,
          causeCode: null,
          countsInTotal: -1,
          partnerWorking: null,
        },
        fmt: (v) => String(v ?? ""),
      }),
    );
    expect(html).toBe("");
  });

  test("5. audit ZIP leak check does not collide on prefix IDs (LP-1 vs LP-10)", async () => {
    const terms: FeeTermSheetInput = {
      fund_id: "F",
      fund_name: "Prefix Fund",
      period_label: "Q1 2027",
      period_start: "2027-01-01",
      period_end: "2027-03-31",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      partners: [
        { partner_id: "LP-1", partner_name: "Alpha Pension", commitment_usd: "10000000" },
        { partner_id: "LP-10", partner_name: "Deca Endowment", commitment_usd: "10000000" },
      ],
    };
    const baseWs = sample();
    const ws = {
      ...baseWs,
      termsVersions: [{ ...baseWs.termsVersions[0]!, terms }],
    };
    const report = verifyFeeNotice(terms, [
      { item_id: "1", partner_id: "LP-1", category: "MANAGEMENT_FEE", reported_amount: "50000.00" },
      { item_id: "2", partner_id: "LP-10", category: "MANAGEMENT_FEE", reported_amount: "50000.00" },
    ]);
    const okZip = buildStandaloneAuditZip(ws, ws.termsVersions[0]!, null, report, false);
    expect(okZip.ok).toBe(true);

    // Genuine whole-ID leak in another partner's statement explanation still blocks.
    const leakedReport: NoticeVerificationReport = {
      ...report,
      items: report.items.map((it) =>
        it.partnerId === "LP-10" ? { ...it, explanation: "Check LP-1 side letter." } : it,
      ),
    };
    const blocked = buildStandaloneAuditZip(ws, ws.termsVersions[0]!, null, leakedReport, false);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error).toContain("LP-1");
    }
  });

  test("6. cost guard only subtracts sales and write-downs dated on or before period_end", () => {
    const terms: FeeTermSheetInput = {
      fund_id: "F",
      fund_name: "Cost Guard Fund",
      period_label: "Q1 2027",
      period_start: "2027-01-01",
      period_end: "2027-03-31",
      fee_basis_pre_step_down: "INVESTED_CAPITAL",
      fee_basis_post_step_down: "INVESTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      partners: [{ partner_id: "LP-1", commitment_usd: "8000000" }],
    };
    const baseFacts: PeriodFacts = {
      ...EMPTY_FACTS,
      billingTiming: "IN_ARREARS",
      investedTiming: "DAILY",
      costScope: "ENTERED_INVESTORS",
      offsetAnswer: "NO",
      waiverAnswer: "NO",
      lateInvestorAnswer: "NO",
      investments: [
        {
          company: "Co A",
          security: "SEC-1",
          purchaseDate: "2026-01-01",
          cost: "10000000",
          soldCost: "5000000",
          soldDate: "2027-06-01", // AFTER period_end
          writtenDown: "",
          writtenDownDate: "",
          document: "SOI",
          page: "1",
        },
      ],
    };

    const saleAfter = preparePeriod(terms, baseFacts);
    expect(saleAfter.problems.map((p) => p.id)).toContain("cost_exceeds_commitments");

    const saleBefore = preparePeriod(terms, {
      ...baseFacts,
      investments: [{ ...baseFacts.investments[0]!, soldDate: "2027-02-01" }],
    });
    expect(saleBefore.problems.map((p) => p.id)).not.toContain("cost_exceeds_commitments");

    const writeDownAfter = preparePeriod(terms, {
      ...baseFacts,
      investments: [
        {
          ...baseFacts.investments[0]!,
          soldCost: "",
          soldDate: "",
          writtenDown: "5000000",
          writtenDownDate: "2027-05-01", // AFTER period_end
        },
      ],
    });
    expect(writeDownAfter.problems.map((p) => p.id)).toContain("cost_exceeds_commitments");

    const writeDownOnEnd = preparePeriod(terms, {
      ...baseFacts,
      investments: [
        {
          ...baseFacts.investments[0]!,
          soldCost: "",
          soldDate: "",
          writtenDown: "5000000",
          writtenDownDate: "2027-03-31", // ON period_end
        },
      ],
    });
    expect(writeDownOnEnd.problems.map((p) => p.id)).not.toContain("cost_exceeds_commitments");
  });
});
