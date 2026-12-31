/**
 * Adapter for the ILPA Capital Call & Distribution Template (v2.0).
 *
 * A genuine ILPA notice is not a bill table: the LP identity sits in the
 * header block, the money sits in a transaction table keyed by ILPA
 * transaction type, and the management-fee working sits in an optional
 * supplemental section. This reads that layout into ordinary bill lines.
 *
 * Fee and other modelled lines are fail-closed (bad amount, supplemental
 * mismatch, blank LP identity all refuse). Transaction types Caliper does
 * not model are tolerated: listed as present, not checked, never silently
 * dropped and never counted in the checked total.
 */

import { formatCents, type ItemCategory, type NoticeLineItemInput } from "@caliper/engine";
import { parseBillCsv, parseExactCents, type CsvResult } from "./csv.ts";
import type { NoticeMeta, NotCheckedNoticeLine } from "./ledger.ts";
import { csvTextSizeError, importFileSizeError } from "./sheet.ts";
import { isCompoundFile, readXls } from "./xlsReader.ts";
import { parseWorkbook } from "./xlsxImport.ts";
import { readXlsx } from "./xlsxReader.ts";

export const ILPA_SHEET_NAME = "Call & Distribution Template";

/** Unmodelled lines: present in the notice, not checked. Saved with the
 * bill in the fund file (see ledger.ts), never silently dropped. */
export type IlpaNotCheckedLine = NotCheckedNoticeLine;
export type IlpaNoticeMeta = NoticeMeta;

export type IlpaResult =
  | { ok: true; items: NoticeLineItemInput[]; totalCents: string; meta: IlpaNoticeMeta }
  | { ok: false; error: { row: number; message: string } };

/** ILPA transaction types this adapter can carry into a bill, by category. */
const TYPE_CATEGORY: Record<string, ItemCategory> = {
  "capital call: management fees": "MANAGEMENT_FEE",
  "capital call: investments": "CAPITAL_CALL",
  "capital call: working capital": "CAPITAL_CALL",
  "capital call: subsequent close interest": "EQUALIZATION_INTEREST",
};

function norm(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Value in the first non-empty cell to the right of a label cell. */
function labelValue(rows: readonly (readonly string[])[], label: string): string {
  for (const row of rows) {
    const i = row.findIndex((c) => norm(c) === label);
    if (i >= 0) {
      for (let j = i + 1; j < row.length; j += 1) {
        if ((row[j] ?? "").trim()) return row[j]!.trim();
      }
      return "";
    }
  }
  return "";
}

/** True when the rows carry the ILPA notice markers, wherever they sit. */
export function isIlpaNotice(rows: readonly (readonly string[])[]): boolean {
  const flat = rows.map((r) => r.map(norm));
  const hasLp = flat.some((r) => r.includes("lp / id number"));
  const hasTable = flat.some(
    (r) => r.includes("transaction description") && r.includes("transaction type"),
  );
  return hasLp && hasTable;
}

export function parseIlpaNotice(rows: readonly (readonly string[])[]): IlpaResult {
  const fail = (row: number, message: string): IlpaResult => ({ ok: false, error: { row, message } });
  if (!isIlpaNotice(rows)) {
    return fail(1, "This sheet is not an ILPA Capital Call & Distribution notice.");
  }
  const lpId = labelValue(rows, "lp / id number");
  if (!lpId) return fail(1, "ILPA notice: LP / ID Number is blank, so the bill has no investor.");

  const headerIdx = rows.findIndex((r) => {
    const n = r.map(norm);
    return n.includes("transaction description") && n.includes("transaction type");
  });
  const header = rows[headerIdx]!.map(norm);
  const descCol = header.indexOf("transaction description");
  const typeCol = header.indexOf("transaction type");
  const amtCol = header.findIndex((h) => h.startsWith("lp amount"));
  if (amtCol < 0) return fail(headerIdx + 1, "ILPA notice: no LP Amount column in the transaction table.");

  const items: NoticeLineItemInput[] = [];
  const notChecked: IlpaNotCheckedLine[] = [];
  let sumCents = 0n;
  let feeCents = 0n;
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const row = rows[i]!;
    // The supplemental section follows the transaction table; its labels are
    // not transaction types, so stop at its heading.
    if (norm(row[descCol] ?? "").startsWith("supplemental calculations")) break;
    const type = norm(row[typeCol] ?? "");
    if (!type) continue;
    const amtRaw = (row[amtCol] ?? "").trim();
    const category = TYPE_CATEGORY[type];
    if (!category) {
      notChecked.push({
        row: i + 1,
        type: (row[typeCol] ?? "").trim(),
        description: (row[descCol] ?? "").trim(),
        amount: amtRaw,
      });
      continue;
    }
    const cents = parseExactCents(amtRaw);
    if (cents === null || cents < 0n) {
      return fail(i + 1, `Row ${i + 1}: invalid LP Amount "${amtRaw}" (ILPA amounts are entered positive).`);
    }
    sumCents += cents;
    if (category === "MANAGEMENT_FEE") feeCents += cents;
    items.push({
      item_id: `ILPA-${i + 1}`,
      partner_id: lpId,
      partner_name: "",
      category,
      reported_amount: formatCents(cents),
      deal_id: "",
      description: (row[descCol] ?? "").trim(),
    });
  }
  if (items.length === 0)
    return fail(headerIdx + 2, "ILPA notice: no modelled transaction lines found, so there is no fee to check.");

  const supplemental = {
    gross: labelValue(rows, "gross calculation"),
    waiver: labelValue(rows, "waiver amount"),
    offset: labelValue(rows, "fee offset"),
    net: labelValue(rows, "capital call: management fees (investor #x)"),
  };
  // The supplemental net fee, when printed as a number, must be the fee lines.
  const netCents = supplemental.net ? parseExactCents(supplemental.net) : null;
  if (netCents !== null && netCents !== feeCents) {
    return fail(
      1,
      `ILPA notice refused: management-fee lines sum to ${formatCents(feeCents)}, but the supplemental calculation states ${formatCents(netCents)}.`,
    );
  }

  return {
    ok: true,
    items,
    totalCents: formatCents(sumCents),
    meta: {
      notChecked,
      fundName: labelValue(rows, "fund name"),
      currency: labelValue(rows, "fund currency"),
      lpId,
      lpCommitment: labelValue(rows, "lp commitment"),
      noticeDate: labelValue(rows, "notice date"),
      dueDate: labelValue(rows, "due date"),
      supplemental,
    },
  };
}

