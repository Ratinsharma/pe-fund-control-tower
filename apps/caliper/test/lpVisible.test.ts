import { describe, expect, test } from "bun:test";
import { computePeriodFees, verifyFeeNotice, type FeeTermSheetInput } from "@caliper/engine";
import { EMPTY_FACTS, preparePeriod, type InvestmentRow, type PeriodFacts } from "../src/facts.ts";
import { GP_ONLY_FACTS, gpFactsQuestion, reviewPeriod } from "../src/review.ts";
import { SAMPLE_BILL, SAMPLE_FACTS, SAMPLE_SOURCES, SAMPLE_TERMS } from "../src/sampleFund.ts";

/**
 * Claude Opus Max LP-visible cases, hand-worked.
 * LP commitment $10m in a $500m fund (2% share). Fund invested cost $300m.
 * LP share of cost = 2% x $300m = $6m. Fee 1.5%/yr, quarter = 0.375%.
 * Correct quarterly fee = $6m x 0.375% = $22,500.
 */
const TERMS: FeeTermSheetInput = {
  fund_id: "LP-VISIBLE",
  fund_name: "LP Visible Fund",
  period_label: "Q1 2027",
  period_start: "2027-01-01",
  period_end: "2027-03-31",
  fee_basis_pre_step_down: "INVESTED_CAPITAL",
  annual_fee_rate_pre: "0.015",
  step_down_trigger: "NONE",
  day_count: "QUARTERLY_1_4",
  basis_level: "SECURITY_LEVEL",
  offset_percentage: "1",
  partners: [{ partner_id: "LP-01", commitment_usd: "10000000" }],
};

const FUND_COST: InvestmentRow = {
  company: "Portfolio Co",
  security: "A",
  purchaseDate: "2024-01-01",
  cost: "300000000",
  soldCost: "",
  soldDate: "",
  writtenDown: "",
  writtenDownDate: "",
  document: "Schedule of investments",
  page: "1",
};

const facts = (patch: Partial<PeriodFacts>): PeriodFacts => ({
  ...EMPTY_FACTS,
  billingTiming: "IN_ARREARS",
  offsetAnswer: "NO",
  investedTiming: "DAILY",
  waiverAnswer: "NO",
  lateInvestorAnswer: "NO",
  investments: [FUND_COST],
  ...patch,
});

const bill = (amount: string) => [
  { item_id: "B1", partner_id: "LP-01", category: "MANAGEMENT_FEE" as const, reported_amount: amount },
];

describe("LP-share guard", () => {
  test("unanswered or not-sure scope blocks any verdict", () => {
    for (const costScope of ["", "NOT_SURE"] as const) {
      const p = preparePeriod(TERMS, facts({ costScope }));
      expect(p.problems.map((x) => x.id)).toContain("cost_share_scope");
    }
  });

  test("fund-total costs claimed as entered share are hard-blocked ($300m cost > $10m commitment)", () => {
    const p = preparePeriod(TERMS, facts({ costScope: "ENTERED_INVESTORS" }));
    expect(p.problems.map((x) => x.id)).toContain("cost_exceeds_commitments");
  });

  test("fund-total costs scale to the LP share: correct $22,500 is not flagged", () => {
    const p = preparePeriod(
      TERMS,
      facts({ costScope: "FUND_TOTAL", fundTotalCommitments: "500000000" }),
    );
    expect(p.problems).toEqual([]);
    // $300m x ($10m/$500m) = $6m basis; $6m x 1.5% / 4 = $22,500.
    expect(computePeriodFees(p.terms).partners[0]!.netFee).toBe("22500.00");
    const report = verifyFeeNotice(p.terms, bill("22500.00"));
    expect(report.items[0]!.variance).toBe("0.00");
    expect(report.items[0]!.coverageStatus).toBe("VERIFIED_FULL");
  });

  test("10x overbill ($225,000) is flagged overbilled, never underbilled", () => {
    const p = preparePeriod(
      TERMS,
      facts({ costScope: "FUND_TOTAL", fundTotalCommitments: "500000000" }),
    );
    const report = verifyFeeNotice(p.terms, bill("225000.00"));
    // Billed - expected = 225,000 - 22,500 = +202,500 (positive = overbilled).
    expect(report.items[0]!.variance).toBe("202500.00");
    expect(report.items[0]!.coverageStatus).toBe("DISAGREEMENT");
  });

  test("fund total below entered commitments is refused", () => {
    const p = preparePeriod(
      TERMS,
      facts({ costScope: "FUND_TOTAL", fundTotalCommitments: "5000000" }),
    );
    expect(p.problems.map((x) => x.id)).toContain("fund_total_commitments");
  });
});

