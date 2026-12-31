import { describe, expect, test } from "bun:test";
import { computePeriodFees, type FeeTermSheetInput } from "@caliper/engine";
import {
  EMPTY_FACTS,
  investmentError,
  periodLabel,
  preparePeriod,
  type CompanyFeeRow,
  type InvestmentRow,
  type PeriodFacts,
} from "../src/facts.ts";

/** $100m investor, 1.5% a year on invested capital, a quarter of the annual fee. */
const TERMS: FeeTermSheetInput = {
  fund_id: "F",
  fund_name: "F",
  period_label: "Q3 2026",
  period_start: "2026-07-01",
  period_end: "2026-09-30",
  fee_basis_pre_step_down: "INVESTED_CAPITAL",
  annual_fee_rate_pre: "0.02",
  step_down_trigger: "NONE",
  day_count: "ACT/365",
  basis_level: "SECURITY_LEVEL",
  offset_percentage: "1",
  partners: [{ partner_id: "LP-01", commitment_usd: "100000000" }],
};

const DEAL: InvestmentRow = {
  company: "Meridian",
  security: "A",
  purchaseDate: "2024-03-01",
  cost: "36500000",
  soldCost: "",
  soldDate: "",
  writtenDown: "",
  writtenDownDate: "",
  document: "Schedule",
  page: "1",
};

const INCOME: CompanyFeeRow = {
  creditDate: "2026-08-01",
  company: "Meridian",
  feeType: "MONITORING",
  amount: "10000",
  document: "Schedule",
  page: "2",
};

const facts = (patch: Partial<PeriodFacts>): PeriodFacts => ({
  ...EMPTY_FACTS,
  billingTiming: "IN_ARREARS",
  creditScope: "ENTERED_INVESTORS",
  offsetAnswer: "NO",
  investedTiming: "DAILY",
  waiverAnswer: "NO",
  lateInvestorAnswer: "NO",
  costScope: "ENTERED_INVESTORS",
  ...patch,
});

/** Net fee of the only investor. 36.5m x 2% / 365 is 2,000 a day, and Q3 has 92 days. */
function fee(f: PeriodFacts, terms = TERMS): string {
  const p = preparePeriod(terms, f);
  if (p.problems.length > 0) throw new Error(p.problems.map((x) => x.message).join(" | "));
  const calc = computePeriodFees(p.terms);
  if (calc.status === "NOT_MODELLED") throw new Error("not modelled");
  return calc.partners[0]!.netFee;
}

const problems = (f: PeriodFacts, terms = TERMS) => preparePeriod(terms, f).problems.map((p) => p.id);

describe("investments become the fee basis", () => {
  test("held for the whole quarter", () => {
    expect(fee(facts({ investments: [DEAL] }))).toBe("184000.00");
  });

  test("bought in the quarter counts from the purchase day", () => {
    expect(fee(facts({ investments: [{ ...DEAL, purchaseDate: "2026-09-01" }] }))).toBe("60000.00");
  });

  test("sold in the quarter stops counting on the sale day", () => {
    const sold = { ...DEAL, soldCost: "36500000", soldDate: "2026-07-11" };
    expect(fee(facts({ investments: [sold] }))).toBe("20000.00");
  });

  test("half sold: the rest keeps counting", () => {
    const half = { ...DEAL, soldCost: "18250000", soldDate: "2026-07-11" };
    expect(fee(facts({ investments: [half] }))).toBe("102000.00");
  });

  test("written down in the quarter uses the lower amount from that day", () => {
    const down = { ...DEAL, writtenDown: "18250000", writtenDownDate: "2026-07-11" };
    expect(fee(facts({ investments: [down] }))).toBe("102000.00");
  });

  test("a sale or write-down after the quarter changes nothing yet", () => {
    const later = { ...DEAL, soldCost: "36500000", soldDate: "2026-10-01" };
    expect(fee(facts({ investments: [later] }))).toBe("184000.00");
  });

  test("missing investments stop the result instead of counting as zero", () => {
    expect(problems(facts({}))).toContain("invested_capital");
  });

  // Hand-worked: 36.5m x 2% / 365 = 2,000 a day.
  test("bought and sold inside the same quarter counts only the days held", () => {
    const both = { ...DEAL, purchaseDate: "2026-07-20", soldCost: "36500000", soldDate: "2026-08-20" };
    expect(fee(facts({ investments: [both] }))).toBe("62000.00"); // 31 days
    // Half sold: 31 days at 2,000, then 42 days at 1,000.
    expect(fee(facts({ investments: [{ ...both, soldCost: "18250000" }] }))).toBe("104000.00");
    expect(fee(facts({ investments: [{ ...both, soldDate: "2026-07-20" }] }))).toBe("0.00");
  });

  test("bought and written down inside the same quarter", () => {
    const both = { ...DEAL, purchaseDate: "2026-07-20", writtenDown: "18250000", writtenDownDate: "2026-08-20" };
    expect(fee(facts({ investments: [both] }))).toBe("104000.00");
  });

  test("impossible rows are refused", () => {
    expect(investmentError({ ...DEAL, soldCost: "5", soldDate: "2020-01-01" })).toContain("before the purchase");
    expect(investmentError({ ...DEAL, soldCost: "36500001", soldDate: "2026-08-01" })).toContain("more than the cost");
    expect(investmentError({ ...DEAL, purchaseDate: "2026-02-30" })).toContain("real date");
    expect(investmentError({ ...DEAL, page: "" })).toContain("page");
  });

  test("asks whether cost includes investors who pay no fee, then scales it", () => {
    const terms = {
      ...TERMS,
      partners: [...TERMS.partners!, { partner_id: "GP", commitment_usd: "25000000", is_gp: true }],
    };
    expect(problems(facts({ investments: [DEAL] }), terms)).toEqual(["cost_scope"]);
    expect(fee(facts({ investments: [DEAL], costIncludesNonPaying: "YES" }), terms)).toBe("147200.00");
    expect(fee(facts({ investments: [DEAL], costIncludesNonPaying: "NO" }), terms)).toBe("184000.00");
  });
});

