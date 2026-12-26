/** Reads an Excel sheet and hands it to the CSV parsers, so both follow the same rules. */

import type { CsvResult } from "./csv.ts";
import { rowsToCsv } from "./sheet.ts";
import { isCompoundFile, readXls } from "./xlsReader.ts";
import { readXlsx } from "./xlsxReader.ts";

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
  return /\.xlsx?$/i.test(file.name) ? parseWorkbook(await file.arrayBuffer(), parse) : parse(await file.text());
}
