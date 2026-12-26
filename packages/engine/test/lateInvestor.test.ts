import { describe, expect, test } from "bun:test";
import { verifyFeeNotice } from "../src/noticeVerifier.ts";

describe("late-investor catch-up lines", () => {
  test("fee line matches and catch-up line has no expected amount or difference", () => {
    const report = verifyFeeNotice(
      {
        fund_id: "LATE-1",
        fund_name: "Late Investor Fund",
        period_label: "Q3 2026",
        period_start: "2026-07-01",
        period_end: "2026-09-30",
        fee_basis_pre_step_down: "COMMITTED_CAPITAL",
        fee_basis_post_step_down: "COMMITTED_CAPITAL",
        annual_fee_rate_pre: "0.02",
        annual_fee_rate_post: "0.02",
        step_down_trigger: "NONE",
        day_count: "ACT/365",
        partners: [{ partner_id: "LP-01", commitment_usd: "100000000.00" }],
      },
      [
        {
          item_id: "FEE-1",
          partner_id: "LP-01",
          category: "MANAGEMENT_FEE",
          reported_amount: "504109.59",
        },
        {
          item_id: "CATCH-1",
          partner_id: "LP-01",
          category: "EQUALIZATION_PRINCIPAL",
          reported_amount: "991780.82",
        },
      ],
    );
    const feeLine = report.items.find((i) => i.itemId === "FEE-1")!;
    const catchLine = report.items.find((i) => i.itemId === "CATCH-1")!;
    expect(feeLine.coverageStatus).toBe("VERIFIED_FULL");
    expect(feeLine.expectedAmount).toBe("504109.59");
    expect(catchLine.coverageStatus).toBe("NOT_EVALUATED");
    expect(catchLine.varianceBucket).toBe("UNVERIFIED");
    expect(catchLine.expectedAmount).toBeNull();
    expect(catchLine.variance).toBeNull();
    expect(catchLine.explanation).toBe("Not checked: Caliper does not calculate late-investor catch-up.");
  });
});
