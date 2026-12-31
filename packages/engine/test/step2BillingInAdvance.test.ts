import { describe, expect, test } from "bun:test";
import { computePeriodFees, runRuleTest, type FeeTermSheetInput } from "../src/index.ts";
import { causeCandidatePatches, causeLabel } from "../src/causes.ts";

/**
 * Step 2 hand-worked cases (docs/caliper-final-plan-v7.md):
 * Q3 2026 (2026-07-01..2026-09-30, 92 days), ACT/365,
 * $100,000,000 committed, $60,000,000 invested, 2% pre -> 1.5% post on 2026-08-15.
 *
 * - Split by days:
 *     Pre:  100,000,000 * 0.02 * (46/365) = 252,054.7945... -> 252,054.79
 *     Post:  60,000,000 * 0.015 * (46/365) = 113,424.6575... -> 113,424.66
 *     Total: 365,479.45
 * - Opening basis and rate for whole period:
 *     100,000,000 * 0.02 * (92/365) = 504,109.5890... -> 504,109.59
 * - Already stepped down, $20m sold on 2026-08-01, first-day basis ($60m snapshot at 2026-07-01):
 *     60,000,000 * 0.015 * (92/365) = 226,849.3150... -> 226,849.32
 */
const BASE_Q3: FeeTermSheetInput = {
  fund_id: "STEP2-Q3",
  fund_name: "Step 2 Hand-Worked Fund",
  period_label: "Q3 2026",
  period_start: "2026-07-01",
  period_end: "2026-09-30",
  billing_timing: "IN_ADVANCE",
  fee_basis_pre_step_down: "COMMITTED_CAPITAL",
  fee_basis_post_step_down: "INVESTED_CAPITAL",
  annual_fee_rate_pre: "0.02",
  annual_fee_rate_post: "0.015",
  step_down_trigger: "INVESTMENT_PERIOD_END",
  step_down_date: "2026-08-15",
  day_count: "ACT/365",
  offset_percentage: "0",
  offset_sources: [],
  partners: [{ partner_id: "LP-1", commitment_usd: "100000000" }],
  portfolio_fee_items: [
    {
      item_id: "INV-1",
      portfolio_company: "Alpha Co",
      fee_type: "OTHER",
      gross_amount: "0",
      lpa_basis_amount: "60000000",
      effective_date: "2024-03-01",
      event_type: "ACQUISITION",
    },
  ],
};

