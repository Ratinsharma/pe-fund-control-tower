import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseBillCsv, parseInvestmentsCsv } from "../src/csv.ts";
import { cellRef } from "../src/sheet.ts";
import { parseWorkbook } from "../src/xlsxImport.ts";
import { readXls } from "../src/xlsReader.ts";

/** Files saved by Excel itself in the 97-2003 format, holding invented data. */
function fixture(name: string): ArrayBuffer {
  const file = readFileSync(join(import.meta.dir, "fixtures", name));
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer;
}

describe("old Excel (.xls) importer", () => {
  test("reads numbers, dates, formula results and accented text", async () => {
    const res = await parseWorkbook(fixture("investments-excel.xls"), parseInvestmentsCsv);
    if (!res.ok) throw new Error(res.error.message);
    expect(res.sheetName).toBe("Investments");
    expect(res.items).toHaveLength(2);
    expect(res.items[0]).toMatchObject({
      company: "Meridian",
      security: "Series A",
      purchaseDate: "2024-03-01",
      cost: "60000000.00",
      document: "Schedule of investments",
      page: "3",
    });
    expect(res.items[1]).toMatchObject({
      company: "\u00c1lamo <Holdings> \u20ac",
      security: "Series B",
      purchaseDate: "2024-03-01",
      cost: "1234567.89",
      soldDate: "2026-08-16",
    });
    expect(readXls(fixture("investments-excel.xls")).rows[2]![4]).toBe("1000000.1250");
  });

  test("reads a long bill whose text runs across records", async () => {
    const { rows } = readXls(fixture("bill-excel.xls"));
    expect(rows).toHaveLength(701);
    for (let r = 1; r <= 700; r += 1) {
      const name = `Investor number ${r} ${r % 3 === 0 ? "\u20ac\u0141" : ""}${"x".repeat(r % 37)}`.trim();
      expect(rows[r]).toEqual([`L-${r}`, `LP-${r}`, name, "MANAGEMENT_FEE", `${r}.37`]);
    }
    const res = await parseWorkbook(fixture("bill-excel.xls"), parseBillCsv);
    expect(res.ok && res.items.length).toBe(700);
  });

  test("a password or a damaged file gives a plain message, never figures", async () => {
    const message = async (buf: ArrayBuffer) => {
      const res = await parseWorkbook(buf, parseBillCsv);
      return res.ok ? "" : res.error.message;
    };
    expect(await message(fixture("password-excel.xls"))).toContain("password");
    const whole = fixture("bill-excel.xls");
    for (const size of [600, 5_000, 40_000, whole.byteLength - 60_000]) {
      expect(await message(whole.slice(0, size))).toContain("Could not read the Excel file.");
    }
  });

  test("names cells the way Excel does", () => {
    expect([cellRef(0, 0), cellRef(9, 25), cellRef(0, 26), cellRef(0, 702)]).toEqual(["A1", "Z10", "AA1", "AAA1"]);
  });
});
