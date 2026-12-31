import { describe, expect, test } from "bun:test";
import { computePeriodFees } from "../src/feeEngine.ts";
import { addRat, formatCents, parseDecimal, ratToCents } from "../src/rational.ts";
import type { FeeTermSheetInput } from "../src/types.ts";

// TCW Direct Lending LLC constants from `src/pe_control_tower/fixtures/real_funds.py`
const TCW_2014_COMMITMENTS = "824051000";
const TCW_FINAL_COMMITMENTS = "2013469800";

function tcwQuarter(
  label: string,
  start: string,
  end: string,
  commitmentUsd: string,
  priorPeriodTrueUp = "0.00",
  dayCount: FeeTermSheetInput["day_count"] = "QUARTERLY_1_4",
): FeeTermSheetInput {
  return {
    fund_id: "TCW_DL_2014",
    fund_name: "TCW Direct Lending LLC",
    lpa_version: "FY2014-10-K management fee",
    period_label: label,
    period_start: start,
    period_end: end,
    fee_basis_pre_step_down: "COMMITTED_CAPITAL",
    fee_basis_post_step_down: "COMMITTED_CAPITAL",
    annual_fee_rate_pre: "0.015",
    annual_fee_rate_post: "0.015",
    step_down_trigger: "NONE",
    day_count: dayCount,
    offset_percentage: "0",
    offset_sources: [],
    prior_period_true_up: priorPeriodTrueUp,
    partners: [
      {
        partner_id: "ALL",
        partner_name: "All investors",
        commitment_usd: commitmentUsd,
      },
    ],
  };
}

function sumFees(amounts: string[]): string {
  let total = 0n;
  for (const a of amounts) total += ratToCents(parseDecimal(a)!);
  return formatCents(total);
}

describe("Known answers — TCW Direct Lending LLC (real fund, SEC 10-K)", () => {
  test("2014: $3,493,259.67 (audited $3,493 thousand)", () => {
    const stub = computePeriodFees(
      tcwQuarter("2014-Q3-stub", "2014-09-19", "2014-09-30", TCW_2014_COMMITMENTS),
    );
    const q4 = computePeriodFees(
      tcwQuarter("2014-Q4", "2014-10-01", "2014-12-31", TCW_2014_COMMITMENTS),
    );
    expect(stub.status).toBe("OK");
    expect(q4.status).toBe("OK");
    expect(stub.totalNetFee).toBe("403068.42");
    expect(q4.totalNetFee).toBe("3090191.25");
    expect(sumFees([stub.totalNetFee, q4.totalNetFee])).toBe("3493259.67");
  });

  test("2015: $35,244,148.44 including late-close catch-up $5,042,101.44 (audited $35,244 thousand)", () => {
    const stubFinal = computePeriodFees(
      tcwQuarter("2014-Q3-final", "2014-09-19", "2014-09-30", TCW_FINAL_COMMITMENTS),
    );
    const q4Final = computePeriodFees(
      tcwQuarter("2014-Q4-final", "2014-10-01", "2014-12-31", TCW_FINAL_COMMITMENTS),
    );
    expect(stubFinal.totalNetFee).toBe("984849.36");
    expect(q4Final.totalNetFee).toBe("7550511.75");

    const onFinal2014 = sumFees([stubFinal.totalNetFee, q4Final.totalNetFee]);
    expect(onFinal2014).toBe("8535361.11");
    const catchUpCents =
      ratToCents(parseDecimal(onFinal2014)!) - ratToCents(parseDecimal("3493259.67")!);
    const catchUp = formatCents(catchUpCents);
    expect(catchUp).toBe("5042101.44");

    const q1 = computePeriodFees(
      tcwQuarter("2015-Q1", "2015-01-01", "2015-03-31", TCW_FINAL_COMMITMENTS, catchUp),
    );
    const q2 = computePeriodFees(
      tcwQuarter("2015-Q2", "2015-04-01", "2015-06-30", TCW_FINAL_COMMITMENTS),
    );
    const q3 = computePeriodFees(
      tcwQuarter("2015-Q3", "2015-07-01", "2015-09-30", TCW_FINAL_COMMITMENTS),
    );
    const q4 = computePeriodFees(
      tcwQuarter("2015-Q4", "2015-10-01", "2015-12-31", TCW_FINAL_COMMITMENTS),
    );
    expect(q1.totalNetFee).toBe("12592613.19");
    expect(sumFees([q1.totalNetFee, q2.totalNetFee, q3.totalNetFee, q4.totalNetFee])).toBe(
      "35244148.44",
    );
  });

  test("2016: $30,202,047.00 (audited $30,202 thousand)", () => {
    const qs = [
      ["2016-Q1", "2016-01-01", "2016-03-31"],
      ["2016-Q2", "2016-04-01", "2016-06-30"],
      ["2016-Q3", "2016-07-01", "2016-09-30"],
      ["2016-Q4", "2016-10-01", "2016-12-31"],
    ] as const;
    const fees = qs.map(([label, start, end]) => {
      const res = computePeriodFees(tcwQuarter(label, start, end, TCW_FINAL_COMMITMENTS));
      expect(res.totalNetFee).toBe("7550511.75");
      return res.totalNetFee;
    });
    expect(sumFees(fees)).toBe("30202047.00");
  });

  test("other day-count conventions match Python totals", () => {
    const cases: [NonNullable<FeeTermSheetInput["day_count"]>, string][] = [
      ["ACT/365", "3521971.40"],
      ["ACT/ACT", "3521971.40"],
      ["ACT/360", "3570887.67"],
      ["30/360", "3502216.75"],
    ];
    for (const [conv, expected2014] of cases) {
      const stub = computePeriodFees(
        tcwQuarter("2014-Q3-stub", "2014-09-19", "2014-09-30", TCW_2014_COMMITMENTS, "0.00", conv),
      );
      const q4 = computePeriodFees(
        tcwQuarter("2014-Q4", "2014-10-01", "2014-12-31", TCW_2014_COMMITMENTS, "0.00", conv),
      );
      expect(sumFees([stub.totalNetFee, q4.totalNetFee])).toBe(expected2014);
    }
  });
});

