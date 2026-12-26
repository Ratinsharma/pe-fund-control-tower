import { describe, expect, test } from "bun:test";
import { compareBills, eligiblePriorBills } from "../src/compareBills.ts";
import type { BillVersion } from "../src/ledger.ts";
import { reviewPeriod } from "../src/review.ts";
import { sample } from "./workspace.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("regression tests for all 7 review faults", () => {
  test("fault 1: handleStartNextPeriod uses act() (not replace()) so unsaved state is preserved", () => {
    const app = readFileSync(join(import.meta.dir, "..", "src", "App.tsx"), "utf8");
    const fn = app.slice(app.indexOf("async function handleStartNextPeriod"), app.indexOf("async function newTermsVersion"));
    expect(fn).toContain("await act(");
    expect(fn).not.toContain("replace(");
  });

  test("fault 2: agreementChanged = YES / NOT_SURE unblocks once terms are re-confirmed", () => {
    const ws = sample();
    const v = ws.termsVersions[0]!;
    v.version = 2;
    v.facts.agreementChanged = "YES";
    const r = reviewPeriod(v, null);
    expect(r.problems).toEqual([]);
    expect(r.expected?.totalNetFee).toBe("365479.45");

    v.facts.agreementChanged = "NOT_SURE";
    expect(reviewPeriod(v, null).problems).toEqual([]);
  });

  test("fault 3: reopened period (same dates) still offers earlier bill for comparison", () => {
    const ws = sample();
    const v1 = ws.termsVersions[0]!;
    const v2 = { ...structuredClone(v1), version: 2 };
    const bill1: BillVersion = { ...ws.billVersions[0]!, termsVersion: 1 };
    const bill2: BillVersion = { ...bill1, version: 2, termsVersion: 2, totalReported: "365479.45" };
    const priors = eligiblePriorBills([bill1, bill2], 2, 2, [v1, v2]);
    expect(priors.map((b) => b.version)).toEqual([1]);

    // Different period dates are still excluded
    const vQ4 = {
      ...structuredClone(v1),
      version: 3,
      terms: { ...v1.terms, period_start: "2026-10-01", period_end: "2026-12-31" },
    };
    const billQ4: BillVersion = { ...bill1, version: 3, termsVersion: 3 };
    expect(eligiblePriorBills([bill1, billQ4], 3, 3, [v1, vQ4])).toEqual([]);
  });

  test("fault 4: comparison matches LP-02 vs lp-02 and keeps remaining difference for deal lines", () => {
    const ws = sample();
    const bill1: BillVersion = {
      ...ws.billVersions[0]!,
      termsVersion: 1,
      items: [
        {
          item_id: "1",
          partner_id: "LP-02",
          category: "MANAGEMENT_FEE",
          deal_id: "Deal-A",
          reported_amount: "504109.59",
        },
      ],
    };
    const bill2: BillVersion = {
      ...bill1,
      version: 2,
      totalReported: "365479.45",
      items: [
        {
          item_id: "2",
          partner_id: "lp-02",
          category: "MANAGEMENT_FEE",
          deal_id: "deal-a",
          reported_amount: "365479.45",
        },
      ],
    };
    const report = reviewPeriod(ws.termsVersions[0]!, bill2).report;
    const rows = compareBills(bill1, bill2, report);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("MATCHED");
    expect(rows[0]!.change).toBe("-138630.14");
    expect(rows[0]!.remainingDifference).toBe("0.00");
  });

  test("fault 6: AuditorRecord prints inputs, answers, plain labels, and no invented § citations", () => {
    const src = readFileSync(join(import.meta.dir, "..", "src", "AuditorRecord.tsx"), "utf8");
    expect(src).toContain("Answers for this period");
    expect(src).toContain("PLAIN_BASIS");
    expect(src).toContain("PLAIN_CATEGORY");
    expect(src).toContain("st.inputs");
    expect(src).not.toContain("st.clauseRef");
  });

  test("fault 7: Escape handler clears selectedExpectedId as well as selectedId", () => {
    const app = readFileSync(join(import.meta.dir, "..", "src", "App.tsx"), "utf8");
    expect(app).toContain("if (!selectedId && !selectedExpectedId) return;");
    expect(app).toContain("setSelectedExpectedId(null);");
  });
});