describe("income from portfolio companies", () => {
  const base = { investments: [DEAL] };

  test("unanswered and not sure both stop the result", () => {
    expect(problems(facts({ ...base, offsetAnswer: "" }))).toEqual(["offset"]);
    expect(problems(facts({ ...base, offsetAnswer: "NOT_SURE" }))).toEqual(["offset"]);
  });

  test("yes needs amounts, or a statement that there were none", () => {
    expect(problems(facts({ ...base, offsetAnswer: "YES" }))).toEqual(["offset_amounts"]);
    expect(fee(facts({ ...base, offsetAnswer: "YES", noIncomeThisPeriod: true }))).toBe("184000.00");
    expect(problems(facts({ ...base, offsetAnswer: "YES", noIncomeThisPeriod: true, companyFees: [INCOME] }))).toEqual([
      "offset_amounts",
    ]);
  });

  test("only income dated inside the quarter reduces the fee", () => {
    const outside = { ...INCOME, creditDate: "2026-06-30", amount: "99999" };
    expect(fee(facts({ ...base, offsetAnswer: "YES", companyFees: [INCOME, outside] }))).toBe("174000.00");
  });

  test("the credited share is applied", () => {
    const terms = { ...TERMS, offset_percentage: "0.8" };
    expect(fee(facts({ ...base, offsetAnswer: "YES", companyFees: [INCOME] }), terms)).toBe("176000.00");
  });

  test("answering no ignores a leftover percentage and amounts", () => {
    expect(fee(facts({ ...base, companyFees: [INCOME] }))).toBe("184000.00");
  });
});

describe("terms that would give a silent wrong answer", () => {
  test("step-down without a date, and rates typed as percent", () => {
    const f = facts({ investments: [DEAL] });
    expect(problems(f, { ...TERMS, step_down_trigger: "INVESTMENT_PERIOD_END", step_down_date: null })).toContain(
      "step_down_date",
    );
    expect(problems(f, { ...TERMS, annual_fee_rate_pre: "2" })).toContain("annual_fee_rate_pre");
    expect(problems(f, { ...TERMS, annual_fee_rate_pre: "" })).toContain("annual_fee_rate_pre");
  });

  test("the period label comes from the dates", () => {
    expect(periodLabel("2026-10-01", "2026-12-31")).toBe("Q4 2026");
    expect(periodLabel("2026-07-01", "2026-12-31")).toBe("1 Jul 2026 to 31 Dec 2026");
    expect(periodLabel("2026-12-31", "2026-07-01")).toBe("Period dates not valid");
  });
});

describe("known answers from the review, entered the way a user would", () => {
  const PARTNER = [{ partner_id: "LP-01", commitment_usd: "100000000" }];
  const stepped = {
    ...TERMS,
    fee_basis_pre_step_down: "COMMITTED_CAPITAL",
    fee_basis_post_step_down: "INVESTED_CAPITAL",
    annual_fee_rate_post: "0.02",
    step_down_trigger: "INVESTMENT_PERIOD_END",
    partners: PARTNER,
  } as FeeTermSheetInput;
  const deal = (cost: string, patch: Partial<InvestmentRow> = {}) => ({ ...DEAL, purchaseDate: "2010-01-01", cost, ...patch });

  test("after the investment period", () => {
    const terms = { ...TERMS, period_start: "2026-10-01", period_end: "2026-12-31", annual_fee_rate_pre: "0.015" };
    expect(fee(facts({ investments: [deal("60000000")] }), terms)).toBe("226849.32");
  });

  test("written-off investment left in", () => {
    const terms = { ...TERMS, period_start: "2014-07-01", period_end: "2014-12-31" };
    const off = deal("3410000", { security: "B", writtenDown: "3410000", writtenDownDate: "2014-06-30" });
    expect(fee(facts({ investments: [deal("100000000"), off] }), terms)).toBe("1008219.18");
  });

  test("step-down missed", () => {
    const terms = { ...stepped, period_start: "2020-01-01", period_end: "2020-03-31", step_down_date: "2020-01-15" };
    expect(fee(facts({ investments: [deal("60000000")] }), terms)).toBe("332054.79");
  });

  test("offset missed", () => {
    const terms = {
      ...TERMS,
      period_start: "2026-04-01",
      period_end: "2026-06-30",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
    } as FeeTermSheetInput;
    const income = { ...INCOME, creditDate: "2026-05-15", amount: "100000" };
    expect(fee(facts({ offsetAnswer: "YES", companyFees: [income] }), terms)).toBe("398630.14");
  });
});
