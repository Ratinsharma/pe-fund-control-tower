import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computePeriodFees, type FeeTermSheetInput } from "@caliper/engine";
import { EMPTY_FACTS, preparePeriod, type PeriodFacts } from "../src/facts.ts";
import { openFundFile } from "../src/upgrade.ts";

const Q3_2026_INVESTED: FeeTermSheetInput = {
  fund_id: "INV-TIMING",
  fund_name: "Invested Timing Fund",
  period_label: "Q3 2026",
  period_start: "2026-07-01",
  period_end: "2026-09-30",
  fee_basis_pre_step_down: "INVESTED_CAPITAL",
  fee_basis_post_step_down: "INVESTED_CAPITAL",
  annual_fee_rate_pre: "0.02",
  annual_fee_rate_post: "0.02",
  step_down_trigger: "NONE",
  day_count: "ACT/365",
  partners: [{ partner_id: "LP-01", commitment_usd: "100000000.00" }],
};

const BASE_FACTS: PeriodFacts = {
  ...EMPTY_FACTS,
  billingTiming: "IN_ARREARS",
  waiverScope: "ENTERED_INVESTORS",
  offsetAnswer: "NO",
  investedTiming: "DAILY",
  waiverAnswer: "NO",
  lateInvestorAnswer: "NO",
  costScope: "ENTERED_INVESTORS",
};

describe("Part 1a: how invested capital is measured", () => {
  const investments = [
    {
      company: "Alpha Co",
      security: "A",
      purchaseDate: "2024-01-15",
      cost: "73000000.00",
      soldCost: "",
      soldDate: "",
      writtenDown: "",
      writtenDownDate: "",
      document: "Schedule",
      page: "1",
    },
    {
      company: "Beta Co",
      security: "B",
      purchaseDate: "2026-09-01",
      cost: "18250000.00",
      soldCost: "",
      soldDate: "",
      writtenDown: "",
      writtenDownDate: "",
      document: "Schedule",
      page: "2",
    },
  ];

  test("first day gives $368,000.00 and daily gives $398,000.00", () => {
    const firstDay = preparePeriod(Q3_2026_INVESTED, {
      ...BASE_FACTS,
      investedTiming: "FIRST_DAY",
      investments,
    });
    expect(firstDay.problems).toEqual([]);
    expect(computePeriodFees(firstDay.terms).totalNetFee).toBe("368000.00");

    const daily = preparePeriod(Q3_2026_INVESTED, {
      ...BASE_FACTS,
      investedTiming: "DAILY",
      investments,
    });
    expect(daily.problems).toEqual([]);
    expect(computePeriodFees(daily.terms).totalNetFee).toBe("398000.00");
  });

  test("unanswered or not sure blocks", () => {
    expect(
      preparePeriod(Q3_2026_INVESTED, { ...BASE_FACTS, investedTiming: "", investments }).problems.some(
        (p) => p.id === "invested_timing",
      ),
    ).toBe(true);
    expect(
      preparePeriod(Q3_2026_INVESTED, { ...BASE_FACTS, investedTiming: "NOT_SURE", investments }).problems.some(
        (p) => p.id === "invested_timing",
      ),
    ).toBe(true);
  });

  test("first day with mid-period step-down onto invested capital blocks as Not supported", () => {
    const stepped: FeeTermSheetInput = {
      ...Q3_2026_INVESTED,
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "INVESTED_CAPITAL",
      step_down_trigger: "INVESTMENT_PERIOD_END",
      step_down_date: "2026-08-15",
    };
    const res = preparePeriod(stepped, { ...BASE_FACTS, investedTiming: "FIRST_DAY", investments });
    expect(res.problems.some((p) => p.message.includes("Not supported"))).toBe(true);
  });
});

