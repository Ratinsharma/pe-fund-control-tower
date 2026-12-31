import { describe, expect, test } from "bun:test";
import path from "node:path";
import { computePeriodFees } from "../src/feeEngine.ts";

describe("crosscheck regressions & CLI contract", () => {
  test("case 1506: exact rational avoids Python 28-digit Decimal truncation on 88/360", () => {
    // Hand-worked exact math:
    //   2026-07-11..2026-10-08 under 30/360 = 88/360 = 11/45
    //   157,908,375 * 0.0146 * 88 / 360 = 112,711,489 / 200 = 563,557.445 exactly
    //   ROUND_HALF_UP(563,557.445) = 563,557.45
    // Python Decimal(88)/Decimal(360) truncates to 28 digits (0.2444444444444444444444444444),
    // yielding 563,557.4449999999999999999999 -> 563,557.44 (1-cent truncation defect in Python).
    const res = computePeriodFees({
      fund_id: "FUZZ-1506",
      fund_name: "Fuzz Fund 1506",
      period_label: "P-1506",
      period_start: "2026-07-11",
      period_end: "2026-10-08",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "COMMITTED_CAPITAL",
      annual_fee_rate_pre: "0.0258",
      annual_fee_rate_post: "0.0146",
      step_down_trigger: "INVESTMENT_PERIOD_END",
      step_down_date: "2026-06-24",
      day_count: "30/360",
      basis_level: "PORTFOLIO_COMPANY_LEVEL",
      excuse_allocation_mode: "REALLOCATE_PARTICIPATING",
      offset_percentage: "0.8204",
      offset_duplication_rule: "PER_FUND_PRO_RATA",
      rounding_policy: "ROUND_HALF_UP_CENTS",
      prior_period_true_up: "163996.75",
      partners: [
        { partner_id: "LP-01", partner_name: "Partner 1", commitment_usd: "157908375" },
        {
          partner_id: "LP-02",
          partner_name: "Partner 2",
          commitment_usd: "8738942",
          fee_discount_pct: "0.4364",
        },
        {
          partner_id: "LP-03",
          partner_name: "Partner 3",
          commitment_usd: "117081510",
          fee_exempt: true,
        },
        {
          partner_id: "LP-04",
          partner_name: "Partner 4",
          commitment_usd: "105546305",
          fee_discount_pct: "0.1095",
        },
      ],
    });
    expect(res.status).toBe("OK");
    const lp01 = res.partners.find((p) => p.partnerId === "LP-01")!;
    expect(lp01.grossFee).toBe("563557.45");
  });

  test("crosscheck-cli.ts processes JSONL stdin/stdout", async () => {
    const line = JSON.stringify({
      terms: {
        fund_id: "CLI-1",
        fund_name: "CLI Test",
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
      },
      notice: [],
    });

    const cliPath = path.resolve(import.meta.dir, "..", "crosscheck-cli.ts");
    const proc = Bun.spawn(["bun", cliPath], {
      stdin: new Response(`${line}\n`),
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    expect(exitCode).toBe(0);
    const parsed = JSON.parse(out.trim());
    expect(parsed.ok).toBe(true);
    expect(parsed.status).toBe("OK");
    expect(parsed.total_net_fee).toBe("365479.45");
    expect(parsed.partners[0].net_fee).toBe("365479.45");
  });
});
