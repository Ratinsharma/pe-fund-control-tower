import { describe, expect, test } from "bun:test";
import { computePeriodFees, type FeeTermSheetInput } from "@caliper/engine";
import { EMPTY_FACTS, preparePeriod, type PeriodFacts } from "../src/facts.ts";
import { EMPTY_TIE_OUT, tieOut, type TieOutInput } from "../src/tieOut.ts";

/**
 * Claude Opus final, step 1: stop wrong verdicts. Hand-worked throughout.
 *
 * One LP: $10m commitment in a $500m fee-paying fund = 2% share.
 * Committed basis, 2%/yr, quarter: gross = $10m x 2% / 4 = $50,000.
 */
const TERMS: FeeTermSheetInput = {
  fund_id: "F",
  fund_name: "F",
  period_label: "Q1 2027",
  period_start: "2027-01-01",
  period_end: "2027-03-31",
  fee_basis_pre_step_down: "COMMITTED_CAPITAL",
  annual_fee_rate_pre: "0.02",
  step_down_trigger: "NONE",
  day_count: "QUARTERLY_1_4",
  basis_level: "SECURITY_LEVEL",
  offset_percentage: "1",
  partners: [{ partner_id: "LP-01", commitment_usd: "10000000" }],
};

const facts = (patch: Partial<PeriodFacts>): PeriodFacts => ({
  ...EMPTY_FACTS,
  billingTiming: "IN_ARREARS",
  offsetAnswer: "NO",
  waiverAnswer: "NO",
  lateInvestorAnswer: "NO",
  ...patch,
});

const INCOME_1M = {
  creditDate: "2027-02-01",
  company: "Portfolio Co",
  feeType: "MONITORING" as const,
  amount: "1000000",
  document: "Notice",
  page: "1",
};

describe("fund-level credits/waivers scale to the investor share", () => {
  test("right bill not called wrong: $1m fund income, LP share 2% = $20,000 credit, net $30,000", () => {
    const p = preparePeriod(
      TERMS,
      facts({
        offsetAnswer: "YES",
        companyFees: [INCOME_1M],
        creditScope: "FUND_TOTAL",
        fundFeePayingCommitments: "500000000",
      }),
    );
    expect(p.problems).toEqual([]);
    // Gross $50,000 - 2% x $1,000,000 x 100% offset = $30,000. Before the
    // fix the sole entered LP was credited the whole $1m (capped at gross).
    expect(computePeriodFees(p.terms).partners[0]!.netFee).toBe("30000.00");
    expect(computePeriodFees(p.terms).partners[0]!.appliedOffset).toBe("20000.00");
  });

  test("entered-investors credit is not scaled: $20,000 entered share, net $30,000", () => {
    const p = preparePeriod(
      TERMS,
      facts({
        offsetAnswer: "YES",
        companyFees: [{ ...INCOME_1M, amount: "20000" }],
        creditScope: "ENTERED_INVESTORS",
      }),
    );
    expect(p.problems).toEqual([]);
    expect(computePeriodFees(p.terms).partners[0]!.netFee).toBe("30000.00");
  });

  test("credit scope unanswered or not sure: no verdict, never assumed entered share", () => {
    for (const creditScope of ["", "NOT_SURE"] as const) {
      const p = preparePeriod(TERMS, facts({ offsetAnswer: "YES", companyFees: [INCOME_1M], creditScope }));
      expect(p.problems.map((x) => x.id)).toContain("credit_scope");
    }
  });

  test("fund-total credit without fund fee-paying commitments: no verdict", () => {
    const p = preparePeriod(
      TERMS,
      facts({ offsetAnswer: "YES", companyFees: [INCOME_1M], creditScope: "FUND_TOTAL" }),
    );
    expect(p.problems.map((x) => x.id)).toContain("fund_fee_paying_commitments");
  });

  test("$500k fund waiver, LP share 2% = $10,000 waived, net $40,000", () => {
    const p = preparePeriod(
      TERMS,
      facts({
        waiverAnswer: "YES",
        waiverAmount: "500000",
        waiverDocument: "Notice",
        waiverPage: "2",
        waiverSharedByCommitment: "YES",
        waiverScope: "FUND_TOTAL",
        fundFeePayingCommitments: "500000000",
      }),
    );
    expect(p.problems).toEqual([]);
    expect(computePeriodFees(p.terms).partners[0]!.waiverApplied).toBe("10000.00");
    expect(computePeriodFees(p.terms).partners[0]!.netFee).toBe("40000.00");
  });

  test("waiver scope unanswered: no verdict", () => {
    const p = preparePeriod(
      TERMS,
      facts({
        waiverAnswer: "YES",
        waiverAmount: "500000",
        waiverDocument: "Notice",
        waiverPage: "2",
        waiverSharedByCommitment: "YES",
      }),
    );
    expect(p.problems.map((x) => x.id)).toContain("waiver_scope");
  });
});

describe("advance vs arrears is asked, never assumed", () => {
  test("unanswered and not sure block; advance without step-down works", () => {
    for (const billingTiming of ["", "NOT_SURE"] as const) {
      const p = preparePeriod(TERMS, facts({ billingTiming }));
      expect(p.problems.map((x) => x.id)).toContain("billing_timing");
      // Fail-closed even if a caller ignores problems: engine must refuse.
      expect(computePeriodFees(p.terms).status).toBe("NOT_MODELLED");
    }
    const adv = preparePeriod(TERMS, facts({ billingTiming: "IN_ADVANCE" }));
    expect(adv.problems).toEqual([]);
    expect(computePeriodFees(adv.terms).partners[0]!.netFee).toBe("50000.00");
  });

  test("arrears passes: gross $50,000 for the quarter", () => {
    const p = preparePeriod(TERMS, facts({}));
    expect(p.problems).toEqual([]);
    expect(computePeriodFees(p.terms).partners[0]!.netFee).toBe("50000.00");
  });
});

