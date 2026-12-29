import { describe, expect, test } from "bun:test";
import { parseBillCsv } from "../src/csv.ts";
import { readBillFile } from "../src/ilpaImport.ts";
import { safeCsvCell } from "../src/rowModel.ts";
import { MAX_IMPORT_FILE_BYTES, MAX_SHARED_STRINGS } from "../src/sheet.ts";
import { readTableFile } from "../src/xlsxImport.ts";
import { readXlsx } from "../src/xlsxReader.ts";
import { makeWorkbook, makeZip } from "./makeXlsx.ts";

describe("CSV formula injection (CWE-1236)", () => {
  test("escapes triggers hiding behind whitespace Excel/Sheets strip", () => {
    for (const dangerous of [
      "=SUM(A1:A2)",
      " =2+5",
      "\t=2+5",
      "\r=2+5",
      "\u00a0=2+5",
      "\ufeff@cmd",
      "|calc",
      "+2+5",
      "-2+5",
      "@cmd",
    ]) {
      expect(safeCsvCell(dangerous).startsWith("'") || safeCsvCell(dangerous).startsWith("\"'")).toBe(true);
    }
  });

  test("plain signed numbers stay numeric, ordinary text untouched", () => {
    expect(safeCsvCell("-100")).toBe("-100");
    expect(safeCsvCell("+100")).toBe("+100");
    expect(safeCsvCell("-123.45")).toBe("-123.45");
    expect(safeCsvCell("Harbor Pension")).toBe("Harbor Pension");
    expect(safeCsvCell('a,"b"')).toBe('"a,""b"""');
  });
});

describe("import DoS caps", () => {
  test("sparse-wide sheet (30k rows, one cell at XFD) refuses fast instead of hanging", async () => {
    const rows = Array.from({ length: 30_000 }, (_, i) => `<row r="${i + 1}"><c r="XFD${i + 1}"><v>1</v></c></row>`).join("");
    const buf = makeZip({
      "xl/workbook.xml": `<workbook><sheets><sheet name="Notice" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rows}</sheetData></worksheet>`,
    });
    const started = performance.now();
    await expect(readXlsx(buf)).rejects.toThrow("too many cells");
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  test("shared-string table over the cap refuses", async () => {
    const shared = `<sst>${"<si><t>x</t></si>".repeat(MAX_SHARED_STRINGS + 1)}</sst>`;
    const buf = makeZip({
      "xl/workbook.xml": `<workbook><sheets><sheet name="Notice" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>`,
      "xl/sharedStrings.xml": shared,
    });
    await expect(readXlsx(buf)).rejects.toThrow("too many text values");
  });

  test("oversized files refuse before being read into memory", async () => {
    const bomb = {
      name: "bill.csv",
      size: MAX_IMPORT_FILE_BYTES + 1,
      text: async () => {
        throw new Error("must not be read");
      },
      arrayBuffer: async () => {
        throw new Error("must not be read");
      },
    } as unknown as File;
    const table = await readTableFile(bomb, parseBillCsv);
    expect(table.ok).toBe(false);
    if (!table.ok) expect(table.error.message).toContain("too large");
    const bill = await readBillFile(bomb);
    expect(bill.ok).toBe(false);
    if (!bill.ok) expect(bill.error.message).toContain("too large");
    await expect(readXlsx(new ArrayBuffer(MAX_IMPORT_FILE_BYTES + 1))).rejects.toThrow("too large");
  });

  test("CSV comma-bomb inside the file-size cap refuses on total cells", () => {
    const res = parseBillCsv(",".repeat(2_000_001));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toContain("too many cells");
  });

  test("ordinary workbook still reads", async () => {
    const buf = makeWorkbook([
      ["partner_id", "partner_name"],
      ["LP-01", "Harbor Pension"],
    ]);
    expect((await readXlsx(buf)).rows[1]).toEqual(["LP-01", "Harbor Pension"]);
  });
});