describe("Part 1b: fee waived by the manager", () => {
  const committed: FeeTermSheetInput = {
    ...Q3_2026_INVESTED,
    fee_basis_pre_step_down: "COMMITTED_CAPITAL",
    fee_basis_post_step_down: "COMMITTED_CAPITAL",
  };

  test("one investor $50,000 waived -> $454,109.59", () => {
    const prep = preparePeriod(committed, {
      ...BASE_FACTS,
      waiverAnswer: "YES",
      waiverAmount: "50000.00",
      waiverDocument: "Waiver Letter",
      waiverPage: "1",
      waiverSharedByCommitment: "YES",
    });
    expect(prep.problems).toEqual([]);
    expect(computePeriodFees(prep.terms).totalNetFee).toBe("454109.59");
  });

  test("two investors ($60m / $40m) $50,000 waived -> $272,465.75 and $181,643.84", () => {
    const prep = preparePeriod(
      {
        ...committed,
        partners: [
          { partner_id: "LP-01", commitment_usd: "60000000.00" },
          { partner_id: "LP-02", commitment_usd: "40000000.00" },
        ],
      },
      {
        ...BASE_FACTS,
        waiverAnswer: "YES",
        waiverAmount: "50000.00",
        waiverDocument: "Waiver Letter",
        waiverPage: "1",
        waiverSharedByCommitment: "YES",
      },
    );
    expect(prep.problems).toEqual([]);
    const calc = computePeriodFees(prep.terms);
    expect(calc.partners.find((p) => p.partnerId === "LP-01")?.netFee).toBe("272465.75");
    expect(calc.partners.find((p) => p.partnerId === "LP-02")?.netFee).toBe("181643.84");
  });

  test("waiver not shared by commitment blocks as Not supported", () => {
    const prep = preparePeriod(committed, {
      ...BASE_FACTS,
      waiverAnswer: "YES",
      waiverAmount: "50000.00",
      waiverDocument: "Waiver Letter",
      waiverPage: "1",
      waiverSharedByCommitment: "NO",
    });
    expect(prep.problems.some((p) => p.message.includes("Not supported"))).toBe(true);
  });
});

describe("Part 1e: two partial sales of the same investment", () => {
  test("two rows with separate cost and sale give exact hand-worked fee", () => {
    // 365-day year, Q3 2026 (92 days), rate 2%:
    // Part 1: $36,500,000 held 2024-01-01, sold 2026-08-01 -> 31 days (Jul 1..Jul 31)
    //   36,500,000 * 0.02 * 31/365 = $62,000.00
    // Part 2: $36,500,000 held 2024-01-01, sold 2026-09-01 -> 62 days (Jul 1..Aug 31)
    //   36,500,000 * 0.02 * 62/365 = $124,000.00
    // Total = $186,000.00
    const prep = preparePeriod(Q3_2026_INVESTED, {
      ...BASE_FACTS,
      investedTiming: "DAILY",
      investments: [
        {
          company: "Meridian",
          security: "Part 1",
          purchaseDate: "2024-01-01",
          cost: "36500000.00",
          soldCost: "36500000.00",
          soldDate: "2026-08-01",
          writtenDown: "",
          writtenDownDate: "",
          document: "Sale notice 1",
          page: "1",
        },
        {
          company: "Meridian",
          security: "Part 2",
          purchaseDate: "2024-01-01",
          cost: "36500000.00",
          soldCost: "36500000.00",
          soldDate: "2026-09-01",
          writtenDown: "",
          writtenDownDate: "",
          document: "Sale notice 2",
          page: "1",
        },
      ],
    });
    expect(prep.problems).toEqual([]);
    expect(computePeriodFees(prep.terms).totalNetFee).toBe("186000.00");
  });
});

describe("old pre-Brief-4 v2 file compatibility", () => {
  test("checks hash as saved before filling new fields as unanswered", async () => {
    const raw = readFileSync(join(import.meta.dir, "fixtures", "fund-v2-pre-brief4.caliper.json"), "utf8");
    const opened = await openFundFile(raw, "Alice");
    expect(opened.check.ok).toBe(true);
    const facts = opened.ws.termsVersions[0]!.facts;
    expect(facts.investedTiming).toBe("");
    expect(facts.waiverAnswer).toBe("");
    expect(facts.lateInvestorAnswer).toBe("");
  });
});
