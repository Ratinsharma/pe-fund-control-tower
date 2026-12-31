import { describe, expect, test } from "bun:test";
import { computePeriodFees, type FeeTermSheetInput } from "@caliper/engine";
import { EMPTY_FACTS, preparePeriod, usesInvestedCapital, type PeriodFacts } from "../src/facts.ts";
import { tieOut, type TieOutInput } from "../src/tieOut.ts";

const Q3_TERMS: FeeTermSheetInput = {
  fund_id: "STEP2-UI",
  fund_name: "Step 2 Hand-Worked Fund",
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
  offset_percentage: "0",
  offset_sources: [],
  partners: [{ partner_id: "LP-1", commitment_usd: "100000000" }],
};

function advanceFacts(patch: Partial<PeriodFacts> = {}): PeriodFacts {
  return {
    ...EMPTY_FACTS,
    billingTiming: "IN_ADVANCE",
    investedTiming: "DAILY",
    costScope: "ENTERED_INVESTORS",
    waiverAnswer: "NO",
    lateInvestorAnswer: "NO",
    offsetAnswer: "NO",
    investments: [
      {
        company: "Alpha Co",
        security: "Senior",
        purchaseDate: "2024-03-01",
        cost: "60000000",
        soldCost: "",
        soldDate: "",
        writtenDown: "",
        writtenDownDate: "",
        document: "Schedule of Investments",
        page: "3",
      },
    ],
    ...patch,
  };
}

describe("Step 2: billing in advance (facts & preparePeriod)", () => {
  test("hand-worked: split by days gives $365,479.45", () => {
    const p = preparePeriod({ ...Q3_TERMS, step_down_period_rule: "SPLIT_BY_DAYS" }, advanceFacts());
    expect(p.problems).toEqual([]);
    expect(computePeriodFees(p.terms).totalNetFee).toBe("365479.45");
  });

  test("hand-worked: opening basis for whole period gives $504,109.59 without requiring invested capital", () => {
    const terms: FeeTermSheetInput = { ...Q3_TERMS, step_down_period_rule: "OPENING_WHOLE_PERIOD" };
    expect(usesInvestedCapital(terms)).toBe(false);
    const p = preparePeriod(terms, advanceFacts({ investments: [], investedTiming: "", costScope: "" }));
    expect(p.problems).toEqual([]);
    expect(computePeriodFees(p.terms).totalNetFee).toBe("504109.59");
  });

  test("hand-worked: already stepped down, $20m sold on 2026-08-01, first-day basis gives $226,849.32", () => {
    const terms: FeeTermSheetInput = { ...Q3_TERMS, step_down_date: "2026-06-30" };
    const p = preparePeriod(
      terms,
      advanceFacts({
        investedTiming: "FIRST_DAY",
        investments: [
          {
            company: "Alpha Co",
            security: "Senior",
            purchaseDate: "2024-03-01",
            cost: "60000000",
            soldCost: "20000000",
            soldDate: "2026-08-01",
            writtenDown: "",
            writtenDownDate: "",
            document: "Schedule of Investments",
            page: "3",
          },
        ],
      }),
    );
    expect(p.problems).toEqual([]);
    expect(computePeriodFees(p.terms).totalNetFee).toBe("226849.32");
  });

  test("first-day basis includes a purchase dated exactly on the first day of the period", () => {
    const terms: FeeTermSheetInput = { ...Q3_TERMS, step_down_date: "2026-06-30" };
    const onFirstDay = preparePeriod(
      terms,
      advanceFacts({
        investedTiming: "FIRST_DAY",
        investments: [
          {
            company: "Day-One Co",
            security: "Term Loan",
            purchaseDate: "2026-07-01",
            cost: "60000000",
            soldCost: "",
            soldDate: "",
            writtenDown: "",
            writtenDownDate: "",
            document: "Schedule",
            page: "4",
          },
        ],
      }),
    );
    expect(onFirstDay.problems).toEqual([]);
    expect(computePeriodFees(onFirstDay.terms).totalNetFee).toBe("226849.32");

    // A purchase dated the day after (2026-07-02) is excluded from the first-day basis.
    const dayAfter = preparePeriod(
      terms,
      advanceFacts({
        investedTiming: "FIRST_DAY",
        investments: [
          {
            company: "Day-Two Co",
            security: "Term Loan",
            purchaseDate: "2026-07-02",
            cost: "60000000",
            soldCost: "",
            soldDate: "",
            writtenDown: "",
            writtenDownDate: "",
            document: "Schedule",
            page: "4",
          },
        ],
      }),
    );
    expect(dayAfter.problems).toEqual([]);
    // No invested capital item on day 1 -> engine refuses because invested capital is missing.
    expect(computePeriodFees(dayAfter.terms).status).toBe("NOT_MODELLED");
  });

  test("step-down rule unanswered, OTHER, or NOT_SURE under IN_ADVANCE blocks with no verdict", () => {
    for (const rule of [undefined, "OTHER", "NOT_SURE"] as const) {
      const p = preparePeriod(
        { ...Q3_TERMS, ...(rule ? { step_down_period_rule: rule } : {}) },
        advanceFacts(),
      );
      expect(p.problems.some((x) => x.id === "step_down_period_rule")).toBe(true);
      expect(computePeriodFees(p.terms).status).toBe("NOT_MODELLED");
    }
  });

  test("split by days in advance with FIRST_DAY asks first day vs step-down date with no default", () => {
    const terms: FeeTermSheetInput = { ...Q3_TERMS, step_down_period_rule: "SPLIT_BY_DAYS" };

    for (const advanceSplitBasisDate of [undefined, "", "NOT_SURE"] as const) {
      const p = preparePeriod(
        terms,
        advanceFacts({
          investedTiming: "FIRST_DAY",
          advanceSplitBasisDate,
        }),
      );
      expect(p.problems.some((x) => x.id === "advance_split_basis_date")).toBe(true);
    }

    // With $20m bought on 2026-08-01 (between period start 07-01 and step-down 08-15):
    // - FIRST_DAY snapshot: $40m -> 100m*2%*46/365 + 40m*1.5%*46/365 = 252,054.79 + 75,616.44 = 327,671.23
    // - STEP_DOWN_DATE snapshot: $60m -> 100m*2%*46/365 + 60m*1.5%*46/365 = 252,054.79 + 113,424.66 = 365,479.45
    const investments = [
      {
        company: "Base Co",
        security: "A",
        purchaseDate: "2024-03-01",
        cost: "40000000",
        soldCost: "",
        soldDate: "",
        writtenDown: "",
        writtenDownDate: "",
        document: "Schedule",
        page: "1",
      },
      {
        company: "New Co",
        security: "B",
        purchaseDate: "2026-08-01",
        cost: "20000000",
        soldCost: "",
        soldDate: "",
        writtenDown: "",
        writtenDownDate: "",
        document: "Schedule",
        page: "2",
      },
    ];

    const firstDay = preparePeriod(
      terms,
      advanceFacts({ investedTiming: "FIRST_DAY", advanceSplitBasisDate: "FIRST_DAY", investments }),
    );
    expect(firstDay.problems).toEqual([]);
    expect(computePeriodFees(firstDay.terms).totalNetFee).toBe("327671.23");

    const stepDownDate = preparePeriod(
      terms,
      advanceFacts({ investedTiming: "FIRST_DAY", advanceSplitBasisDate: "STEP_DOWN_DATE", investments }),
    );
    expect(stepDownDate.problems).toEqual([]);
    expect(computePeriodFees(stepDownDate.terms).totalNetFee).toBe("365479.45");
  });
});

