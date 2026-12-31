import { describe, expect, test } from "bun:test";
import { runRuleTest } from "../src/ruleTest.ts";
import type { FeeTermSheetInput } from "../src/types.ts";

describe("rule test export", () => {
  test("sample LP-02: step-down ignored lands exactly, others miss or no effect", () => {
    // Sample fund (apps/caliper sampleFund.ts), hand-worked:
    // $100m commitment, $60m invested, Q3 2026 (92 days, ACT/365),
    // 2% on commitment to 15 Aug, then 1.5% on invested cost.
    // Correct $365,479.45; billed $504,109.59; difference $138,630.14.
    // Step-down ignored: 100m x 2% x 92/365 = $504,109.59 — lands exact.
    const terms: FeeTermSheetInput = {
      fund_id: "NORTHSTAR-IV",
      fund_name: "Northstar Buyout IV (Invented Sample)",
      period_label: "Q3 2026",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "INVESTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      annual_fee_rate_post: "0.015",
      step_down_trigger: "INVESTMENT_PERIOD_END",
      step_down_date: "2026-08-15",
      day_count: "ACT/365",
      rounding_tolerance_per_lp: "0.05",
      partners: [{ partner_id: "LP-02", commitment_usd: "100000000.00" }],
      portfolio_fee_items: [
        {
          item_id: "INV-1",
          portfolio_company: "Meridian Industrial (Invented)",
          fee_type: "OTHER",
          gross_amount: "0",
          lpa_basis_amount: "60000000.00",
          effective_date: "2024-03-01",
          event_type: "ACQUISITION",
        },
      ],
    };
    const report = runRuleTest(terms, "LP-02", "504109.59");
    expect(report.correct).toBe("365479.45");
    expect(report.variance).toBe("138630.14");
    expect(report.verdict).toBe("SINGLE_CAUSE");
    expect(report.singleMatches).toEqual(["STEP_DOWN_IGNORED"]);
    const hit = report.tests.find((t) => t.code === "STEP_DOWN_IGNORED")!;
    expect(hit.recalculated).toBe("504109.59");
    expect(hit.missFromBilled).toBe("0.00");
    expect(hit.impactVsCorrect).toBe("138630.14");
    expect(hit.landing).toBe("EXACT");
    // Pairs not tested once a single rule lands.
    expect(report.pairs.status).toBe("NOT_TESTED_SINGLE_MATCH");
    // Every other test misses or has no effect; none is crowned.
    for (const t of report.tests) {
      if (t.code !== "STEP_DOWN_IGNORED") expect(t.landing).not.toBe("EXACT");
      expect(t.label.length).toBeGreaterThan(0);
    }
  });

  test("ambiguous pairs: all named, none crowned", () => {
    // Hand-worked, sole LP, QUARTERLY_1_4: gross 100m x 2% / 4 = $500,000.
    // Three independent $10,000 credits: waiver, offset (20k income x 50%),
    // prior-period true-up. Correct = 500k - 30k = $470,000.
    // Ignoring any one credit: $480,000 (misses billed by -$10,000).
    // Ignoring any two: $490,000 = billed. Three pairs fit — ambiguous.
    const terms: FeeTermSheetInput = {
      fund_id: "AMB-1",
      fund_name: "Ambiguous Pairs Fund",
      period_label: "Q1 2026",
      period_start: "2026-01-01",
      period_end: "2026-03-31",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "COMMITTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      annual_fee_rate_post: "0.02",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      offset_percentage: "0.5",
      fee_waiver_amount: "10000.00",
      prior_period_true_up: "-10000.00",
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000.00" }],
      portfolio_fee_items: [
        {
          item_id: "FEE-1",
          portfolio_company: "Acme (Invented)",
          fee_type: "TRANSACTION",
          gross_amount: "20000.00",
        },
      ],
    };
    const report = runRuleTest(terms, "LP-01", "490000.00");
    expect(report.correct).toBe("470000.00");
    expect(report.singleMatches).toEqual([]);
    expect(report.verdict).toBe("AMBIGUOUS_PAIRS");
    expect(report.pairs.status).toBe("AMBIGUOUS");
    expect(report.pairs.crowned).toBeNull();
    const pairKeys = report.pairs.matches.map((m) => [m.first, m.second].sort().join("+")).sort();
    expect(pairKeys).toEqual([
      "OFFSET_NOT_APPLIED+TRUE_UP_NOT_APPLIED",
      "OFFSET_NOT_APPLIED+WAIVER_NOT_APPLIED",
      "TRUE_UP_NOT_APPLIED+WAIVER_NOT_APPLIED",
    ]);
    for (const m of report.pairs.matches) {
      expect(m.recalculated).toBe("490000.00");
      expect(m.missFromBilled).toBe("0.00");
    }
  });

  test("unique pair crowned; near landing labelled, not exact", () => {
    // Diagnostics pair case, hand-worked: correct $428,904.11
    // (100m x 2% x 0.95 x 92/365 - 50k waiver); discount+waiver both
    // ignored = $504,109.59 billed. Unique pair.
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
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000.00", fee_discount_pct: "0.05" }],
    };
    const report = runRuleTest(terms, "LP-01", "504109.59");
    expect(report.verdict).toBe("PAIR_CAUSE");
    expect(report.pairs.crowned?.first).toBe("DISCOUNT_NOT_APPLIED");
    expect(report.pairs.crowned?.second).toBe("WAIVER_NOT_APPLIED");

    // Billed 3 cents off the pair: no exact fit, singles still miss.
    const near = runRuleTest(terms, "LP-01", "504109.62", { nearTolerance: "0.05" });
    expect(near.singleMatches).toEqual([]);
    expect(near.verdict).toBe("NOT_IDENTIFIED");
  });

  test("gross fee line uses feeLineGross instead of netFee", () => {
    // Sole LP, QUARTERLY_1_4, gross 100m x 2% / 4 = $500,000, offset 50% x 20k = $10,000.
    // Net fee = $490,000. Gross fee line = $500,000.
    // Billed = $500,000 on a GROSS line matches correct fee (no false OFFSET_NOT_APPLIED!).
    const terms: FeeTermSheetInput = {
      fund_id: "GROSS-1",
      fund_name: "Gross Line Fund",
      period_label: "Q1 2026",
      period_start: "2026-01-01",
      period_end: "2026-03-31",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "COMMITTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      annual_fee_rate_post: "0.02",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      fee_line_basis: "GROSS",
      offset_percentage: "0.5",
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000.00" }],
      portfolio_fee_items: [
        {
          item_id: "FEE-1",
          portfolio_company: "Acme",
          fee_type: "TRANSACTION",
          gross_amount: "20000.00",
        },
      ],
    };
    const report = runRuleTest(terms, "LP-01", "500000.00");
    expect(report.correct).toBe("500000.00");
    expect(report.variance).toBe("0.00");
    expect(report.singleMatches).not.toContain("OFFSET_NOT_APPLIED");

    // Caller option overrides when terms.fee_line_basis is omitted.
    const { fee_line_basis: _omitted, ...noBasisTerms } = terms;
    const overridden = runRuleTest(noBasisTerms, "LP-01", "500000.00", { feeLineBasis: "GROSS" });
    expect(overridden.correct).toBe("500000.00");
    expect(overridden.variance).toBe("0.00");
    expect(overridden.singleMatches).not.toContain("OFFSET_NOT_APPLIED");
  });
});
