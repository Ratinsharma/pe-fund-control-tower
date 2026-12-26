import { describe, expect, test } from "bun:test";
import { compareBills, eligiblePriorBills } from "../src/compareBills.ts";
import type { BillVersion } from "../src/ledger.ts";
import { reviewPeriod } from "../src/review.ts";
import { sample } from "./workspace.ts";

describe("Part 4: compare a corrected bill", () => {
  test("sample fund $504,109.59 -> $365,479.45 shows change -$138,630.14 and zero remaining", () => {
    const ws = sample();
    const bill1: BillVersion = { ...ws.billVersions[0]!, termsVersion: 1 };
    const bill2: BillVersion = {
      version: 2,
      savedAt: "2026-10-05T10:00:00Z",
      savedBy: "Alice",
      fileName: "corrected.csv",
      totalReported: "365479.45",
      termsVersion: 1,
      items: [
        {
          item_id: "NEW-LINE-1",
          partner_id: "LP-02",
          category: "MANAGEMENT_FEE",
          reported_amount: "365479.45",
        },
      ],
    };
    const report = reviewPeriod(ws.termsVersions[0]!, bill2).report;
    const rows = compareBills(bill1, bill2, report);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("MATCHED");
    expect(rows[0]!.oldAmount).toBe("504109.59");
    expect(rows[0]!.newAmount).toBe("365479.45");
    expect(rows[0]!.change).toBe("-138630.14");
    expect(rows[0]!.remainingDifference).toBe("0.00");
  });

  test("excludes bills from another period and marks duplicate keys uncertain", () => {
    const bOldPeriod: BillVersion = {
      version: 1,
      savedAt: "",
      savedBy: "Alice",
      fileName: "q2.csv",
      totalReported: "100.00",
      termsVersion: 1,
      items: [{ item_id: "1", partner_id: "LP-01", category: "MANAGEMENT_FEE", reported_amount: "100.00" }],
    };
    const bNoPeriod: BillVersion = { ...bOldPeriod, version: 2, termsVersion: undefined };
    const bThis1: BillVersion = { ...bOldPeriod, version: 3, termsVersion: 2 };
    const bThis2: BillVersion = {
      ...bOldPeriod,
      version: 4,
      termsVersion: 2,
      items: [
        { item_id: "a", partner_id: "LP-01", category: "MANAGEMENT_FEE", reported_amount: "50.00" },
        { item_id: "b", partner_id: "LP-01", category: "MANAGEMENT_FEE", reported_amount: "50.00" },
      ],
    };
    expect(eligiblePriorBills([bOldPeriod, bNoPeriod, bThis1, bThis2], 2, 4).map((b) => b.version)).toEqual([3]);
    const rows = compareBills(bThis1, bThis2, null);
    expect(rows[0]!.status).toBe("UNCERTAIN");
    expect(rows[0]!.change).toBeNull();
  });
});
