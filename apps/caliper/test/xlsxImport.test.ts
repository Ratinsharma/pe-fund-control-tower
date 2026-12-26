import { describe, expect, test } from "bun:test";
import * as XLSX from "xlsx";
import { parseBillWorkbook, parseInvestorsWorkbook } from "../src/xlsxImport.ts";

function makeWorkbookBuffer(rows: unknown[][], sheetName = "Notice"): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

describe("Excel (.xlsx) importer", () => {
  test("imports investors workbook with exact cents", async () => {
    const buf = makeWorkbookBuffer([
      ["partner_id", "partner_name", "commitment_usd", "fee_discount_pct"],
      ["LP-02", "Harbor Pension", 100000000, 0.05],
    ]);
    const res = await parseInvestorsWorkbook(buf);
    expect(res.ok).toBe(true);
    expect(res.sheetName).toBe("Notice");
    if (res.ok) {
      expect(res.items[0]!.partner_id).toBe("LP-02");
      expect(res.items[0]!.commitment_usd).toBe("100000000.00");
      expect(res.items[0]!.fee_discount_pct).toBe("0.05");
    }
  });

  test("rejects entire bill workbook when rows do not sum to TOTAL row", async () => {
    const buf = makeWorkbookBuffer([
      ["item_id", "partner_id", "category", "reported_amount"],
      ["L-1", "LP-01", "MANAGEMENT_FEE", "200000.00"],
      ["L-2", "LP-02", "MANAGEMENT_FEE", "304109.59"],
      ["TOTAL", "TOTAL", "MANAGEMENT_FEE", "504109.60"],
    ]);
    const res = await parseBillWorkbook(buf);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.row).toBe(4);
      expect(res.error.message).toContain("504109.59");
      expect(res.error.message).toContain("504109.60");
    }
  });
});