describe("rate caps and percent traps in the engine", () => {
  test("annual rate above 10%/yr refused, incl. percent trap 2 (=200%)", () => {
    for (const annual_fee_rate_pre of ["0.11", "2"]) {
      const r = computePeriodFees({ ...TERMS, annual_fee_rate_pre });
      expect(r.status).toBe("NOT_MODELLED");
      expect(r.notModelled.some((n) => n.field === "annual_fee_rate_pre")).toBe(true);
    }
  });

  test("offset percent trap 80 (=8000%) refused; 0.8 is the stored form", () => {
    const r = computePeriodFees({ ...TERMS, offset_percentage: "80" });
    expect(r.status).toBe("NOT_MODELLED");
    expect(r.notModelled.some((n) => n.field === "offset_percentage")).toBe(true);
    const p = preparePeriod({ ...TERMS, offset_percentage: "80" }, facts({ offsetAnswer: "YES", noIncomeThisPeriod: true }));
    expect(p.problems.find((x) => x.id === "offset_percentage")!.message).toContain("0.8");
  });

  test("per-investor rate override above 10%/yr refused", () => {
    expect(() =>
      computePeriodFees({
        ...TERMS,
        partners: [{ partner_id: "LP-01", commitment_usd: "10000000", fee_rate_override: "0.5" }],
      }),
    ).toThrow("fee_rate_override");
  });

  test("fund ownership share percent trap 80 refused", () => {
    const r = computePeriodFees({
      ...TERMS,
      portfolio_fee_items: [
        { item_id: "I1", portfolio_company: "Co", fee_type: "MONITORING", gross_amount: "1000", fund_ownership_share: "80" },
      ],
    });
    expect(r.status).toBe("NOT_MODELLED");
    expect(r.notModelled.some((n) => n.field === "portfolio_fee_items.fund_ownership_share")).toBe(true);
  });
});

/**
 * Tie-out hand-work: basis $80m x 1.5%/yr / 4 = $300,000 expected.
 * Filed 300 in $000 = $300,000. Offset and waiver disclosed as 0.
 */
const TIE: TieOutInput = {
  ...EMPTY_TIE_OUT,
  fundName: "Example",
  periodStart: "2027-01-01",
  periodEnd: "2027-03-31",
  basis: "INVESTED_CAPITAL",
  annualRate: "0.015",
  basisAmount: "80000000",
  basisDocument: "Accounts",
  basisPage: "12",
  filedFee: "300",
  feeDocument: "Accounts",
  feePage: "30",
  roundingUnit: "1000",
  offsetDisclosed: "0",
  waiverDisclosed: "0",
  billingTiming: "IN_ARREARS",
};

describe("tie-out: blank is not zero, $000 cannot call a wrong fee right", () => {
  test("disclosed zeros match: $300,000 expected, $300,000 filed", () => {
    const r = tieOut(TIE);
    expect(r.problems).toEqual([]);
    expect(r.verdict).toBe("MATCH");
  });

  test("blank offset or waiver: no verdict and no number, even when figures line up", () => {
    for (const patch of [{ offsetDisclosed: "" }, { waiverDisclosed: "" }]) {
      const r = tieOut({ ...TIE, ...patch });
      expect(r.verdict).toBeNull();
      expect(r.expected).toBeNull();
      expect(r.problems.some((p) => p.id.endsWith("_not_disclosed"))).toBe(true);
    }
  });

  test("coarse $m rounding: filed 0 vs expected $300,000 is never MATCH", () => {
    // Tolerance would be ±$500,000, swallowing the whole $300,000 fee.
    const r = tieOut({ ...TIE, filedFee: "0", roundingUnit: "1000000" });
    expect(r.verdict).not.toBe("MATCH");
    expect(r.wording).toContain("too coarse");
  });

  test("filed fee entered unscaled with $000 unit is refused as a scale mix-up", () => {
    // 300000 x $000 = $300m filed against an $80m basis: impossible fee.
    const r = tieOut({ ...TIE, filedFee: "300000" });
    expect(r.verdict).toBeNull();
    expect(r.problems.some((p) => p.id === "filed_fee_scale")).toBe(true);
  });

  test("offset above the gross fee: no verdict (scale mix-up or carryforward, not modelled)", () => {
    const r = tieOut({ ...TIE, offsetDisclosed: "400000" });
    expect(r.verdict).toBeNull();
    expect(r.problems.some((p) => p.id === "offset_exceeds_gross")).toBe(true);
  });

  test("billing timing unanswered or not sure: no tie-out verdict; advance without step-down works", () => {
    for (const billingTiming of ["", "NOT_SURE"] as const) {
      const r = tieOut({ ...TIE, billingTiming });
      expect(r.verdict).toBeNull();
      expect(r.problems.some((p) => p.id === "billing_timing")).toBe(true);
    }
    const adv = tieOut({ ...TIE, billingTiming: "IN_ADVANCE" });
    expect(adv.problems).toEqual([]);
    expect(adv.verdict).toBe("MATCH");
  });

  test("near-tie tolerance above 10% refused; annual rate percent trap refused", () => {
    expect(tieOut({ ...TIE, nearTiePct: "50" }).problems.some((p) => p.id === "near_tie_pct")).toBe(true);
    const r = tieOut({ ...TIE, annualRate: "1.5" });
    expect(r.verdict).toBeNull();
    expect(r.problems.find((p) => p.id === "rate")!.message).toContain("0.015");
  });
});
