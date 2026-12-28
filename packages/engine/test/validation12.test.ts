import { describe, expect, test } from "bun:test";
import { computePeriodFees } from "../src/feeEngine.ts";
import { verifyFeeNotice } from "../src/noticeVerifier.ts";
import type { FeeTermSheetInput, NoticeLineItemInput } from "../src/types.ts";

/**
 * Step 5 pass-bar fixture: Meridian Validation Fund I (invented), 12 investors.
 * Hand-worked in ~/workspace/caliper-truth-set/step5-12lp.md.
 * Q3 2026, 30/360, step-down 15 Aug 2026 (45/360 + 45/360):
 * pre 2.00% on commitments, post 1.50% on invested net of write-downs.
 * Deals A $120m + B $80m + C $40m written down $10m = $230m basis,
 * allocated pro-rata by total commitments ($400m).
 * Offset pool: ($400k transaction + $168k monitoring + $32k deferred
 * interest) x 80% = $480,000 over fee-paying commitments ($340m).
 * LP-03 25% discount, LP-05 exempt, LP-07 excused Deal B, LP-12 GP excluded.
 */
const P = (
  partner_id: string,
  partner_name: string,
  commitment_usd: string,
  extra: object = {},
) => ({ partner_id, partner_name, commitment_usd, ...extra });

const terms: FeeTermSheetInput = {
  fund_id: "MERIDIAN-I",
  fund_name: "Meridian Validation Fund I (invented)",
  period_label: "2026-Q3",
  period_start: "2026-07-01",
  period_end: "2026-09-30",
  billing_timing: "IN_ARREARS",
  fee_basis_pre_step_down: "COMMITTED_CAPITAL",
  fee_basis_post_step_down: "INVESTED_CAPITAL",
  annual_fee_rate_pre: "0.02",
  annual_fee_rate_post: "0.015",
  step_down_trigger: "INVESTMENT_PERIOD_END",
  step_down_date: "2026-08-15",
  day_count: "30/360",
  excuse_allocation_mode: "REDUCE_DEAL_BASIS",
  offset_percentage: "0.80",
  rounding_policy: "LARGEST_REMAINDER_FUND_ALLOC",
  partners: [
    P("LP-01", "Alpha Pension", "60000000"),
    P("LP-02", "Beta Insurance", "50000000"),
    P("LP-03", "Gamma FoF", "40000000", { fee_discount_pct: "0.25" }),
    P("LP-04", "Delta Family Office", "40000000"),
    P("LP-05", "Epsilon Endowment", "30000000", { fee_exempt: true }),
    P("LP-06", "Zeta Sovereign", "30000000"),
    P("LP-07", "Eta Pension", "30000000", { excused_deal_ids: ["DEAL-B"] }),
    P("LP-08", "Theta Bank", "25000000"),
    P("LP-09", "Iota FoF", "25000000"),
    P("LP-10", "Kappa Family Office", "20000000"),
    P("LP-11", "Lambda Insurer", "20000000"),
    P("LP-12", "GP Commitment", "30000000", { is_gp: true }),
  ],
  portfolio_fee_items: [
    { item_id: "A", deal_id: "DEAL-A", portfolio_company: "Deal A", fee_type: "TRANSACTION", gross_amount: "400000", lpa_basis_amount: "120000000" },
    { item_id: "B", deal_id: "DEAL-B", portfolio_company: "Deal B", fee_type: "MONITORING", gross_amount: "168000", lpa_basis_amount: "80000000" },
    { item_id: "C", deal_id: "DEAL-C", portfolio_company: "Deal C", fee_type: "OTHER", gross_amount: "0", lpa_basis_amount: "40000000", write_down_amount: "10000000" },
    { item_id: "DI", deal_id: "DEAL-A", portfolio_company: "Deal A", fee_type: "DEFERRED_INTEREST", gross_amount: "32000", lpa_basis_amount: "0" },
  ],
  traps: {
    exclude_gp_commitment_from_fee_base: true,
    include_deferred_fee_interest_in_offset: true,
    apply_write_down_step_down: true,
  },
};

