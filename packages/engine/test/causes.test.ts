import { describe, expect, test } from "bun:test";
import { computePeriodFees } from "../src/feeEngine.ts";
import { verifyFeeNotice } from "../src/noticeVerifier.ts";
import type { FeeTermSheetInput } from "../src/types.ts";

const base: FeeTermSheetInput = {
  fund_id: "F",
  fund_name: "Fund",
  period_label: "P",
  period_start: "2026-07-01",
  period_end: "2026-09-30",
  fee_basis_pre_step_down: "COMMITTED_CAPITAL",
  fee_basis_post_step_down: "INVESTED_CAPITAL",
  annual_fee_rate_pre: "0.02",
  annual_fee_rate_post: "0.015",
  step_down_trigger: "INVESTMENT_PERIOD_END",
  step_down_date: "2026-08-15",
  day_count: "ACT/365",
  basis_level: "SECURITY_LEVEL",
  fee_line_basis: "NET",
  partners: [{ partner_id: "LP-1", commitment_usd: "100000000" }],
  portfolio_fee_items: [
    { item_id: "I1", portfolio_company: "A", fee_type: "OTHER", gross_amount: "0", lpa_basis_amount: "60000000" },
  ],
};

function check(terms: FeeTermSheetInput, billed: string) {
  const report = verifyFeeNotice(terms, [
    { item_id: "L1", partner_id: "LP-1", category: "MANAGEMENT_FEE", reported_amount: billed },
  ]);
  return { report, item: report.items[0]! };
}

describe("a cause is named only when it reproduces the bill", () => {
  test("ignored step-down is named", () => {
    const { item } = check(base, "504109.59");
    expect(item.causeCode).toBe("STEP_DOWN_IGNORED");
    expect(item.plainCause).toContain("step-down was ignored");
  });

  test("an unexplained amount stays unexplained", () => {
    const { item } = check(base, "400000.00");
    expect(item.causeCode).toBeNull();
    expect(item.plainCause).toBe("Cause not identified.");
  });

  test("forgotten write-down (SEC-style case)", () => {
    const terms: FeeTermSheetInput = {
      ...base,
      period_start: "2014-07-01",
      period_end: "2014-12-31",
      fee_basis_pre_step_down: "INVESTED_CAPITAL",
      step_down_trigger: "NONE",
      step_down_date: null,
      portfolio_fee_items: [
        {
          item_id: "I1",
          portfolio_company: "A",
          security_id: "S1",
          fee_type: "OTHER",
          gross_amount: "0",
          lpa_basis_amount: "103410000",
          write_down_amount: "3410000",
          effective_date: "2014-06-30",
          event_type: "WRITEDOWN",
        },
      ],
    };
    expect(check(terms, "1008219.18").report.status).toBe("VERIFIED");
    const { item } = check(terms, "1042599.45");
    expect(item.expectedAmount).toBe("1008219.18");
    expect(item.causeCode).toBe("WRITE_DOWN_IGNORED");
  });

  test("late step-down when the rate does not change is one cause, not two", () => {
    const terms: FeeTermSheetInput = {
      ...base,
      period_start: "2020-01-01",
      period_end: "2020-03-31",
      annual_fee_rate_post: "0.02",
      step_down_date: "2020-01-15",
    };
    expect(check(terms, "332054.79").report.status).toBe("VERIFIED");
    expect(check(terms, "498630.14").item.causeCode).toBe("STEP_DOWN_IGNORED");
  });

  test("omitted offset", () => {
    const terms: FeeTermSheetInput = {
      ...base,
      period_start: "2026-04-01",
      period_end: "2026-06-30",
      step_down_trigger: "NONE",
      step_down_date: null,
      offset_percentage: "1",
      portfolio_fee_items: [
        { item_id: "M1", portfolio_company: "A", fee_type: "MONITORING", gross_amount: "100000" },
      ],
    };
    expect(check(terms, "398630.14").report.status).toBe("VERIFIED");
    expect(check(terms, "498630.14").item.causeCode).toBe("OFFSET_NOT_APPLIED");
  });

  test("deferred-interest offset left out (TZP-style case)", () => {
    // $400m at 2% for a quarter: gross $2,000,000. Offset owed is the
    // $1,000,000 transaction fee plus $40,000 interest on deferring it at
    // 8% for six months, so the correct net fee is $960,000. Billing
    // $1,000,000 is exactly offsetting the principal and keeping the interest.
    const terms: FeeTermSheetInput = {
      ...base,
      period_start: "2023-01-01",
      period_end: "2023-03-31",
      step_down_trigger: "NONE",
      step_down_date: null,
      day_count: "QUARTERLY_1_4",
      offset_percentage: "1",
      partners: [{ partner_id: "LP-1", commitment_usd: "400000000" }],
      portfolio_fee_items: [
        { item_id: "T1", portfolio_company: "Gamma", fee_type: "TRANSACTION", gross_amount: "1000000" },
        { item_id: "T2", portfolio_company: "Gamma", fee_type: "DEFERRED_INTEREST", gross_amount: "40000" },
      ],
    };
    expect(check(terms, "960000.00").report.status).toBe("VERIFIED");
    const { item } = check(terms, "1000000.00");
    expect(item.expectedAmount).toBe("960000.00");
    expect(item.causeCode).toBe("DEFERRED_INTEREST_OFFSET_MISSING");
    expect(item.plainCause).toContain("Interest on deferred");
  });

  test("two rules that both fit are reported as not settled", () => {
    // 2027 is not a leap year, so ACT/365 and ACT/ACT give the same fee.
    const terms: FeeTermSheetInput = {
      ...base,
      period_start: "2027-01-01",
      period_end: "2027-03-31",
      step_down_trigger: "NONE",
      step_down_date: null,
      day_count: "ACT/360",
    };
    const { item } = check(terms, "493150.68");
    expect(item.causeCode).toBe("DAY_COUNT_ACT/365|DAY_COUNT_ACT/ACT");
    expect(item.plainCause).toStartWith("Cause not settled");
  });
});

describe("missing invested capital", () => {
  test("is not counted as zero", () => {
    const terms = { ...base, portfolio_fee_items: [] };
    const res = computePeriodFees(terms);
    expect(res.status).toBe("NOT_MODELLED");
    expect(res.partners).toEqual([]);
    expect(res.notModelled[0]!.reason).toContain("Invested capital is missing");
    const { report, item } = check(terms, "82191.78");
    expect(report.status).toBe("NOT_EVALUATED");
    expect(item).toMatchObject({ expectedAmount: null, variance: null, partnerWorking: null });
  });

  test("does not matter while the fee is on commitments", () => {
    expect(computePeriodFees({ ...base, step_down_date: "2027-01-31", portfolio_fee_items: [] }).status).toBe("OK");
  });
});

describe("rounding tolerance", () => {
  test("is compared exactly, as Python does", () => {
    // 862,000.00 x 0.06 / 400,000 = 0.1293. A 13 cent difference is over it.
    const terms: FeeTermSheetInput = {
      ...base,
      step_down_trigger: "NONE",
      step_down_date: null,
      day_count: "QUARTERLY_1_4",
      partners: [{ partner_id: "LP-1", commitment_usd: "172400000" }],
    };
    expect(check(terms, "862000.12").report.status).toBe("VERIFIED");
    expect(check(terms, "862000.13").report.status).toBe("DISAGREEMENTS_FOUND");
  });
});
