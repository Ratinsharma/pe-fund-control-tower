import { describe, expect, test } from "bun:test";
import {
  applyColumnMapping,
  BILL_TARGET_FIELDS,
  INVESTMENT_TARGET_FIELDS,
  INVESTOR_TARGET_FIELDS,
  suggestColumnMapping,
} from "../src/columnMapping.ts";
import {
  detectDelimiter,
  parseBillCsv,
  parseInvestmentsCsv,
  parseInvestorsCsv,
} from "../src/csv.ts";
import { rowsToCsv } from "../src/sheet.ts";
import {
  BILLS_TEMPLATE_CSV,
  BILLS_TEMPLATE_FILENAME,
  INVESTMENTS_TEMPLATE_CSV,
  INVESTMENTS_TEMPLATE_FILENAME,
  INVESTORS_TEMPLATE_CSV,
  INVESTORS_TEMPLATE_FILENAME,
} from "../src/templates.ts";
import { listReadableSheets, parseWorkbook, pickSheetForImport } from "../src/xlsxImport.ts";
import { makeZip, type Cell } from "./makeXlsx.ts";

const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function colLetters(i: number): string {
  return i < 26 ? String.fromCharCode(65 + i) : colLetters(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26));
}

function makeMultiSheetWorkbook(sheets: { name: string; rows: Cell[][] }[]): ArrayBuffer {
  const strings: string[] = [];
  const parts: Record<string, string> = {};
  const sheetEntries: string[] = [];
  const relEntries: string[] = [];

  sheets.forEach((sheet, idx) => {
    const id = idx + 1;
    const sheetRows = sheet.rows.map((row, r) => {
      const cells = row.map((cell, c) => {
        const ref = `${colLetters(c)}${r + 1}`;
        if (cell === null || cell === "") return "";
        if (typeof cell === "number") return `<c r="${ref}"><v>${cell}</v></c>`;
        if (typeof cell === "string") return `<c r="${ref}" t="s"><v>${strings.push(cell) - 1}</v></c>`;
        return cell.xml.replace("REF", ref);
      });
      return `<row r="${r + 1}">${cells.join("")}</row>`;
    });
    sheetEntries.push(`<sheet name="${escapeXml(sheet.name)}" sheetId="${id}" r:id="rId${id}"/>`);
    relEntries.push(`<Relationship Id="rId${id}" Target="worksheets/sheet${id}.xml"/>`);
    parts[`xl/worksheets/sheet${id}.xml`] = `<worksheet><sheetData>${sheetRows.join("")}</sheetData></worksheet>`;
  });

  parts["xl/workbook.xml"] = `<workbook><workbookPr date1904="0"/><sheets>${sheetEntries.join("")}</sheets></workbook>`;
  parts["xl/_rels/workbook.xml.rels"] = `<Relationships>${relEntries.join("")}</Relationships>`;
  parts["xl/sharedStrings.xml"] = `<sst>${strings.map((s) => `<si><t>${escapeXml(s)}</t></si>`).join("")}</sst>`;
  parts["xl/styles.xml"] = `<styleSheet><numFmts/><cellXfs><xf numFmtId="0"/></cellXfs></styleSheet>`;
  return makeZip(parts);
}