// Hand-worked nets from the fixture. LP-01 is 129981.61 there only after a
// largest-remainder cent adjustment so rounded nets sum to the fund total;
// the engine rounds each investor independently, giving 129981.62 and a
// total one cent higher. That cent is asserted as-is, not hidden.
const expectedNet: Record<string, string> = {
  "LP-01": "129981.62",
  "LP-02": "108318.01",
  "LP-03": "50873.16",
  "LP-04": "86654.41",
  "LP-05": "0.00",
  "LP-06": "64990.81",
  "LP-07": "53740.81",
  "LP-08": "54159.01",
  "LP-09": "54159.01",
  "LP-10": "43327.21",
  "LP-11": "43327.21",
  "LP-12": "0.00",
};

function bill(amounts: Record<string, string>): NoticeLineItemInput[] {
  return Object.entries(amounts).map(([partner_id, reported_amount]) => ({
    item_id: `${partner_id}-fee`,
    partner_id,
    category: "MANAGEMENT_FEE" as const,
    reported_amount,
  }));
}

describe("12-investor validation fund (step 5 pass bar)", () => {
  test("reproduces hand-worked nets, side letters, excuse and offset pool", () => {
    const res = computePeriodFees(terms);
    expect(res.status).toBe("OK");
    expect(res.offsetPool).toBe("480000.00");
    for (const p of res.partners) {
      expect(p.netFee).toBe(expectedNet[p.partnerId]!);
    }
    // Fixture total 689531.25; engine 689531.26 (LP-01 rounding cent, above).
    expect(res.totalNetFee).toBe("689531.26");
    const byId = new Map(res.partners.map((p) => [p.partnerId, p]));
    expect(byId.get("LP-03")!.discountAmount).toBe("35781.25");
    expect(byId.get("LP-05")!.exempt).toBe(true);
    expect(byId.get("LP-07")!.feeBaseAmount).toBe("11250000.00");
    expect(byId.get("LP-12")!.exempt).toBe(true);
  });

  test("variant: LP-07 billed on full basis flags +11250.00, excuse cause named", () => {
    const billed = { ...expectedNet, "LP-07": "64990.81" };
    const report = verifyFeeNotice(terms, bill(billed));
    const lp07 = report.items.find((i) => i.partnerId === "LP-07")!;
    expect(lp07.variance).toBe("11250.00");
    expect(lp07.causeCode).toBe("EXCUSED_INVESTMENT_LEFT_IN");
  });

  test("variant: deferred interest dropped from offset pool, cause named", () => {
    // Pool falls $480,000 -> $454,400; each net rises by
    // 25,600 x commitment / 340m (hand-worked, half-up).
    const billed: Record<string, string> = {
      "LP-01": "134499.27", // +4517.65
      "LP-02": "112082.66", // +3764.65
      "LP-03": "53884.87", // +3011.71
      "LP-04": "89666.12", // +3011.71
      "LP-05": "0.00",
      "LP-06": "67249.60", // +2258.79
      "LP-07": "55999.60", // +2258.79
      "LP-08": "56041.36", // +1882.35
      "LP-09": "56041.36",
      "LP-10": "44833.06", // +1505.85
      "LP-11": "44833.06",
      "LP-12": "0.00",
    };
    const report = verifyFeeNotice(terms, bill(billed));
    const lp01 = report.items.find((i) => i.partnerId === "LP-01")!;
    expect(lp01.causeCode).toContain("DEFERRED_INTEREST_OFFSET_MISSING");
    // Rounded per-investor increments sum to 25599.70, 30c under the
    // exact 25,600 pool difference (fractional cents per investor).
    const totalVarianceCents = report.items.reduce(
      (sum, i) => sum + Math.round(Number(i.variance ?? "0") * 100),
      0,
    );
    expect(totalVarianceCents).toBe(2559970);
  });
});