describe("Known answers — step-down, day counts, offsets & working", () => {
  test("Q3 2026 mid-quarter step-down ACT/365: $365,479.45", () => {
    // Hand-worked:
    // Pre  2026-07-01..2026-08-15 (46 days): 100,000,000 * 0.02 * 46/365 = 252,054.79
    // Post 2026-08-16..2026-09-30 (46 days):  60,000,000 * 0.015 * 46/365 = 113,424.66
    // Total = 365,479.45
    const res = computePeriodFees({
      fund_id: "F-STEP",
      fund_name: "Step-Down Test",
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
      partners: [{ partner_id: "LP-02", commitment_usd: "100000000" }],
      portfolio_fee_items: [
        {
          item_id: "D1",
          portfolio_company: "Deal 1",
          fee_type: "OTHER",
          gross_amount: "0",
          lpa_basis_amount: "60000000",
        },
      ],
    });
    expect(res.status).toBe("OK");
    expect(res.totalNetFee).toBe("365479.45");
    expect(res.partners[0]!.working.some((w) => w.outputField === "grossFee")).toBe(true);
    expect(res.partners[0]!.clauseRef).toContain("Step-Down Proration");
  });

  test("Q3 2026 mid-quarter step-down QUARTERLY_1_4 on committed: $437,500.00", () => {
    // Hand-worked: 100m * 0.02 * (46/92/4) + 100m * 0.015 * (46/92/4) = 250,000 + 187,500 = 437,500
    const res = computePeriodFees({
      fund_id: "F-STEP-Q",
      fund_name: "Step-Down Quarterly",
      period_label: "2026-Q3",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "COMMITTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      annual_fee_rate_post: "0.015",
      step_down_trigger: "INVESTMENT_PERIOD_END",
      step_down_date: "2026-08-15",
      day_count: "QUARTERLY_1_4",
      partners: [{ partner_id: "LP-02", commitment_usd: "100000000" }],
    });
    expect(res.totalNetFee).toBe("437500.00");
  });

  test("ACT/ACT across leap-year boundary: $497,731.87", () => {
    // 2023-12-01..2024-02-29: 31/365 + 60/366 on $100m @ 2% = 497,731.8661... -> 497,731.87
    const res = computePeriodFees({
      fund_id: "F-LEAP",
      fund_name: "Leap",
      period_label: "2023-12_2024-02",
      period_start: "2023-12-01",
      period_end: "2024-02-29",
      step_down_trigger: "NONE",
      day_count: "ACT/ACT",
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000" }],
    });
    expect(res.totalNetFee).toBe("497731.87");
  });

  test("side-letter discount breakdown is returned explicitly", () => {
    // $100m * 2% / 4 = 500,000.00 before discount; 10% discount = 50,000.00; gross = 450,000.00
    const res = computePeriodFees({
      fund_id: "F-DISC",
      fund_name: "Discount",
      period_label: "2026-Q3",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      partners: [{ partner_id: "LP-11", commitment_usd: "100000000", fee_discount_pct: "0.10" }],
    });
    const p = res.partners[0]!;
    expect(p.grossFeeBeforeDiscount).toBe("500000.00");
    expect(p.discountAmount).toBe("50000.00");
    expect(p.grossFee).toBe("450000.00");
    expect(p.netFee).toBe("450000.00");
    expect(
      formatCents(
        ratToCents(
          addRat(parseDecimal(p.grossFee)!, parseDecimal(p.discountAmount)!),
        ),
      ),
    ).toBe(p.grossFeeBeforeDiscount);
  });

  test("offset not divided twice by affiliated_fund_count", () => {
    // $1m fee * 0.5 fund_ownership_share = $500k (NOT divided by affiliated_fund_count=2)
    const res = computePeriodFees({
      fund_id: "F-OFF",
      fund_name: "Offset Share",
      period_label: "2026-Q3",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      partners: [{ partner_id: "LP-01", commitment_usd: "200000000" }],
      portfolio_fee_items: [
        {
          item_id: "T1",
          portfolio_company: "Co",
          fee_type: "TRANSACTION",
          gross_amount: "1000000",
          fund_ownership_share: "0.5",
          affiliated_fund_count: 2,
        },
      ],
    });
    expect(res.status).toBe("OK");
    expect(res.offsetPool).toBe("500000.00");
    expect(res.totalGrossFee).toBe("1000000.00");
    expect(res.totalAppliedOffset).toBe("500000.00");
    expect(res.totalNetFee).toBe("500000.00");
  });

  test("excess offset carry-forward in/out respects trap flag", () => {
    const base: FeeTermSheetInput = {
      fund_id: "F-CF",
      fund_name: "Carry",
      period_label: "2026-Q3",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      partners: [
        {
          partner_id: "LP-01",
          commitment_usd: "100000000",
          prior_offset_carryforward: "200000",
        },
      ],
      portfolio_fee_items: [
        {
          item_id: "T1",
          portfolio_company: "Co",
          fee_type: "TRANSACTION",
          gross_amount: "450000",
        },
      ],
    };
    const on = computePeriodFees(base);
    expect(on.partners[0]!.grossFee).toBe("500000.00");
    expect(on.partners[0]!.priorCarryforwardIn).toBe("200000.00");
    expect(on.partners[0]!.currentOffsetShare).toBe("450000.00");
    expect(on.partners[0]!.appliedOffset).toBe("500000.00");
    expect(on.partners[0]!.carryforwardOut).toBe("150000.00");
    expect(on.partners[0]!.netFee).toBe("0.00");

    const off = computePeriodFees({
      ...base,
      traps: { carry_forward_excess_offsets_per_lp: false },
    });
    expect(off.partners[0]!.carryforwardOut).toBe("0.00");
  });

  test("deferred interest on excluded OTHER fee adds only the interest", () => {
    const res = computePeriodFees({
      fund_id: "F-INT",
      fund_name: "Interest",
      period_label: "2026-Q3",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      step_down_trigger: "NONE",
      day_count: "QUARTERLY_1_4",
      partners: [{ partner_id: "LP-01", commitment_usd: "100000000" }],
      portfolio_fee_items: [
        {
          item_id: "O1",
          portfolio_company: "Co",
          fee_type: "OTHER",
          gross_amount: "200000",
          deferred_interest_amount: "1",
        },
      ],
    });
    expect(res.totalAppliedOffset).toBe("1.00");
    expect(res.totalNetFee).toBe("499999.00");
  });

  test("split quarter uses each part's own invested basis", () => {
    // 2026-07-01..2026-08-15 committed $100m @ 2% * 46/92/4 = $250,000.00
    // Deal realized 2026-08-16 -> post leg (2026-08-16..2026-09-30) invested basis = $0
    const res = computePeriodFees({
      fund_id: "F-SPLIT-BASIS",
      fund_name: "Split Basis",
      period_label: "2026-Q3",
      period_start: "2026-07-01",
      period_end: "2026-09-30",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "INVESTED_CAPITAL",
      annual_fee_rate_pre: "0.02",
      annual_fee_rate_post: "0.015",
      step_down_trigger: "INVESTMENT_PERIOD_END",
      step_down_date: "2026-08-15",
      day_count: "QUARTERLY_1_4",
      partners: [{ partner_id: "LP-02", commitment_usd: "100000000" }],
      portfolio_fee_items: [
        {
          item_id: "D1",
          portfolio_company: "Co",
          fee_type: "OTHER",
          gross_amount: "0",
          lpa_basis_amount: "60000000",
          effective_date: "2026-08-16",
          event_type: "REALIZATION",
        },
      ],
    });
    expect(res.totalNetFee).toBe("250000.00");
  });
});