describe("split verdict: arithmetic match is not a clean bill", () => {
  test("TZP disclosed-only: arithmetic matches, GP-only facts still surfaced with a draft question", () => {
    // Hand-worked: committed basis $400m fund, LP entered alone $400m for
    // arithmetic simplicity in this unit case; 2%/yr quarter = $2,000,000
    // gross. Disclosed transaction fee $1,000,000 offset at 100% =>
    // net $1,000,000 billed. Undisclosed deferred interest $40,000 would
    // make correct net $960,000, but Caliper cannot know it was withheld.
    const terms: FeeTermSheetInput = {
      ...TERMS,
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      partners: [{ partner_id: "LP-01", commitment_usd: "400000000" }],
    };
    const p = preparePeriod(terms, {
      ...facts({ investments: [] }),
      offsetAnswer: "YES",
      creditScope: "ENTERED_INVESTORS",
      companyFees: [
        {
          creditDate: "2027-02-01",
          company: "Portfolio Co",
          feeType: "TRANSACTION",
          amount: "1000000",
          document: "Notice",
          page: "1",
        },
      ],
    });
    expect(p.problems).toEqual([]);
    const report = verifyFeeNotice(p.terms, bill("1000000.00"));
    expect(report.items[0]!.variance).toBe("0.00");
    // The split verdict: match is arithmetic-only, and the GP-only facts
    // panel content + draft question exist and name deferred interest.
    expect(GP_ONLY_FACTS.join(" ")).toContain("interest on deferred fees");
    expect(gpFactsQuestion("LP Visible Fund", "Q1 2027")).toContain("deferred amounts and interest");
    expect(gpFactsQuestion("LP Visible Fund", "Q1 2027")).toContain("cannot verify facts that were not disclosed");
  });

  test("undisclosed write-down: arithmetic matches entered facts, write-down risk is listed", () => {
    // LP share cost $6m entered, no write-down disclosed: fee $22,500 as above.
    // A hidden $16m fund-level write-down (LP share $320k) would cut the fee
    // by $320k x 0.375% = $1,200; Caliper cannot see it, so it must say so.
    const p = preparePeriod(
      TERMS,
      facts({
        costScope: "ENTERED_INVESTORS",
        investments: [{ ...FUND_COST, cost: "6000000" }],
      }),
    );
    expect(p.problems).toEqual([]);
    const report = verifyFeeNotice(p.terms, bill("22500.00"));
    expect(report.items[0]!.variance).toBe("0.00");
    expect(GP_ONLY_FACTS.join(" ")).toContain("Write-downs or impairments");
  });
});

describe("sample fund unchanged", () => {
  test("still differs by $138,630.14", () => {
    const review = reviewPeriod(
      {
        version: 1,
        savedAt: "2026-10-01T10:00:00Z",
        savedBy: "Test",
        terms: SAMPLE_TERMS,
        sources: SAMPLE_SOURCES,
        facts: SAMPLE_FACTS,
      },
      {
        version: 1,
        savedAt: "2026-10-01T10:00:00Z",
        savedBy: "Test",
        fileName: "bill.csv",
        totalReported: "504109.59",
        items: SAMPLE_BILL,
      },
    );
    expect(review.problems).toEqual([]);
    // Billed $504,109.59 - correct $365,479.45 = $138,630.14.
    expect(review.report!.items[0]!.variance).toBe("138630.14");
  });
});