describe("Step 3: Paste straight from Excel (TSV)", () => {
  test("detects tab delimiter even when quoted currency values contain commas", () => {
    const tsv = [
      "partner_id\tpartner_name\tcommitment_usd",
      'LP-01\t"Alpha Pension"\t"$100,000,000.00"',
    ].join("\n");
    expect(detectDelimiter(tsv)).toBe("\t");
  });

  test("parses investors pasted as TSV from Excel", () => {
    const tsv = [
      "partner_id\tpartner_name\tcommitment_usd\tfee_discount_pct",
      "LP-01\tAlpha Pension\t100,000,000.00\t0.00",
      'LP-02\tHarbor Pension\t"$50,000,000.25"\t0.10',
    ].join("\n");
    const res = parseInvestorsCsv(tsv);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.items).toHaveLength(2);
      expect(res.items[0]!.partner_id).toBe("LP-01");
      expect(res.items[1]!.commitment_usd).toBe("50000000.25");
      expect(res.items[1]!.fee_discount_pct).toBe("0.10");
    }
  });

  test("parses investments pasted as TSV from Excel", () => {
    const tsv = [
      "company\tpurchase_date\tcost\tdocument\tpage",
      "Meridian\t2024-03-01\t60,000,000.00\tSchedule of Investments\t3",
      "Harbor Co\t2025-01-15\t12,500,000.50\tSchedule of Investments\t4",
    ].join("\n");
    const res = parseInvestmentsCsv(tsv);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.items).toHaveLength(2);
      expect(res.items[0]!.company).toBe("Meridian");
      expect(res.items[0]!.cost).toBe("60000000.00");
      expect(res.items[1]!.cost).toBe("12500000.50");
    }
  });

  test("parses bills pasted as TSV from Excel including TOTAL check", () => {
    const tsv = [
      "item_id\tpartner_id\tcategory\treported_amount\tdescription",
      "L-1\tLP-01\tMANAGEMENT_FEE\t200,000.00\tQ3 fee",
      "L-2\tLP-02\tMANAGEMENT_FEE\t304,109.59\tQ3 fee",
      "TOTAL\tTOTAL\tMANAGEMENT_FEE\t504,109.59\t",
    ].join("\n");
    const res = parseBillCsv(tsv);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.items).toHaveLength(2);
      expect(res.totalCents).toBe("504109.59");
    }
  });

  test("rejects TSV tab-bomb over MAX_TOTAL_CELLS", () => {
    const res = parseBillCsv("\t".repeat(2_000_001));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toContain("too many cells");
  });
});

describe("Step 3: Sheet picker helper", () => {
  test("auto-selects and names the single readable sheet when a cover tab is present", async () => {
    const buf = makeMultiSheetWorkbook([
      {
        name: "Cover",
        rows: [
          ["Meridian Fund III — Q3 2026 Fee Notice"],
          ["Prepared by: Example Admin LLC"],
          ["Confidential"],
        ],
      },
      {
        name: "Notice Data",
        rows: [
          ["partner_id", "reported_amount"],
          ["LP-01", "250000.00"],
          ["LP-02", "125000.00"],
        ],
      },
    ]);
    const sheets = await listReadableSheets(buf);
    expect(sheets).toHaveLength(1);
    expect(sheets[0]!.name).toBe("Notice Data");

    const decision = pickSheetForImport(sheets);
    expect(decision).toEqual({ status: "SELECTED", sheetName: "Notice Data" });

    const parsed = await parseWorkbook(buf, parseBillCsv, decision.status === "SELECTED" ? decision.sheetName : undefined);
    expect(parsed.ok).toBe(true);
    expect(parsed.sheetName).toBe("Notice Data");
  });

  test("refuses to choose silently when Draft and Final are both readable", async () => {
    const buf = makeMultiSheetWorkbook([
      {
        name: "Draft",
        rows: [
          ["partner_id", "reported_amount"],
          ["LP-01", "250000.00"],
        ],
      },
      {
        name: "Final",
        rows: [
          ["partner_id", "reported_amount"],
          ["LP-01", "250000.00"],
          ["LP-02", "125000.00"],
        ],
      },
    ]);
    const sheets = await listReadableSheets(buf);
    expect(sheets.map((s) => s.name)).toEqual(["Draft", "Final"]);

    const decision = pickSheetForImport(sheets);
    expect(decision.status).toBe("NEEDS_PICK");
    if (decision.status === "NEEDS_PICK") {
      expect(decision.sheets.map((s) => s.name)).toEqual(["Draft", "Final"]);
    }
  });

  test("returns explicit plain-English error when 0 sheets are readable", async () => {
    const buf = makeMultiSheetWorkbook([
      { name: "Empty", rows: [] },
      { name: "Cover", rows: [["Only a title"]] },
    ]);
    const sheets = await listReadableSheets(buf);
    expect(sheets).toHaveLength(0);

    const decision = pickSheetForImport(sheets);
    expect(decision.status).toBe("ERROR");
    if (decision.status === "ERROR") {
      expect(decision.message.toLowerCase()).toContain("no readable data sheets");
    }
  });
});