async function sheetRows(buffer: ArrayBuffer, sheetName?: string) {
  return isCompoundFile(buffer) ? readXls(buffer, sheetName) : readXlsx(buffer, sheetName);
}

/**
 * Reads a bill workbook: an ILPA notice when the workbook carries one
 * (its own sheet, or a renamed single sheet), otherwise the ordinary
 * bill table. The ordinary path and its errors are unchanged.
 */
export async function parseBillWorkbook(
  buffer: ArrayBuffer,
  /** Column mapping for ordinary bill tables; an ILPA notice is read as it stands. */
  mapText: (text: string) => string = (text) => text,
): Promise<CsvResult<NoticeLineItemInput> & { sheetName?: string; ilpa?: IlpaNoticeMeta }> {
  try {
    const named = await sheetRows(buffer, ILPA_SHEET_NAME);
    const candidate = named.sheetName === ILPA_SHEET_NAME ? named : await sheetRows(buffer);
    if (isIlpaNotice(candidate.rows)) {
      const res = parseIlpaNotice(candidate.rows);
      return res.ok
        ? { ok: true, items: res.items, totalCents: res.totalCents, sheetName: candidate.sheetName, ilpa: res.meta }
        : { ok: false, error: res.error, sheetName: candidate.sheetName };
    }
  } catch {
    // Not readable as a workbook at all: let the ordinary path say so.
  }
  return parseWorkbook(buffer, (text) => parseBillCsv(mapText(text)));
}

/** Load-bill file entry point: ILPA notices and ordinary bill tables, .csv as before. */
export async function readBillFile(
  file: File,
  mapText: (text: string) => string = (text) => text,
): Promise<CsvResult<NoticeLineItemInput> & { sheetName?: string; ilpa?: IlpaNoticeMeta }> {
  const tooLarge = importFileSizeError(file.size);
  if (tooLarge) return { ok: false, error: { row: 1, message: tooLarge } };
  if (/\.xlsx?$/i.test(file.name)) return parseBillWorkbook(await file.arrayBuffer(), mapText);
  const text = await file.text();
  const csvTooLarge = csvTextSizeError(text);
  if (csvTooLarge) return { ok: false, error: { row: 1, message: csvTooLarge } };
  return parseBillCsv(mapText(text));
}