describe("Step 2: billing in advance (engine)", () => {
  test("hand-worked: split by days gives $365,479.45", () => {
    const res = computePeriodFees({
      ...BASE_Q3,
      step_down_period_rule: "SPLIT_BY_DAYS",
    });
    expect(res.status).toBe("OK");
    expect(res.notModelled).toHaveLength(0);
    expect(res.totalNetFee).toBe("365479.45");
    expect(res.partners[0]!.netFee).toBe("365479.45");
  });

  test("hand-worked: opening basis for whole period gives $504,109.59", () => {
    const res = computePeriodFees({
      ...BASE_Q3,
      step_down_period_rule: "OPENING_WHOLE_PERIOD",
    });
    expect(res.status).toBe("OK");
    expect(res.notModelled).toHaveLength(0);
    expect(res.totalNetFee).toBe("504109.59");
    expect(res.partners[0]!.netFee).toBe("504109.59");
  });

  test("opening whole period does not require invested capital items when pre-basis is committed", () => {
    const res = computePeriodFees({
      ...BASE_Q3,
      step_down_period_rule: "OPENING_WHOLE_PERIOD",
      portfolio_fee_items: [],
    });
    expect(res.status).toBe("OK");
    expect(res.totalNetFee).toBe("504109.59");
  });

  test("hand-worked: already stepped down, $60m first-day snapshot gives $226,849.32", () => {
    // Sale of $20m on 2026-08-01 is after period_start (2026-07-01), so under
    // first-day basis the full $60m is held on the first day of Q3 2026.
    const res = computePeriodFees({
      ...BASE_Q3,
      step_down_date: "2026-06-30",
      // No step_down_period_rule needed because step-down is not inside the period.
      portfolio_fee_items: [
        {
          item_id: "INV-1",
          portfolio_company: "Alpha Co",
          fee_type: "OTHER",
          gross_amount: "0",
          lpa_basis_amount: "60000000",
          effective_date: "2026-07-01",
          event_type: "ACQUISITION",
        },
      ],
    });
    expect(res.status).toBe("OK");
    expect(res.notModelled).toHaveLength(0);
    expect(res.totalNetFee).toBe("226849.32");
    expect(res.partners[0]!.netFee).toBe("226849.32");
  });

  test("hand-worked: step-down rule unanswered / other / not sure returns NOT_MODELLED", () => {
    for (const rule of [undefined, null, "OTHER", "NOT_SURE"] as const) {
      const res = computePeriodFees({
        ...BASE_Q3,
        ...(rule === undefined ? {} : { step_down_period_rule: rule }),
      });
      expect(res.status).toBe("NOT_MODELLED");
      expect(res.notModelled.some((n) => n.field === "step_down_period_rule")).toBe(true);
      expect(res.partners).toHaveLength(0);
    }
  });

  test("IN_ADVANCE without a mid-period step-down works with no NOT_MODELLED warning", () => {
    const res = computePeriodFees({
      fund_id: "TCW-LIKE",
      fund_name: "TCW-like Advance Fund",
      period_label: "2017 Q1",
      period_start: "2017-01-01",
      period_end: "2017-03-31",
      billing_timing: "IN_ADVANCE",
      step_down_trigger: "NONE",
      annual_fee_rate_pre: "0.015",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      day_count: "QUARTERLY_1_4",
      offset_percentage: "0",
      offset_sources: [],
      partners: [{ partner_id: "ALL", commitment_usd: "2013469800" }],
    });
    expect(res.status).toBe("OK");
    expect(res.notModelled).toHaveLength(0);
    expect(res.totalNetFee).toBe("7550511.75");
  });

  test("IN_ARREARS still refuses OTHER / NOT_SURE step_down_period_rule", () => {
    for (const rule of ["OTHER", "NOT_SURE"] as const) {
      const res = computePeriodFees({
        ...BASE_Q3,
        billing_timing: "IN_ARREARS",
        step_down_period_rule: rule,
      });
      expect(res.status).toBe("NOT_MODELLED");
      expect(res.notModelled.some((n) => n.field === "step_down_period_rule")).toBe(true);
    }
  });

  test("cause finder detects SPLIT_BY_DAYS billed when OPENING_WHOLE_PERIOD is agreed", () => {
    const terms: FeeTermSheetInput = {
      ...BASE_Q3,
      step_down_period_rule: "OPENING_WHOLE_PERIOD",
    };
    const patches = causeCandidatePatches(terms);
    expect(patches.some(([code]) => code === "STEP_DOWN_SPLIT_BY_DAYS")).toBe(true);
    expect(patches.some(([code]) => code === "STEP_DOWN_IGNORED")).toBe(false);
    expect(causeLabel("STEP_DOWN_SPLIT_BY_DAYS")).toContain("split by days");

    const report = runRuleTest(terms, "LP-1", "365479.45");
    expect(report.verdict).toBe("SINGLE_CAUSE");
    expect(report.singleMatches).toEqual(["STEP_DOWN_SPLIT_BY_DAYS"]);
  });

  test("cause finder detects OPENING_WHOLE_PERIOD (as STEP_DOWN_IGNORED) when SPLIT_BY_DAYS is agreed", () => {
    const terms: FeeTermSheetInput = {
      ...BASE_Q3,
      step_down_period_rule: "SPLIT_BY_DAYS",
    };
    const report = runRuleTest(terms, "LP-1", "504109.59");
    expect(report.verdict).toBe("SINGLE_CAUSE");
    expect(report.singleMatches).toEqual(["STEP_DOWN_IGNORED"]);
  });
});
