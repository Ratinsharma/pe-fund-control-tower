/** Reads an Excel sheet and hands it to the CSV parsers, so both follow the same rules. */

import type { CsvResult } from "./csv.ts";
import { csvTextSizeError, importFileSizeError, rowsToCsv, type SheetText } from "./sheet.ts";
import { isCompoundFile, readXls } from "./xlsReader.ts";
import { listXlsxSheets, readXlsx } from "./xlsxReader.ts";

export interface ReadableSheetInfo {
  name: string;
  rowCount: number;
  columnCount: number;
  headers: string[];
  sampleRows: string[][];
}

export type SheetPickResult =
  | { status: "SELECTED"; sheetName: string }
  | { status: "NEEDS_PICK"; sheets: ReadableSheetInfo[] }
  | { status: "ERROR"; message: string };

function nonEmptyRows(rows: readonly (readonly string[])[]): string[][] {
  return rows
    .map((r) => r.map((c) => c.trim()))
    .filter((r) => r.some((c) => c.length > 0));
}

function summarizeSheet(sheet: SheetText): ReadableSheetInfo | null {
  const dense = nonEmptyRows(sheet.rows);
  if (dense.length < 2) return null;
  const headerIdx = dense.slice(0, 40).findIndex((r) => r.filter((c) => c.length > 0).length >= 2);
  if (headerIdx < 0) return null;
  const headers = dense[headerIdx]!;
  const dataRows = dense.slice(headerIdx + 1);
  if (dataRows.length === 0) return null;
  const columnCount = Math.max(
    headers.length,
    ...dataRows.slice(0, 20).map((r) => r.length),
  );
  return {
    name: sheet.sheetName,
    rowCount: dense.length,
    columnCount,
    headers,
    sampleRows: dataRows.slice(0, 5),
  };
}

/**
 * Inspects every sheet in a workbook and returns the ones that contain readable
 * tabular data (a header row with at least 2 columns plus at least 1 data row).
 * Unreadable sheets (cover tabs, empty tabs, or sheets with errors) are skipped.
 */
export async function listReadableSheets(buffer: ArrayBuffer): Promise<ReadableSheetInfo[]> {
  const tooLarge = importFileSizeError(buffer.byteLength);
  if (tooLarge) return [];
  if (isCompoundFile(buffer)) {
    try {
      const sheet = readXls(buffer);
      const info = summarizeSheet(sheet);
      return info ? [info] : [];
    } catch {
      return [];
    }
  }
  let names: string[];
  try {
    names = await listXlsxSheets(buffer);
  } catch {
    return [];
  }
  const readable: ReadableSheetInfo[] = [];
  for (const name of names) {
    try {
      const sheet = await readXlsx(buffer, name);
      const info = summarizeSheet(sheet);
      if (info) readable.push(info);
    } catch {
      // Skip sheets that cannot be read cleanly.
    }
  }
  return readable;
}

/**
 * Decides how to proceed given the readable sheets in a workbook:
 * - Exactly 1 readable sheet: auto-select it and return its name.
 * - More than 1 readable sheet: return NEEDS_PICK — never choose silently.
 * - 0 readable sheets: return an explicit plain-English error.
 */
export function pickSheetForImport(sheets: readonly ReadableSheetInfo[]): SheetPickResult {
  if (sheets.length === 0) {
    return {
      status: "ERROR",
      message: "No readable data sheets were found in this workbook. Make sure at least one tab has a header row and at least one data row.",
    };
  }
  if (sheets.length === 1) {
    return { status: "SELECTED", sheetName: sheets[0]!.name };
  }
  return { status: "NEEDS_PICK", sheets: [...sheets] };
}

export async function parseWorkbook<T>(
  buffer: ArrayBuffer,
  parse: (csv: string) => CsvResult<T>,
  sheetName?: string,
): Promise<CsvResult<T> & { sheetName?: string }> {
  try {
    // Decided by content: a file's name can carry the wrong ending.
    const sheet = isCompoundFile(buffer) ? readXls(buffer, sheetName) : await readXlsx(buffer, sheetName);
    return { ...parse(rowsToCsv(sheet.rows)), sheetName: sheet.sheetName };
  } catch (err) {
    // A damaged file makes the byte reader throw a RangeError, which means nothing to a user.
    const reason = err instanceof RangeError ? "The file is damaged." : err instanceof Error ? err.message : String(err);
    return { ok: false, error: { row: 1, message: `Could not read the Excel file. ${reason}` } };
  }
}

export const TABLE_FILES = ".csv,text/csv,.xlsx,.xls";

export async function readTableFile<T>(file: File, parse: (csv: string) => CsvResult<T>): Promise<CsvResult<T>> {
  const tooLarge = importFileSizeError(file.size);
  if (tooLarge) return { ok: false, error: { row: 1, message: tooLarge } };
  if (/\.xlsx?$/i.test(file.name)) return parseWorkbook(await file.arrayBuffer(), parse);
  const text = await file.text();
  const csvTooLarge = csvTextSizeError(text);
  if (csvTooLarge) return { ok: false, error: { row: 1, message: csvTooLarge } };
  return parse(text);
}
