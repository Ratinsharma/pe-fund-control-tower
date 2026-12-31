/** Rules shared by the .xlsx and .xls readers, so a cell reads the same from either. */

export const MAX_ROWS = 200_000;

/**
 * Import size caps (security report HIGH-2). Each bound alone is not enough:
 * rows x columns materialised is what freezes the tab, so the product is
 * capped, as are the file itself and the shared-string table.
 */
export const MAX_IMPORT_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_TOTAL_CELLS = 2_000_000;
export const MAX_SHARED_STRINGS = 500_000;

/** Plain-language refusal when an import file is over the size cap, else null. */
export function importFileSizeError(size: number): string | null {
  return size > MAX_IMPORT_FILE_BYTES
    ? `This file is too large to read safely (limit ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB). Split it or save a smaller copy and try again.`
    : null;
}

/**
 * Same caps for CSV/TSV text, checked before any splitting: cells are bounded
 * by delimiters (`,`, `\t`, `;`) + newlines + 1 (quoted delimiters overcount,
 * which only refuses files already far beyond a real bill), so a delimiter-bomb
 * inside the file-size cap still refuses fast instead of materialising millions
 * of cells.
 */
export function csvTextSizeError(text: string): string | null {
  const tooLarge = importFileSizeError(text.length);
  if (tooLarge) return tooLarge;
  let cells = 1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "," || ch === "\t" || ch === ";" || ch === "\n") {
      cells += 1;
      if (cells > MAX_TOTAL_CELLS) return "This file has too many cells to read safely. Split it and try again.";
    }
  }
  return null;
}

export interface SheetText {
  sheetName: string;
  rows: string[][];
}

export function fail(message: string): never {
  throw new Error(message);
}

/** Writes row 0, column 27 as AB1. */
export function cellRef(row: number, col: number): string {
  let letters = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return `${letters}${row + 1}`;
}

/** Writes 1.5E-2 as 0.015 so that later parsing stays exact. */
export function plainNumber(raw: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(raw.trim());
  if (!m) return fail(`"${raw}" is not a number.`);
  const [, sign, whole, frac = "", expText = "0"] = m;
  const exp = Number(expText);
  if (Math.abs(exp) > 400) fail(`"${raw}" is out of range.`);
  let digits = whole! + frac;
  let point = whole!.length + exp;
  if (point <= 0) {
    digits = "0".repeat(1 - point) + digits;
    point = 1;
  }
  digits = digits.padEnd(point, "0");
  const left = digits.slice(0, point).replace(/^0+(?=\d)/, "");
  const right = digits.slice(point).replace(/0+$/, "");
  // Two decimals at least, so a cell holding 250.125 is never read as 250 thousand.
  const shown = right.length === 3 ? `${right}0` : right;
  return `${sign}${left}${shown ? `.${shown}` : ""}`;
}

/** Excel stores dates as day numbers. Only whole days are accepted. */
export function serialToIso(raw: string, date1904: boolean): string {
  const text = plainNumber(raw);
  if (!/^\d+$/.test(text)) return fail(`A date cell holds a time of day (${raw}). Use whole dates.`);
  const serial = Number(text) + (date1904 ? 1462 : 0);
  if (serial < 61 || serial > 2_958_465) return fail(`Date number ${raw} is out of range.`);
  return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
}

/** `code` is the file's own format text. Without one, the number names a built-in format. */
export function isDateFormat(id: number, code?: string): boolean {
  if (code !== undefined) return /[dy]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]|_./g, ""));
  return (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58);
}

export function rowsToCsv(rows: readonly (readonly string[])[]): string {
  return rows
    .map((r) => r.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(","))
    .join("\n");
}
