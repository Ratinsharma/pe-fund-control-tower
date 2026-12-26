import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseBillCsv, parseInvestmentsCsv, parseInvestorsCsv } from "../src/csv.ts";
import { parseWorkbook } from "../src/xlsxImport.ts";
import { plainNumber } from "../src/sheet.ts";
import { readXlsx } from "../src/xlsxReader.ts";
import { makeWorkbook, makeZip } from "./makeXlsx.ts";

describe("Excel (.xlsx) importer", () => {
  test("imports investors workbook with exact cents", async () => {
    const buf = makeWorkbook([
      ["partner_id", "partner_name", "commitment_usd", "fee_discount_pct"],
      ["LP-02", "Harbor Pension", 100000000, 0.05],
    ]);
    const res = await parseWorkbook(buf, parseInvestorsCsv);
    expect(res.ok).toBe(true);
    expect(res.sheetName).toBe("Notice");
    if (res.ok) {
      expect(res.items[0]!.partner_id).toBe("LP-02");
      expect(res.items[0]!.commitment_usd).toBe("100000000.00");
      expect(res.items[0]!.fee_discount_pct).toBe("0.05");
    }
  });

  test("rejects entire bill workbook when rows do not sum to TOTAL row", async () => {
    const buf = makeWorkbook([
      ["item_id", "partner_id", "category", "reported_amount"],
      ["L-1", "LP-01", "MANAGEMENT_FEE", "200000.00"],
      ["L-2", "LP-02", "MANAGEMENT_FEE", "304109.59"],
      ["TOTAL", "TOTAL", "MANAGEMENT_FEE", "504109.60"],
    ]);
    const res = await parseWorkbook(buf, parseBillCsv);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.row).toBe(4);
      expect(res.error.message).toContain("504109.59");
      expect(res.error.message).toContain("504109.60");
    }
  });

  test("reads a file made by openpyxl, including its dates", async () => {
    const file = readFileSync(join(import.meta.dir, "fixtures", "investments-openpyxl.xlsx"));
    const buf = file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer;
    const res = await parseWorkbook(buf, parseInvestmentsCsv);
    if (!res.ok) throw new Error(res.error.message);
    expect(res.sheetName).toBe("Investments");
    expect(res.items).toHaveLength(2);
    expect(res.items[0]).toMatchObject({ company: "Meridian", purchaseDate: "2024-03-01", cost: "60000000.00", page: "3" });
    expect(res.items[1]).toMatchObject({
      company: "Álamo <Holdings>",
      cost: "1234567.89",
      soldDate: "2026-08-16",
    });
  });

  test("reads built-in and custom date styles in both date systems", async () => {
    const styled = (serial: number, style: number) => ({ xml: `<c r="REF" s="${style}"><v>${serial}</v></c>` });
    expect((await readXlsx(makeWorkbook([[styled(46250, 1), styled(46250, 2), styled(46250, 3)]]))).rows[0]).toEqual([
      "2026-08-16",
      "2026-08-16",
      "46250",
    ]);
    expect((await readXlsx(makeWorkbook([[styled(44788, 1)]], { date1904: true }))).rows[0]).toEqual(["2026-08-16"]);
  });

  test("refuses cells it cannot read exactly", async () => {
    const message = async (xml: string) => {
      const res = await parseWorkbook(makeWorkbook([[{ xml }]]), parseBillCsv);
      return res.ok ? "" : res.error.message;
    };
    expect(await message('<c r="REF" t="e"><v>#REF!</v></c>')).toContain("A1 shows the error #REF!");
    expect(await message('<c r="REF"><f>SUM(B1:B2)</f></c>')).toContain("formula without a saved result");
    expect(await message('<c r="REF" s="1"><v>46250.5</v></c>')).toContain("time of day");
  });

  test("keeps the saved result of a formula and the row number of the sheet", async () => {
    const buf = makeWorkbook([
      ["partner_id", "reported_amount"],
      [],
      ["LP-01", { xml: '<c r="REF"><f>1+1</f><v>250.125</v></c>' }],
      ["LP-02", "abc"],
    ]);
    expect((await readXlsx(buf)).rows[2]).toEqual(["LP-01", "250.1250"]);
    const res = await parseWorkbook(buf, parseBillCsv);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.row).toBe(4);
  });

  test("reads uncompressed files and refuses files that are not .xlsx", async () => {
    expect((await readXlsx(makeWorkbook([["a", 1]], { compress: false }))).rows).toEqual([["a", "1"]]);
    for (const bytes of [new TextEncoder().encode("partner_id,amount").buffer as ArrayBuffer, makeZip({ "a.txt": "x" })]) {
      const res = await parseWorkbook(bytes, parseBillCsv);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.message).toContain(".xlsx");
    }
  });

  test("a cut-off file gives a plain message", async () => {
    const whole = makeWorkbook([["partner_id", "reported_amount"], ["LP-01", 5]]);
    const cut = new Uint8Array(whole.slice(40));
    const res = await parseWorkbook(cut.buffer as ArrayBuffer, parseBillCsv);
    expect(res.ok).toBe(false);
  });

  test("numbers in exponent form stay exact", () => {
    expect(plainNumber("1.5E-2")).toBe("0.015" + "0");
    expect(plainNumber("1.2345678901E10")).toBe("12345678901");
    expect(plainNumber("-0.5")).toBe("-0.5");
    expect(plainNumber("100")).toBe("100");
  });
});
