import { describe, expect, test } from "bun:test";
import { verifyFeeNotice } from "../src/noticeVerifier.ts";
import type { FeeTermSheetInput } from "../src/types.ts";

describe("verifyFeeNotice", () => {
  test("known answer: Q3 2026 step-down billed $504,109.59 vs correct $365,479.45 (diff $138,630.14)", () => {
    const terms: FeeTermSheetInput = {
      fund_id: "F-STEP",
      fund_name: "Step-Down Demo Fund",
      period_label: "2026-Q3",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "INVESTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      annual_fee_rate_post: "0.015",
      step_down_trigger: "INVESTMENT_PERIOD_END",
      step_down_date: "2026-08-15",
      day_count: "ACT/365",
      partners: [{ partner_id: "LP-02", partner_name: "Harbor Pension", commitment_usd: "100000000" }],
      portfolio_fee_items: [
        {
          item_id: "D1",
          portfolio_company: "Deal 1",
          fee_type: "OTHER",
          gross_amount: "0",
          lpa_basis_amount: "60000000",
        },
      ],
    };
    const report = verifyFeeNotice(terms, [
      {
        item_id: "L-1",
        partner_id: "LP-02",
        category: "MANAGEMENT_FEE",
        reported_amount: "504109.59",
      },
    ]);
    expect(report.status).toBe("DISAGREEMENTS_FOUND");
    expect(report.disagreementCount).toBe(1);
    expect(report.totalReported).toBe("504109.59");
    expect(report.totalExpected).toBe("365479.45");
    expect(report.totalMaterialVariance).toBe("138630.14");
    expect(report.items[0]!.coverageStatus).toBe("DISAGREEMENT");
    expect(report.items[0]!.partnerWorking?.netFee).toBe("365479.45");
  });

  test("missing and unknown investors are reported plainly", () => {
    const terms: FeeTermSheetInput = {
      fund_id: "F-MISS",
      fund_name: "Missing LP Fund",
      period_label: "2026-Q3",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      partners: [
        { partner_id: "LP-01", commitment_usd: "100000000" },
        { partner_id: "LP-02", commitment_usd: "100000000" },
      ],
    };
    const report = verifyFeeNotice(terms, [
      { item_id: "L1", partner_id: "LP-01", category: "MANAGEMENT_FEE", reported_amount: "500000.00" },
      { item_id: "L2", partner_id: "LP-99", category: "MANAGEMENT_FEE", reported_amount: "12345.00" },
    ]);
    expect(report.status).toBe("INCOMPLETE_MISSING_PARTNERS");
    expect(report.missingPartnerIds).toEqual(["LP-02"]);
    expect(report.unknownPartnerIds).toEqual(["LP-99"]);
    expect(report.items.find((i) => i.partnerId === "LP-99")?.blockingFlags).toContain("AMBIGUOUS_MATCH");
  });

  test("gross vs net fee_line_basis and ambiguous null handling", () => {
    const base: FeeTermSheetInput = {
      fund_id: "F-BASIS",
      fund_name: "Basis Fund",
      period_label: "2026-Q3",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000" }],
      portfolio_fee_items: [
        { item_id: "T1", portfolio_company: "Co", fee_type: "TRANSACTION", gross_amount: "100000" },
      ],
    };
    const notice = [
      { item_id: "F1", partner_id: "LP-01", category: "MANAGEMENT_FEE" as const, reported_amount: "500000.00" },
      { item_id: "O1", partner_id: "LP-01", category: "FEE_OFFSET" as const, reported_amount: "100000.00" },
    ];
    const asGross = verifyFeeNotice({ ...base, fee_line_basis: "GROSS" }, notice);
    expect(asGross.status).toBe("VERIFIED");
    expect(asGross.totalReported).toBe("400000.00");
    expect(asGross.totalExpected).toBe("400000.00");

    const asNet = verifyFeeNotice({ ...base, fee_line_basis: "NET" }, notice);
    expect(asNet.status).toBe("DISAGREEMENTS_FOUND");
    expect(asNet.totalMaterialVariance).toBe("100000.00");

    const asNull = verifyFeeNotice({ ...base, fee_line_basis: null }, notice);
    expect(asNull.status).toBe("NOT_EVALUATED");
    expect(asNull.items[0]!.expectedAmount).toBeNull();
    expect(asNull.items[0]!.blockingFlags).toContain("POLICY_JUDGMENT_REQUIRED");
  });

  test("negative offset print is treated as a positive credit", () => {
    const terms: FeeTermSheetInput = {
      fund_id: "F-NEG",
      fund_name: "Negative Offset Fund",
      period_label: "2026-Q3",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      fee_line_basis: "GROSS",
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000" }],
      portfolio_fee_items: [
        { item_id: "T1", portfolio_company: "Co", fee_type: "TRANSACTION", gross_amount: "100000" },
      ],
    };
    const report = verifyFeeNotice(terms, [
      { item_id: "F1", partner_id: "LP-01", category: "MANAGEMENT_FEE", reported_amount: "500000.00" },
      { item_id: "O1", partner_id: "LP-01", category: "FEE_OFFSET", reported_amount: "-100000.00" },
    ]);
    expect(report.status).toBe("VERIFIED");
    expect(report.items[1]!.reportedAmount).toBe("100000.00");
    expect(report.items[1]!.countsInTotal).toBe(-1);
    expect(report.totalReported).toBe("400000.00");
  });

  test("scaled tolerance and fund-level rounding cap", () => {
    const terms: FeeTermSheetInput = {
      fund_id: "F-TOL",
      fund_name: "Tolerance Fund",
      period_label: "2026-Q3",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      partners: [{ partner_id: "LP-01", commitment_usd: "80000000" }],
    };
    // Fee = 400,000.00 -> scaled tolerance = 0.06
    const ok = verifyFeeNotice(terms, [
      { item_id: "F1", partner_id: "LP-01", category: "MANAGEMENT_FEE", reported_amount: "400000.06" },
    ]);
    expect(ok.status).toBe("VERIFIED");
    expect(ok.roundingDeltaCount).toBe(1);

    const strict = verifyFeeNotice({ ...terms, rounding_tolerance_per_lp: "0" }, [
      { item_id: "F1", partner_id: "LP-01", category: "MANAGEMENT_FEE", reported_amount: "400000.01" },
    ]);
    expect(strict.status).toBe("DISAGREEMENTS_FOUND");
  });

  test("missing offset line in GROSS mode is flagged as DISAGREEMENT", () => {
    const terms: FeeTermSheetInput = {
      fund_id: "F-MO",
      fund_name: "Missing Offset Fund",
      period_label: "2026-Q3",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      fee_line_basis: "GROSS",
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000" }],
      portfolio_fee_items: [
        { item_id: "T1", portfolio_company: "Co", fee_type: "TRANSACTION", gross_amount: "100000" },
      ],
    };
    const report = verifyFeeNotice(terms, [
      { item_id: "F1", partner_id: "LP-01", category: "MANAGEMENT_FEE", reported_amount: "500000.00" },
    ]);
    expect(report.status).toBe("DISAGREEMENTS_FOUND");
    expect(report.items.some((i) => i.itemId === "MISSING-OFFSET-LP-01")).toBe(true);
    expect(report.totalMaterialVariance).toBe("100000.00");
  });
});
