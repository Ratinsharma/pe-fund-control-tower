import { describe, expect, test } from "bun:test";
import {
  backsolveRoundDiscount,
  computeDailyFeeSeries,
  computeQuarterBridge,
  evaluateOpenQuestionReadings,
  findCausePair,
  testRuleHypotheses,
} from "../src/diagnostics.ts";
import { computePeriodFeesForComparison } from "../src/feeEngine.ts";
import type { FeeTermSheetInput } from "../src/types.ts";

describe("diagnostics: rule tests, cause pairs, open questions & daily series", () => {
  test("findCausePair identifies a unique two-mistake combination", () => {
    const terms: FeeTermSheetInput = {
      fund_id: "PAIR-1",
      fund_name: "Pair Fund",
      period_label: "Q3 2026",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "COMMITTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      annual_fee_rate_post: "0.02",
      step_down_trigger: "NONE",
      day_count: "ACT/365",
      fee_waiver_amount: "50000.00",
      partners: [
        {
          partner_id: "LP-01",
          commitment_usd: "100000000.00",
          fee_discount_pct: "0.05",
        },
      ],
    };
    // Correct fee: 100m * 0.02 * 0.95 * 92/365 - 50,000 = 428,904.11
    // Both mistakes applied (discount ignored AND waiver ignored):
    // 100m * 0.02 * 92/365 = 504,109.59
    const bothWrong = computePeriodFeesForComparison({
      ...terms,
      fee_waiver_amount: "0",
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000.00", fee_discount_pct: "0" }],
    }).partners[0]!.netFee;
    expect(bothWrong).toBe("504109.59");

    const single = testRuleHypotheses(terms, "LP-01", bothWrong);
    expect(single.some((r) => r.matchesBilled)).toBe(false);

    const pair = findCausePair(terms, "LP-01", bothWrong);
    expect(pair.status).toBe("MATCHED_PAIR");
    expect(pair.pair?.first).toBe("DISCOUNT_NOT_APPLIED");
    expect(pair.pair?.second).toBe("WAIVER_NOT_APPLIED");
  });

  test("evaluateOpenQuestionReadings computes exact range for LP-11 readings", () => {
    const terms: FeeTermSheetInput = {
      fund_id: "LP11",
      fund_name: "Open Question Fund",
      period_label: "Q3 2026",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "COMMITTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      annual_fee_rate_post: "0.02",
      step_down_trigger: "NONE",
      day_count: "ACT/365",
      partners: [{ partner_id: "LP-11", commitment_usd: "43500000.00" }],
    };
    const range = evaluateOpenQuestionReadings(terms, "LP-11", [
      {
        label: "No discount",
        patch: { partners: [{ partner_id: "LP-11", commitment_usd: "43500000.00", fee_discount_pct: "0" }] },
      },
      {
        label: "5% discount",
        patch: { partners: [{ partner_id: "LP-11", commitment_usd: "43500000.00", fee_discount_pct: "0.05" }] },
      },
    ]);
    expect(range.readings).toHaveLength(2);
    expect(range.lowNetFee).toBe("208323.29");
    expect(range.highNetFee).toBe("219287.67");
  });

  test("computeDailyFeeSeries returns 92 exact daily entries for Q3 2026", () => {
    const series = computeDailyFeeSeries(
      {
        fund_id: "DAILY",
        fund_name: "Daily Fund",
        period_label: "Q3 2026",
        period_start: "2026-07-01",
        period_end: "2026-09-30",
        fee_basis_pre_step_down: "COMMITTED_CAPITAL",
        fee_basis_post_step_down: "COMMITTED_CAPITAL",
        annual_fee_rate_pre: "0.02",
        annual_fee_rate_post: "0.02",
        step_down_trigger: "NONE",
        day_count: "ACT/365",
        partners: [{ partner_id: "LP-01", commitment_usd: "36500000.00" }],
      },
      "LP-01",
    );
    expect(series).toHaveLength(92);
    expect(series[0]!.dailyFee).toBe("2000.00");
    expect(series[91]!.cumulativeFee).toBe("184000.00");
    expect(series[0]!.basisAmount).toBe("36500000.00");
    expect(series[0]!.annualRate).toBe("0.02");
    expect(series[0]!.events).toEqual([]);
  });

  test("computeDailyFeeSeries records acquisition events on their date", () => {
    const series = computeDailyFeeSeries(
      {
        fund_id: "DAILY-EV",
        fund_name: "Daily Event Fund",
        period_label: "Q3 2026",
        period_start: "2026-07-01",
        period_end: "2026-09-30",
        fee_basis_pre_step_down: "COMMITTED_CAPITAL",
        fee_basis_post_step_down: "COMMITTED_CAPITAL",
        annual_fee_rate_pre: "0.02",
        annual_fee_rate_post: "0.02",
        step_down_trigger: "NONE",
        day_count: "ACT/365",
        partners: [{ partner_id: "LP-01", commitment_usd: "36500000.00" }],
        portfolio_fee_items: [
          {
            deal_id: "D-1",
            portfolio_company: "Alpha Co",
            invested_cost_usd: "10000000.00",
            event_type: "ACQUISITION",
            effective_date: "2026-08-15",
          },
        ],
      },
      "LP-01",
    );
    const aug15 = series.find((p) => p.date === "2026-08-15")!;
    expect(aug15.events).toEqual(["ACQUISITION:Alpha Co"]);
  });

  test("EXCUSED_INVESTMENT_LEFT_IN hypothesis matches bill that forgot exclusion", () => {
    const terms: FeeTermSheetInput = {
      fund_id: "EXC-1",
      fund_name: "Excused Fund",
      period_label: "Q3 2026",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      fee_basis_pre_step_down: "INVESTED_CAPITAL",
      fee_basis_post_step_down: "INVESTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      annual_fee_rate_post: "0.02",
      step_down_trigger: "NONE",
      day_count: "ACT/365",
      partners: [
        {
          partner_id: "LP-01",
          commitment_usd: "100000000.00",
          excused_deal_ids: ["D-1"],
        },
      ],
      portfolio_fee_items: [
        { deal_id: "D-1", portfolio_company: "Excused Co", invested_cost_usd: "36500000.00" },
        { deal_id: "D-2", portfolio_company: "Active Co", invested_cost_usd: "36500000.00" },
      ],
    };
    const billed = computePeriodFeesForComparison({
      ...terms,
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000.00", excused_deal_ids: [] }],
    }).partners[0]!.netFee;
    const results = testRuleHypotheses(terms, "LP-01", billed);
    const hit = results.find((r) => r.code === "EXCUSED_INVESTMENT_LEFT_IN");
    expect(hit).toBeDefined();
    expect(hit!.matchesBilled).toBe(true);
  });

  test("backsolveRoundDiscount detects a 10% side-letter discount and misses random figures", () => {
    const terms: FeeTermSheetInput = {
      fund_id: "DISC-1",
      fund_name: "Discount Fund",
      period_label: "Q3 2026",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "COMMITTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      annual_fee_rate_post: "0.02",
      step_down_trigger: "NONE",
      day_count: "ACT/365",
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000.00", fee_discount_pct: "0" }],
    };
    const found = backsolveRoundDiscount(terms, "LP-01", "453698.63");
    expect(found.matched).toBe(true);
    expect(found.discountPct).toBe("0.1");
    expect(found.predictedNetFee).toBe("453698.63");

    const missed = backsolveRoundDiscount(terms, "LP-01", "412345.67");
    expect(missed.matched).toBe(false);
    expect(missed.discountPct).toBeNull();
  });

  test("computeQuarterBridge reconciles exactly across days, rate, discount, waiver, and true-up", () => {
    const prior: FeeTermSheetInput = {
      fund_id: "BR-1",
      fund_name: "Bridge Fund",
      period_label: "Q3 2026",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "COMMITTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      annual_fee_rate_post: "0.02",
      step_down_trigger: "NONE",
      day_count: "ACT/365",
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000.00" }],
    };
    const current: FeeTermSheetInput = {
      ...prior,
      period_label: "Q4 2026",
      period_start: "2026-10-01",
      period_end: "2026-12-31",
      annual_fee_rate_pre: "0.015",
      annual_fee_rate_post: "0.015",
      fee_waiver_amount: "25000.00",
      prior_period_true_up: "-1000.00",
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000.00", fee_discount_pct: "0.05" }],
    };
    const bridge = computeQuarterBridge(prior, current, "LP-01");
    expect(bridge.reconciled).toBe(true);
    expect(bridge.steps.map((s) => s.label)).toEqual([
      "days",
      "rate",
      "basis",
      "discounts",
      "credits",
      "waiver",
      "true_up",
    ]);
  });
});
