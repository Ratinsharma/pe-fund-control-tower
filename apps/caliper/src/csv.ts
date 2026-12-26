/**
 * Strict exact-arithmetic CSV parsers for investors and fee bills.
 * Zero floating point: all money uses `@caliper/engine` BigInt rationals/cents.
 * Supports wild-admin header aliases, leading banner/title rows, currency
 * symbols, and accounting parenthesized negatives `(100,000.00)`.
 */

import {
  formatCents,
  parseDecimal,
  ratToCents,
  type ItemCategory,
  type NoticeLineItemInput,
  type PartnerFeeOverrideInput,
} from "@caliper/engine";

export interface CsvParseError {
  row: number;
  message: string;
}

export type CsvResult<T> =
  | { ok: true; items: T[]; totalCents?: string }
  | { ok: false; error: CsvParseError };

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function normHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function findHeaderCol(header: readonly string[], aliases: readonly string[]): number {
  for (const alias of aliases) {
    const idx = header.indexOf(alias);
    if (idx >= 0) return idx;
  }
  return -1;
}

function findHeaderRow(
  lines: readonly string[],
  requiredGroups: readonly (readonly string[])[],
): { rowIndex: number; header: string[] } | null {
  const limit = Math.min(lines.length, 25);
  for (let i = 0; i < limit; i += 1) {
    const header = splitCsvLine(lines[i]!).map(normHeader);
    if (requiredGroups.every((group) => findHeaderCol(header, group) >= 0)) {
      return { rowIndex: i, header };
    }
  }
  return null;
}

function cleanAmountText(raw: string): string {
  const trimmed = raw.trim();
  const isParenNeg = /^\(.*\)$/.test(trimmed);
  const unwrapped = isParenNeg ? trimmed.slice(1, -1) : trimmed;
  const cleaned = unwrapped.replace(/[$€£,\s]/g, "").replace(/\u2212/g, "-");
  if (cleaned.length === 0) return "";
  if (isParenNeg && !cleaned.startsWith("-")) {
    return `-${cleaned}`;
  }
  return cleaned;
}

function parseExactCents(raw: string): bigint | null {
  const cleaned = cleanAmountText(raw);
  if (cleaned.length === 0) return null;
  const r = parseDecimal(cleaned);
  if (r === null) return null;
  return ratToCents(r);
}

function parseBool(raw: string | undefined): boolean {
  if (!raw) return false;
  const v = raw.trim().toLowerCase();
  return v === "true" || v === "yes" || v === "1" || v === "y";
}

function normalizeCategory(raw: string): ItemCategory | null {
  const v = normHeader(raw).toUpperCase();
  if (v === "MANAGEMENT_FEE" || v === "MGMT_FEE" || v === "FEE" || v === "QUARTERLY_FEE") {
    return "MANAGEMENT_FEE";
  }
  if (v === "FEE_OFFSET" || v === "OFFSET" || v === "CREDIT" || v === "OFFSET_CREDIT") {
    return "FEE_OFFSET";
  }
  if (v === "CAPITAL_CALL" || v === "CALL") return "CAPITAL_CALL";
  if (v === "DISTRIBUTION" || v === "DIST") return "DISTRIBUTION";
  if (v === "RECALLABLE_DISTRIBUTION" || v === "RECALLABLE") return "RECALLABLE_DISTRIBUTION";
  if (v === "EQUALIZATION_PRINCIPAL") return "EQUALIZATION_PRINCIPAL";
  if (v === "EQUALIZATION_INTEREST") return "EQUALIZATION_INTEREST";
  return null;
}

const INVESTOR_ID_ALIASES = ["partner_id", "lp_id", "investor_id", "id", "account_id"];
const INVESTOR_NAME_ALIASES = ["partner_name", "lp_name", "investor_name", "legal_name", "name"];
const COMMITMENT_ALIASES = [
  "commitment_usd",
  "commitment",
  "committed_capital",
  "commitment_amount",
  "committed",
];
const DISCOUNT_ALIASES = ["fee_discount_pct", "discount_pct", "discount", "side_letter_discount"];
const RATE_OVERRIDE_ALIASES = ["fee_rate_override", "rate_override", "custom_rate"];
const EXCUSED_ALIASES = ["excused_deal_ids", "excused_deals", "excused"];
const CARRYFORWARD_ALIASES = ["prior_offset_carryforward", "offset_carryforward", "carryforward"];