describe("Unmodelled settings stop with status NOT_MODELLED", () => {
  const base: FeeTermSheetInput = {
    fund_id: "F-NM",
    fund_name: "Not Modelled",
    period_label: "2026-Q3",
    period_start: "2026-07-01",
    period_end: "2026-09-30",
    step_down_trigger: "NONE",
    day_count: "QUARTERLY_1_4",
    partners: [{ partner_id: "LP-01", commitment_usd: "100000000" }],
  };

  test("billing_timing IN_ADVANCE with mid-period step-down requires step_down_period_rule", () => {
    const res = computePeriodFees({
      ...base,
      billing_timing: "IN_ADVANCE",
      step_down_trigger: "INVESTMENT_PERIOD_END",
      step_down_date: "2026-08-15",
    });
    expect(res.status).toBe("NOT_MODELLED");
    expect(res.notModelled.some((n) => n.field === "step_down_period_rule")).toBe(true);
    expect(res.partners).toHaveLength(0);
  });

  test("NAV and NET_INVESTED_CAPITAL", () => {
    const nav = computePeriodFees({ ...base, fee_basis_pre_step_down: "NAV" });
    expect(nav.status).toBe("NOT_MODELLED");
    expect(nav.notModelled.some((n) => n.value === "NAV")).toBe(true);

    const nic = computePeriodFees({ ...base, fee_basis_pre_step_down: "NET_INVESTED_CAPITAL" });
    expect(nic.status).toBe("NOT_MODELLED");
    expect(nic.notModelled.some((n) => n.value === "NET_INVESTED_CAPITAL")).toBe(true);
  });

  test("PORTFOLIO_COMPANY_LEVEL write-down without enforce_security_level_basis", () => {
    const res = computePeriodFees({
      ...base,
      basis_level: "PORTFOLIO_COMPANY_LEVEL",
      portfolio_fee_items: [
        {
          item_id: "D1",
          portfolio_company: "Co",
          security_id: "SEC-1",
          fee_type: "OTHER",
          gross_amount: "0",
          lpa_basis_amount: "10000000",
          write_down_amount: "5000000",
        },
      ],
    });
    expect(res.status).toBe("NOT_MODELLED");
    expect(res.notModelled.some((n) => n.field === "basis_level")).toBe(true);
  });

  test("cross-fund offset check off", () => {
    const res = computePeriodFees({
      ...base,
      traps: { prevent_cross_fund_offset_duplication: false },
    });
    expect(res.status).toBe("NOT_MODELLED");
    expect(
      res.notModelled.some((n) => n.field === "traps.prevent_cross_fund_offset_duplication"),
    ).toBe(true);
  });

  test("affiliated_fund_count > 1 with fund_ownership_share = 1", () => {
    const res = computePeriodFees({
      ...base,
      portfolio_fee_items: [
        {
          item_id: "T1",
          portfolio_company: "Co",
          fee_type: "TRANSACTION",
          gross_amount: "100000",
          affiliated_fund_count: 2,
          fund_ownership_share: "1",
        },
      ],
    });
    expect(res.status).toBe("NOT_MODELLED");
    expect(
      res.notModelled.some((n) => n.field === "portfolio_fee_items.fund_ownership_share"),
    ).toBe(true);
  });

  test("mfn_clauses_unmodeled, unmodeled_clauses, permanent_impairment_flag, custom_rules", () => {
    expect(computePeriodFees({ ...base, mfn_clauses_unmodeled: true }).status).toBe("NOT_MODELLED");
    expect(computePeriodFees({ ...base, unmodeled_clauses: ["§9.1"] }).status).toBe("NOT_MODELLED");
    expect(
      computePeriodFees({
        ...base,
        portfolio_fee_items: [
          {
            item_id: "D1",
            portfolio_company: "Co",
            fee_type: "OTHER",
            gross_amount: "0",
            permanent_impairment_flag: true,
          },
        ],
      }).status,
    ).toBe("NOT_MODELLED");
    expect(
      computePeriodFees({
        ...base,
        custom_rules: [{ rule_id: "R1", target_field: "gross_fee" }],
      }).status,
    ).toBe("NOT_MODELLED");
  });
});
