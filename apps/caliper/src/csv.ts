/**
 * Strict exact-arithmetic CSV parsers for investors and fee bills.
 * Zero floating point: all money uses `@caliper/engine` BigInt rationals/cents.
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

function cleanAmountText(raw: string): string {
  return raw.replace(/[$€£,\s]/g, "");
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

const VALID_CATEGORIES = new Set<ItemCategory>([
  "MANAGEMENT_FEE",
  "FEE_OFFSET",
  "CAPITAL_CALL",
  "DISTRIBUTION",
  "RECALLABLE_DISTRIBUTION",
  "EQUALIZATION_PRINCIPAL",
  "EQUALIZATION_INTEREST",
]);

export function parseInvestorsCsv(text: string): CsvResult<PartnerFeeOverrideInput> {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { ok: false, error: { row: 1, message: "CSV must have a header row and at least one investor row." } };
  }
  const header = splitCsvLine(lines[0]!).map((h) => h.toLowerCase());
  const idx = (name: string) => header.indexOf(name);
  const pidIdx = idx("partner_id");
  const commIdx = idx("commitment_usd");
  if (pidIdx < 0 || commIdx < 0) {
    return {
      ok: false,
      error: { row: 1, message: "Header must include partner_id and commitment_usd." },
    };
  }
  const nameIdx = idx("partner_name");
  const gpIdx = idx("is_gp");
  const exemptIdx = idx("fee_exempt");
  const discIdx = idx("fee_discount_pct");
  const rateIdx = idx("fee_rate_override");
  const excusedIdx = idx("excused_deal_ids");
  const cfIdx = idx("prior_offset_carryforward");

  const items: PartnerFeeOverrideInput[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < lines.length; i += 1) {
    const rowNum = i + 1;
    const cols = splitCsvLine(lines[i]!);
    const pid = (cols[pidIdx] ?? "").trim();
    if (!pid) {
      return { ok: false, error: { row: rowNum, message: `Row ${rowNum}: missing partner_id.` } };
    }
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
      const dr = parseDecimal(cleanAmountText(cols[discIdx]!));
      if (dr === null) {
        return {
          ok: false,
          error: { row: rowNum, message: `Row ${rowNum}: invalid fee_discount_pct "${cols[discIdx]}".` },
        };
      }
      discount = cleanAmountText(cols[discIdx]!);
    }

    let rateOverride: string | null = null;
    if (rateIdx >= 0 && (cols[rateIdx] ?? "").length > 0) {
      const rr = parseDecimal(cleanAmountText(cols[rateIdx]!));
      if (rr === null) {
        return {
          ok: false,
          error: { row: rowNum, message: `Row ${rowNum}: invalid fee_rate_override "${cols[rateIdx]}".` },
        };
      }
      rateOverride = cleanAmountText(cols[rateIdx]!);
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

  return { ok: true, items };
}

/**
 * Parses a fee bill CSV.
 * If the file contains a TOTAL row (partner_id or item_id === "TOTAL"),
 * rows MUST add up exactly to the stated total; otherwise the ENTIRE file
 * is rejected citing the TOTAL row.
 */
export function parseBillCsv(text: string): CsvResult<NoticeLineItemInput> {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { ok: false, error: { row: 1, message: "Bill CSV must have a header row and at least one line." } };
  }
  const header = splitCsvLine(lines[0]!).map((h) => h.toLowerCase());
  const idx = (name: string) => header.indexOf(name);
  const pidIdx = idx("partner_id");
  const catIdx = idx("category");
  const amtIdx = idx("reported_amount");
  if (pidIdx < 0 || amtIdx < 0) {
    return {
      ok: false,
      error: { row: 1, message: "Header must include partner_id and reported_amount." },
    };
  }
  const itemIdx = idx("item_id");
  const nameIdx = idx("partner_name");
  const dealIdx = idx("deal_id");
  const descIdx = idx("description");

  const items: NoticeLineItemInput[] = [];
  let sumCents = 0n;
  let statedTotal: { row: number; cents: bigint } | null = null;

  for (let i = 1; i < lines.length; i += 1) {
    const rowNum = i + 1;
    const cols = splitCsvLine(lines[i]!);
    const rawItem = itemIdx >= 0 ? (cols[itemIdx] ?? "").trim() : "";
    const rawPid = (cols[pidIdx] ?? "").trim();
    const amtRaw = cols[amtIdx] ?? "";
    const amtCents = parseExactCents(amtRaw);

    if (rawPid.toUpperCase() === "TOTAL" || rawItem.toUpperCase() === "TOTAL") {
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

    const catRaw = (catIdx >= 0 ? (cols[catIdx] ?? "MANAGEMENT_FEE") : "MANAGEMENT_FEE")
      .trim()
      .toUpperCase() as ItemCategory;
    if (!VALID_CATEGORIES.has(catRaw)) {
      return {
        ok: false,
        error: { row: rowNum, message: `Row ${rowNum}: unknown category "${catRaw}".` },
      };
    }

    sumCents += amtCents;
    items.push({
      item_id: rawItem || `L-${i}`,
      partner_id: rawPid,
      partner_name: nameIdx >= 0 ? (cols[nameIdx] ?? "") : "",
      category: catRaw,
      reported_amount: formatCents(amtCents),
      deal_id: dealIdx >= 0 ? (cols[dealIdx] ?? "") : "",
      description: descIdx >= 0 ? (cols[descIdx] ?? "") : "",
    });
  }

  if (items.length === 0) {
    return { ok: false, error: { row: 2, message: "Bill CSV contains no line items." } };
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