const BILL_AMOUNT_ALIASES = [
  "reported_amount",
  "billed_amount",
  "amount",
  "fee_amount",
  "total_due",
  "net_amount",
];
const BILL_ITEM_ALIASES = ["item_id", "line_id", "line_no", "ref", "reference"];
const BILL_CATEGORY_ALIASES = ["category", "line_type", "fee_type", "type"];
const BILL_DEAL_ALIASES = ["deal_id", "fund_deal", "deal", "investment"];
const BILL_DESC_ALIASES = ["description", "memo", "notes", "line_description"];

function isTotalLabel(raw: string): boolean {
  const n = normHeader(raw);
  return n === "total" || n === "grand_total" || n === "notice_total";
}

export function parseInvestorsCsv(text: string): CsvResult<PartnerFeeOverrideInput> {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { ok: false, error: { row: 1, message: "CSV must have a header row and at least one investor row." } };
  }
  const found = findHeaderRow(lines, [INVESTOR_ID_ALIASES, COMMITMENT_ALIASES]);
  if (!found) {
    return {
      ok: false,
      error: { row: 1, message: "Header must include partner_id (or lp_id / investor_id) and commitment_usd (or commitment)." },
    };
  }
  const { rowIndex, header } = found;
  const pidIdx = findHeaderCol(header, INVESTOR_ID_ALIASES);
  const commIdx = findHeaderCol(header, COMMITMENT_ALIASES);
  const nameIdx = findHeaderCol(header, INVESTOR_NAME_ALIASES);
  const gpIdx = findHeaderCol(header, ["is_gp", "gp"]);
  const exemptIdx = findHeaderCol(header, ["fee_exempt", "exempt"]);
  const discIdx = findHeaderCol(header, DISCOUNT_ALIASES);
  const rateIdx = findHeaderCol(header, RATE_OVERRIDE_ALIASES);
  const excusedIdx = findHeaderCol(header, EXCUSED_ALIASES);
  const cfIdx = findHeaderCol(header, CARRYFORWARD_ALIASES);

  const items: PartnerFeeOverrideInput[] = [];
  const seen = new Set<string>();
  for (let i = rowIndex + 1; i < lines.length; i += 1) {
    const rowNum = i + 1;
    const cols = splitCsvLine(lines[i]!);
    const pid = (cols[pidIdx] ?? "").trim();
    if (!pid || isTotalLabel(pid)) continue;
    if (seen.has(pid)) {
      return { ok: false, error: { row: rowNum, message: `Row ${rowNum}: duplicate partner_id "${pid}".` } };
    }
    seen.add(pid);

    const commRaw = cols[commIdx] ?? "";
    const commCents = parseExactCents(commRaw);
    if (commCents === null || commCents < 0n) {
      return {
        ok: false,
        error: { row: rowNum, message: `Row ${rowNum}: invalid commitment_usd "${commRaw}".` },
      };
    }

    let discount = "0.00";
    if (discIdx >= 0 && (cols[discIdx] ?? "").length > 0) {
      const cleaned = cleanAmountText(cols[discIdx]!);
      if (parseDecimal(cleaned) === null) {
        return {
          ok: false,
          error: { row: rowNum, message: `Row ${rowNum}: invalid fee_discount_pct "${cols[discIdx]}".` },
        };
      }
      discount = cleaned;
    }

    let rateOverride: string | null = null;
    if (rateIdx >= 0 && (cols[rateIdx] ?? "").length > 0) {
      const cleaned = cleanAmountText(cols[rateIdx]!);
      if (parseDecimal(cleaned) === null) {
        return {
          ok: false,
          error: { row: rowNum, message: `Row ${rowNum}: invalid fee_rate_override "${cols[rateIdx]}".` },
        };
      }
      rateOverride = cleaned;
    }

    let carry = "0.00";
    if (cfIdx >= 0 && (cols[cfIdx] ?? "").length > 0) {
      const c = parseExactCents(cols[cfIdx]!);
      if (c === null || c < 0n) {
        return {
          ok: false,
          error: { row: rowNum, message: `Row ${rowNum}: invalid prior_offset_carryforward "${cols[cfIdx]}".` },
        };
      }
      carry = formatCents(c);
    }

    const excusedRaw = excusedIdx >= 0 ? (cols[excusedIdx] ?? "") : "";
    const excusedIds = excusedRaw
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    items.push({
      partner_id: pid,
      partner_name: nameIdx >= 0 ? (cols[nameIdx] ?? pid) : pid,
      commitment_usd: formatCents(commCents),
      is_gp: gpIdx >= 0 ? parseBool(cols[gpIdx]) : false,
      fee_exempt: exemptIdx >= 0 ? parseBool(cols[exemptIdx]) : false,
      fee_discount_pct: discount,
      fee_rate_override: rateOverride,
      excused_deal_ids: excusedIds,
      prior_offset_carryforward: carry,
    });
  }

  if (items.length === 0) {
    return { ok: false, error: { row: rowIndex + 2, message: "No investor rows found after header." } };
  }

  return { ok: true, items };
}