describe("Step 2: billing in advance (tie-out)", () => {
  const BASE_TIE: TieOutInput = {
    fundName: "TCW-like Fund",
    currency: "USD",
    periodStart: "2026-07-01",
    periodEnd: "2026-09-30",
    basis: "COMMITTED_CAPITAL",
    annualRate: "0.02",
    stepDownDate: "2026-08-15",
    rateAfter: "0.015",
    basisAmount: "100000000",
    basisDocument: "10-Q",
    basisPage: "12",
    totalCommitments: "100000000",
    filedFee: "437500",
    feeDocument: "10-Q",
    feePage: "12",
    roundingUnit: "1",
    offsetDisclosed: "0",
    waiverDisclosed: "0",
    billingTiming: "IN_ADVANCE",
    stepDownPeriodRule: "",
    nearTiePct: "",
    periodFraction: "QUARTER",
  };

  test("advance billing without mid-period step-down matches", () => {
    const r = tieOut({ ...BASE_TIE, stepDownDate: "", rateAfter: "", filedFee: "500000" });
    expect(r.problems).toEqual([]);
    expect(r.verdict).toBe("MATCH");
    expect(r.expected).toBe("500000.00");
  });

  test("advance billing with mid-period step-down blocks until stepDownPeriodRule is answered", () => {
    for (const rule of ["", "OTHER", "NOT_SURE"] as const) {
      const r = tieOut({ ...BASE_TIE, stepDownPeriodRule: rule });
      expect(r.verdict).toBeNull();
      expect(r.problems.some((p) => p.id === "step_down_period_rule")).toBe(true);
    }
  });

  test("advance billing with SPLIT_BY_DAYS matches split fee", () => {
    // QUARTERLY_1_4 split at 2026-08-15 (46/92 and 46/92):
    // 100m * 2% * (1/8) + 100m * 1.5% * (1/8) = 250,000 + 187,500 = 437,500.00
    const r = tieOut({ ...BASE_TIE, stepDownPeriodRule: "SPLIT_BY_DAYS", filedFee: "437500" });
    expect(r.problems).toEqual([]);
    expect(r.verdict).toBe("MATCH");
    expect(r.expected).toBe("437500.00");
  });

  test("advance billing with OPENING_WHOLE_PERIOD matches opening fee", () => {
    // 100m * 2% * (1/4) = 500,000.00
    const r = tieOut({ ...BASE_TIE, stepDownPeriodRule: "OPENING_WHOLE_PERIOD", filedFee: "500000" });
    expect(r.problems).toEqual([]);
    expect(r.verdict).toBe("MATCH");
    expect(r.expected).toBe("500000.00");
  });
});
