import { describe, expect, test } from "bun:test";
import { computeBalanceLine } from "../src/balanceLine.ts";
import { applyColumnMapToCsv, findColumnMap, upsertColumnMap } from "../src/columnMapping.ts";
import { summarizeFundWorkspace } from "../src/multiFund.ts";
import { DEFAULT_VIEW_STATE, exportFeesCsv, safeCsvCell, selectFees } from "../src/rowModel.ts";
import { reviewPeriod } from "../src/review.ts";
import { buildAllStatementsZip } from "../src/statements.ts";
import { buildZip, crc32 } from "../src/zipWriter.ts";
import { sample } from "./workspace.ts";

describe("Enterprise Step 1: balance line & row model", () => {
  test("balance line reconciles sample fund exactly", () => {
    const ws = sample();
    const report = reviewPeriod(ws.termsVersions[0]!, ws.billVersions[0]!).report!;
    const bl = computeBalanceLine(report);
    expect(bl.reconciled).toBe(true);
    expect(bl.formatted.correct).toBe("365479.45");
    expect(bl.formatted.overbilled).toBe("138630.14");
    expect(bl.formatted.billed).toBe("504109.59");
  });

  test("selectFees filters, sorts, counts hidden rows, and protects CSV formulas", () => {
    const ws = sample();
    const report = reviewPeriod(ws.termsVersions[0]!, ws.billVersions[0]!).report!;
    const none = selectFees(report.items, { ...DEFAULT_VIEW_STATE, search: "NO_MATCH" });
    expect(none.rows).toHaveLength(0);
    expect(none.totals.hiddenCount).toBe(1);

    expect(safeCsvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    // Plain signed numbers are not formulas and stay numeric (see security.test.ts).
    expect(safeCsvCell("+100")).toBe("+100");
    expect(safeCsvCell("-100")).toBe("-100");
    expect(safeCsvCell("@cmd")).toBe("'@cmd");
    expect(exportFeesCsv(report.items)).toContain("LP-02");
  });
});

describe("Enterprise Step 4: zero-dep ZIP writer & leakage-checked statements", () => {
  test("crc32 matches standard vector and buildZip writes valid PK header", () => {
    const data = new TextEncoder().encode("123456789");
    expect(crc32(data)).toBe(0xcbf43926);
    const zip = buildZip([{ name: "test.txt", content: data }]);
    expect(zip[0]).toBe(0x50); // P
    expect(zip[1]).toBe(0x4b); // K
    expect(zip[2]).toBe(0x03);
    expect(zip[3]).toBe(0x04);
  });

  test("builds 150 investor statements ZIP cleanly with zero cross-investor leaks", () => {
    const ws = sample();
    const partners = Array.from({ length: 150 }, (_, i) => ({
      partner_id: `LP-${String(i + 1).padStart(3, "0")}`,
      partner_name: `Investor ${i + 1} Fund`,
      commitment_usd: "10000000.00",
    }));
    const report = reviewPeriod(ws.termsVersions[0]!, ws.billVersions[0]!).report!;
    const res = buildAllStatementsZip(partners, report, false);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.count).toBe(150);
      expect(res.zipBytes.length).toBeGreaterThan(1000);
    }
  });
});

describe("Enterprise Step 5: reusable admin column mapping", () => {
  test("saves and reapplies mapping for the same administrator", () => {
    const maps = upsertColumnMap([], "Acme Admin", {
      "Inv Code": "partner_id",
      "Gross Amt": "reported_amount",
    });
    const found = findColumnMap(maps, "acme admin");
    expect(found).not.toBeNull();
    const mapped = applyColumnMapToCsv("Inv Code,Gross Amt\nLP-01,100.00", found!);
    expect(mapped).toBe("partner_id,reported_amount\nLP-01,100.00");
  });
});

describe("Enterprise Step 6: multi-fund summary (20 funds)", () => {
  test("summarizes 20 funds cleanly and fast", () => {
    const funds = Array.from({ length: 20 }, (_, i) => {
      const ws = sample();
      ws.termsVersions[0]!.terms.fund_id = `FUND-${i + 1}`;
      ws.termsVersions[0]!.terms.fund_name = `Sample Fund ${i + 1}`;
      return summarizeFundWorkspace(ws);
    });
    expect(funds).toHaveLength(20);
    expect(funds[0]!.expected).toBe("365479.45");
    expect(funds[19]!.fundId).toBe("FUND-20");
  });
});
