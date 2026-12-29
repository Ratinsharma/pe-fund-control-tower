import { describe, expect, test } from "bun:test";
import { computePeriodFees } from "@caliper/engine";
import { EMPTY_FACTS } from "../src/facts.ts";
import { record } from "../src/ledger.ts";
import { startNextPeriod } from "../src/nextPeriod.ts";
import { reviewPeriod } from "../src/review.ts";
import { sample } from "./workspace.ts";

describe("Part 3: start the next period", () => {
  test("sample fund Q4 2026 after step-down gives $226,849.32 and leaves Q3 unchanged", async () => {
    let ws = sample();
    const q3Before = structuredClone(ws.termsVersions[0]!);
    ws.signOffs.push({
      version: 1,
      signedBy: "Alice",
      signedAt: "2026-10-05T10:00:00Z",
      termsVersion: 1,
      billVersion: 1,
    });
    ws = await record(ws, "Alice", "SIGN_OFF_QUARTER", "OPEN", "SIGNED");

    const next = await startNextPeriod(ws, "Alice");
    // Signed Q3 version is completely untouched
    expect(next.termsVersions[0]).toEqual(q3Before);
    expect(next.activeTermsVersion).toBe(2);
    expect(next.activeBillVersion).toBe(0);
    const v2 = next.termsVersions[1]!;
    expect(v2.terms.period_start).toBe("2026-10-01");
    expect(v2.terms.period_end).toBe("2026-12-31");
    expect(v2.sources.period_start!.confirmed).toBe(false);
    expect(v2.sources.period_end!.confirmed).toBe(false);
    expect(v2.sources.day_count!.confirmed).toBe(true);
    expect(v2.facts.waiverAnswer).toBe("");
    expect(v2.facts.lateInvestorAnswer).toBe("");
    expect(v2.facts.agreementChanged).toBe("");
    expect(v2.facts.investedTiming).toBe("DAILY");

    // Answer the new period's questions & confirm dates
    v2.facts.waiverAnswer = "NO";
    v2.facts.lateInvestorAnswer = "NO";
    v2.facts.agreementChanged = "NO";
    v2.sources.period_start!.confirmed = true;
    v2.sources.period_end!.confirmed = true;

    const r = reviewPeriod(v2, null);
    expect(r.problems).toEqual([]);
    expect(r.unconfirmed).toEqual([]);
    expect(r.expected!.totalNetFee).toBe("226849.32");
  });

  test("credit left over $95,890.41 carries into Q4 2026 -> $408,219.18", async () => {
    let ws = sample();
    const v1 = ws.termsVersions[0]!;
    v1.terms.step_down_trigger = "NONE";
    v1.terms.fee_basis_pre_step_down = "COMMITTED_CAPITAL";
    v1.terms.annual_fee_rate_pre = "0.02";
    v1.terms.offset_percentage = "1";
    v1.facts = {
      ...EMPTY_FACTS,
      billingTiming: "IN_ARREARS",
      creditScope: "ENTERED_INVESTORS",
      offsetAnswer: "YES",
      investedTiming: "DAILY",
      waiverAnswer: "NO",
      lateInvestorAnswer: "NO",
      companyFees: [
        {
          creditDate: "2026-08-01",
          company: "Meridian",
          feeType: "MONITORING",
          amount: "600000.00",
          document: "Fee schedule",
          page: "1",
        },
      ],
    };
    ws.signOffs.push({
      version: 1,
      signedBy: "Alice",
      signedAt: "2026-10-05T10:00:00Z",
      termsVersion: 1,
      billVersion: 1,
    });
    ws = await record(ws, "Alice", "SIGN_OFF_QUARTER", "OPEN", "SIGNED");

    const q3Calc = reviewPeriod(v1, null);
    expect(q3Calc.expected!.totalNetFee).toBe("0.00");
    expect(q3Calc.expected!.totalCarryforwardOut).toBe("95890.41");

    const next = await startNextPeriod(ws, "Alice");
    const v2 = next.termsVersions[1]!;
    expect(v2.terms.partners![0]!.prior_offset_carryforward).toBe("95890.41");
    v2.facts.noIncomeThisPeriod = true;
    v2.facts.waiverAnswer = "NO";
    v2.facts.lateInvestorAnswer = "NO";
    v2.facts.agreementChanged = "NO";
    v2.sources.period_start!.confirmed = true;
    v2.sources.period_end!.confirmed = true;

    const q4Calc = reviewPeriod(v2, null);
    expect(q4Calc.problems).toEqual([]);
    expect(q4Calc.expected!.totalNetFee).toBe("408219.18");
    expect(computePeriodFees(v2.terms).totalNetFee).toBe("408219.18");
  });
});
