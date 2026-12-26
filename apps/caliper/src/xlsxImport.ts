/** Reads an .xlsx sheet and hands it to the CSV parsers, so both follow the same rules. */

import type { CsvResult } from "./csv.ts";
import { readXlsx, rowsToCsv } from "./xlsxReader.ts";

export async function parseWorkbook<T>(
  buffer: ArrayBuffer,
  parse: (csv: string) => CsvResult<T>,
  sheetName?: string,
): Promise<CsvResult<T> & { sheetName?: string }> {
  try {
    const sheet = await readXlsx(buffer, sheetName);
    return { ...parse(rowsToCsv(sheet.rows)), sheetName: sheet.sheetName };
  } catch (err) {
    // A damaged file makes the byte reader throw a RangeError, which means nothing to a user.
    const reason = err instanceof RangeError ? "The file is damaged." : err instanceof Error ? err.message : String(err);
    return { ok: false, error: { row: 1, message: `Could not read the Excel file. ${reason}` } };
  }
}