describe("Step 3: Structured dropdown column mapping", () => {
  test("suggests mappings over the first 5 rows with unfamiliar headings and applies them cleanly", () => {
    const headers = ["Acct Code", "Full Legal Name", "Capital Committed", "Side Letter Disc", "Unused Note"];
    const sampleRows = [
      ["LP-01", "Alpha Pension", "100,000,000.00", "0.00", "a"],
      ["LP-02", "Beta Endowment", "50,000,000.00", "0.10", "b"],
      ["LP-03", "Gamma Trust", "25,000,000.00", "0.00", "c"],
      ["LP-04", "Delta Family", "10,000,000.00", "0.05", "d"],
      ["LP-05", "Epsilon Fund", "5,000,000.00", "0.00", "e"],
      ["LP-06", "Zeta Fund", "1,000,000.00", "0.00", "f"],
    ];
    const suggested = suggestColumnMapping(headers, sampleRows, INVESTOR_TARGET_FIELDS);
    expect(suggested.sampleRows).toHaveLength(5);
    expect(suggested.mapping["Full Legal Name"]).toBe("partner_name");
    expect(suggested.mapping["Capital Committed"]).toBe("commitment_usd");

    // Simulate user picking "partner_id" from the dropdown for "Acct Code".
    const userMapping = { ...suggested.mapping, "Acct Code": "partner_id" };
    const remapped = applyColumnMapping(sampleRows, userMapping, headers);
    const parsed = parseInvestorsCsv(rowsToCsv(remapped));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.items).toHaveLength(6);
      expect(parsed.items[0]!.partner_id).toBe("LP-01");
      expect(parsed.items[1]!.commitment_usd).toBe("50000000.00");
    }
  });

  test("bill and investment target field specs identify missing required columns", () => {
    const missingBill = suggestColumnMapping(["Memo"], [["Q3"]], BILL_TARGET_FIELDS);
    expect(missingBill.missingRequired).toContain("partner_id");
    expect(missingBill.missingRequired).toContain("reported_amount");

    const missingInv = suggestColumnMapping(["Company"], [["Meridian"]], INVESTMENT_TARGET_FIELDS);
    expect(missingInv.missingRequired).toContain("purchase_date");
    expect(missingInv.missingRequired).toContain("cost");
    expect(missingInv.missingRequired).toContain("document");
    expect(missingInv.missingRequired).toContain("page");
  });
});

describe("Step 3: Blank CSV templates", () => {
  test("exports filenames and round-trips all 3 templates cleanly through their parsers", () => {
    expect(INVESTORS_TEMPLATE_FILENAME).toMatch(/\.csv$/);
    expect(INVESTMENTS_TEMPLATE_FILENAME).toMatch(/\.csv$/);
    expect(BILLS_TEMPLATE_FILENAME).toMatch(/\.csv$/);

    const inv = parseInvestorsCsv(
      `${INVESTORS_TEMPLATE_CSV}LP-01,Alpha Pension,100000000.00,false,false,0.00,,,0.00`,
    );
    expect(inv.ok).toBe(true);
    if (inv.ok) expect(inv.items[0]!.partner_id).toBe("LP-01");

    const investments = parseInvestmentsCsv(
      `${INVESTMENTS_TEMPLATE_CSV}Meridian,Common,2024-03-01,60000000.00,,,,,Schedule,3`,
    );
    expect(investments.ok).toBe(true);
    if (investments.ok) expect(investments.items[0]!.company).toBe("Meridian");

    const bills = parseBillCsv(
      `${BILLS_TEMPLATE_CSV}L-1,LP-01,Alpha Pension,MANAGEMENT_FEE,250000.00,,Q3 management fee`,
    );
    expect(bills.ok).toBe(true);
    if (bills.ok) expect(bills.items[0]!.reported_amount).toBe("250000.00");
  });
});
