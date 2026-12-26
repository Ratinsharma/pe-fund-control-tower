/**
 * Browser-side Excel (.xlsx / .xls) importer backed by SheetJS (`xlsx`).
 * Converts the chosen worksheet to RFC-4180 CSV text and delegates to the
 * strict exact-cent parsers in `./csv.ts` so TOTAL-row checks and exact BigInt
 * rounding are guaranteed identical to CSV uploads.
 */

import * as XLSX from "xlsx";
import { parseBillCsv, parseInvestorsCsv, type CsvResult } from "./csv.ts";
import type { NoticeLineItemInput, PartnerFeeOverrideInput } from "@caliper/engine";

export function listWorkbookSheets(buffer: ArrayBuffer): string[] {
  const wb = XLSX.read(buffer, { type: "array", raw: true });
  return [...wb.SheetNames];
}

export function sheetToCsvText(buffer: ArrayBuffer, sheetName?: string): { sheetName: string; csv: string } {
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

export function parseInvestorsWorkbook(
  buffer: ArrayBuffer,
  sheetName?: string,
): CsvResult<PartnerFeeOverrideInput> & { sheetName?: string } {
  try {
    const { sheetName: used, csv } = sheetToCsvText(buffer, sheetName);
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

export function parseBillWorkbook(
  buffer: ArrayBuffer,
  sheetName?: string,
): CsvResult<NoticeLineItemInput> & { sheetName?: string } {
  try {
    const { sheetName: used, csv } = sheetToCsvText(buffer, sheetName);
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