/**
 * Parses a fee bill CSV (including wild-admin column aliases & banner rows).
 * If the file contains a TOTAL / GRAND TOTAL row, rows MUST add up exactly
 * to the stated total; otherwise the ENTIRE file is rejected citing the row.
 */
export function parseBillCsv(text: string): CsvResult<NoticeLineItemInput> {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { ok: false, error: { row: 1, message: "Bill CSV must have a header row and at least one line." } };
  }
  const found = findHeaderRow(lines, [INVESTOR_ID_ALIASES, BILL_AMOUNT_ALIASES]);
  if (!found) {
    return {
      ok: false,
      error: { row: 1, message: "Header must include partner_id (or lp_id / investor_id) and reported_amount (or billed_amount / amount)." },
    };
  }
  const { rowIndex, header } = found;
  const pidIdx = findHeaderCol(header, INVESTOR_ID_ALIASES);
  const amtIdx = findHeaderCol(header, BILL_AMOUNT_ALIASES);
  const itemIdx = findHeaderCol(header, BILL_ITEM_ALIASES);
  const catIdx = findHeaderCol(header, BILL_CATEGORY_ALIASES);
  const nameIdx = findHeaderCol(header, INVESTOR_NAME_ALIASES);
  const dealIdx = findHeaderCol(header, BILL_DEAL_ALIASES);
  const descIdx = findHeaderCol(header, BILL_DESC_ALIASES);

  const items: NoticeLineItemInput[] = [];
  let sumCents = 0n;
  let statedTotal: { row: number; cents: bigint } | null = null;

  for (let i = rowIndex + 1; i < lines.length; i += 1) {
    const rowNum = i + 1;
    const cols = splitCsvLine(lines[i]!);
    const rawItem = itemIdx >= 0 ? (cols[itemIdx] ?? "").trim() : "";
    const rawPid = (cols[pidIdx] ?? "").trim();
    const rawName = nameIdx >= 0 ? (cols[nameIdx] ?? "").trim() : "";
    const amtRaw = cols[amtIdx] ?? "";
    const amtCents = parseExactCents(amtRaw);

    if (isTotalLabel(rawPid) || isTotalLabel(rawItem) || isTotalLabel(rawName)) {
      if (amtCents === null) {
        return {
          ok: false,
          error: { row: rowNum, message: `Row ${rowNum}: invalid TOTAL amount "${amtRaw}".` },
        };
      }
      statedTotal = { row: rowNum, cents: amtCents };
      continue;
    }

    if (!rawPid) {
      return { ok: false, error: { row: rowNum, message: `Row ${rowNum}: missing partner_id.` } };
    }
    if (amtCents === null) {
      return {
        ok: false,
        error: { row: rowNum, message: `Row ${rowNum}: invalid reported_amount "${amtRaw}".` },
      };
    }

    const catRaw = catIdx >= 0 ? (cols[catIdx] ?? "MANAGEMENT_FEE") : "MANAGEMENT_FEE";
    const category = normalizeCategory(catRaw);
    if (!category) {
      return {
        ok: false,
        error: { row: rowNum, message: `Row ${rowNum}: unknown category "${catRaw}".` },
      };
    }

    sumCents += amtCents;
    items.push({
      item_id: rawItem || `L-${i - rowIndex}`,
      partner_id: rawPid,
      partner_name: rawName,
      category,
      reported_amount: formatCents(amtCents),
      deal_id: dealIdx >= 0 ? (cols[dealIdx] ?? "") : "",
      description: descIdx >= 0 ? (cols[descIdx] ?? "") : "",
    });
  }

  if (items.length === 0) {
    return { ok: false, error: { row: rowIndex + 2, message: "Bill CSV contains no line items." } };
  }

  if (statedTotal !== null && sumCents !== statedTotal.cents) {
    const diff = sumCents - statedTotal.cents;
    return {
      ok: false,
      error: {
        row: statedTotal.row,
        message: `File rejected at row ${statedTotal.row}: line items sum to ${formatCents(sumCents)}, but TOTAL row states ${formatCents(statedTotal.cents)} (difference ${formatCents(diff)}).`,
      },
    };
  }

  return { ok: true, items, totalCents: formatCents(sumCents) };
}
