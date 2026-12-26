/**
 * Browser-side Excel (.xlsx / .xls) importer backed by SheetJS (`xlsx`).
 * Uses dynamic `import("xlsx")` so the spreadsheet library is code-split into
 * its own chunk and only loaded when the controller opens an Excel file.
 * Delegates parsed CSV text to `./csv.ts` so exact-cent BigInt rounding and
 * TOTAL-row rejection remain identical to CSV uploads.
 */

import { parseBillCsv, parseInvestorsCsv, type CsvResult } from "./csv.ts";
import type { NoticeLineItemInput, PartnerFeeOverrideInput } from "@caliper/engine";

async function loadXlsx() {
  return import("xlsx");
}

export async function listWorkbookSheets(buffer: ArrayBuffer): Promise<string[]> {
  const XLSX = await loadXlsx();
  const wb = XLSX.read(buffer, { type: "array", raw: true });
  return [...wb.SheetNames];
}

export async function sheetToCsvText(
  buffer: ArrayBuffer,
  sheetName?: string,
): Promise<{ sheetName: string; csv: string }> {
  const XLSX = await loadXlsx();
  const wb = XLSX.read(buffer, { type: "array", raw: true });
  const target = sheetName && wb.SheetNames.includes(sheetName) ? sheetName : wb.SheetNames[0];
  if (!target) {
    throw new Error("Workbook contains no sheets.");
  }
  const sheet = wb.Sheets[target];
  if (!sheet) {
    throw new Error(`Worksheet "${target}" could not be read.`);
  }
  const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
  return { sheetName: target, csv };
}

export async function parseInvestorsWorkbook(
  buffer: ArrayBuffer,
  sheetName?: string,
): Promise<CsvResult<PartnerFeeOverrideInput> & { sheetName?: string }> {
  try {
    const { sheetName: used, csv } = await sheetToCsvText(buffer, sheetName);
    const res = parseInvestorsCsv(csv);
    return { ...res, sheetName: used };
  } catch (err) {
    return {
      ok: false,
      error: {
        row: 1,
        message: `Could not read Excel workbook: ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  }
}

export async function parseBillWorkbook(
  buffer: ArrayBuffer,
  sheetName?: string,
): Promise<CsvResult<NoticeLineItemInput> & { sheetName?: string }> {
  try {
    const { sheetName: used, csv } = await sheetToCsvText(buffer, sheetName);
    const res = parseBillCsv(csv);
    return { ...res, sheetName: used };
  } catch (err) {
    return {
      ok: false,
      error: {
        row: 1,
        message: `Could not read Excel workbook: ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  }
}
