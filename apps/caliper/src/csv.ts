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
  type PortfolioFeeType,
} from "@caliper/engine";
import { decimalWithinPercentBounds, parsePercentInput, percentToDecimal } from "./percent.ts";
import { csvTextSizeError } from "./sheet.ts";
import {
  companyFeeError,
  FEE_TYPE_LABELS,
  investmentError,
  type CompanyFeeRow,
  type InvestmentRow,
} from "./facts.ts";

export interface CsvParseError {
  row: number;
  message: string;
}

export type CsvResult<T> =
  | { ok: true; items: T[]; totalCents?: string }
  | { ok: false; error: CsvParseError };

export type CsvDelimiter = "," | "\t" | ";";

function countOutsideQuotes(line: string, delimiter: CsvDelimiter): number {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') i += 1;
      else inQuotes = !inQuotes;
    } else if (ch === delimiter && !inQuotes) {
      count += 1;
    }
  }
  return count;
}

/**
 * Detects whether pasted or uploaded table text is tab-separated (Excel copy/paste),
 * semicolon-separated, or comma-separated. Inspects up to the first 40 non-empty lines
 * and ignores delimiters inside double quotes.
 */
export function detectDelimiter(text: string): CsvDelimiter {
  const lines = text.split(/\r?\n/);
  let tabs = 0;
  let commas = 0;
  let semis = 0;
  let inspected = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    tabs += countOutsideQuotes(line, "\t");
    commas += countOutsideQuotes(line, ",");
    semis += countOutsideQuotes(line, ";");
    inspected += 1;
    if (inspected >= 40) break;
  }
  if (tabs > 0 && tabs >= commas && tabs >= semis) return "\t";
  if (semis > 0 && semis > commas) return ";";
  return ",";
}

export function splitCsvLine(line: string, delimiter: CsvDelimiter = ","): string[] {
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
    } else if (ch === delimiter && !inQuotes) {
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
  delimiter: CsvDelimiter = ",",
): { rowIndex: number; header: string[] } | null {
  const limit = Math.min(lines.length, 40);
  for (let i = 0; i < limit; i += 1) {
    const header = splitCsvLine(lines[i]!, delimiter).map(normHeader);
    if (requiredGroups.every((group) => findHeaderCol(header, group) >= 0)) {
      return { rowIndex: i, header };
    }
  }
  return null;
}

/** Removes the sign, currency symbol and spaces. Separators are left alone. */
function stripAmount(raw: string): { negative: boolean; digits: string } {
  let text = raw.trim();
  const paren = /^\(.*\)$/.test(text);
  if (paren) text = text.slice(1, -1);
  text = text.replace(/[$€£\s\u00a0\u202f]/g, "").replace(/\u2212/g, "-");
  const minus = text.startsWith("-");
  return { negative: paren || minus, digits: minus ? text.slice(1) : text };
}

/**
 * Reads 1,234.56 and 1.234,56. A number that could be either, such as 250.000,
 * is refused: guessing would be wrong by a factor of a thousand.
 */
function plainAmount(raw: string): string | null {
  const { negative, digits } = stripAmount(raw);
  let plain: string;
  if (/^[1-9]\d{0,2}\.\d{3}$/.test(digits)) return null;
  if (/^\d+(\.\d+)?$/.test(digits)) plain = digits;
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(digits)) plain = digits.replace(/,/g, "");
  else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(digits)) plain = digits.replace(/\./g, "").replace(",", ".");
  else if (/^\d+,\d{1,2}$/.test(digits)) plain = digits.replace(",", ".");
  else return null;
  return negative ? `-${plain}` : plain;
}

/** Rates and discounts are small decimals, so 0.025 is not ambiguous here. */
function plainRate(raw: string): string | null {
  const { negative, digits } = stripAmount(raw);
  const plain = digits.replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(plain)) return null;
  return negative ? `-${plain}` : plain;
}

/**
 * Discount/rate cell -> stored decimal, fail-closed on the percent trap:
 * "10%" means 10% (0.1); a bare "10" is refused, never read as 1000%.
 * Bare decimals keep their historic meaning (0.10 = 10%) within bounds.
 */
function boundedRate(raw: string, maxPct: number): { value: string } | { error: string } {
  const text = raw.trim();
  if (text.endsWith("%")) {
    const parsed = parsePercentInput(text, { min: 0, max: maxPct, label: "Value" });
    return parsed.ok ? { value: parsed.decimal } : { error: `is outside 0%–${maxPct}%` };
  }
  const plain = plainRate(text);
  if (plain === null || !decimalWithinPercentBounds(plain, 0, maxPct)) {
    const asPct = percentToDecimal(text);
    return {
      error: `is outside the allowed range. A bare ${text} is never read as a percent — write ${text}% for ${text} percent${asPct ? `, or the decimal ${asPct}` : ""}`,
    };
  }
  return { value: plain };
}

export function parseExactCents(raw: string): bigint | null {
  const plain = plainAmount(raw);
  const r = plain === null ? null : parseDecimal(plain);
  return r === null ? null : ratToCents(r);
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
  const tooLarge = csvTextSizeError(text);
  if (tooLarge) return { ok: false, error: { row: 1, message: tooLarge } };
  const delimiter = detectDelimiter(text);
  const lines = text.split(/\r?\n/);
  if (lines.filter((l) => l.trim()).length < 2) {
    return { ok: false, error: { row: 1, message: "CSV must have a header row and at least one investor row." } };
  }
  const found = findHeaderRow(lines, [INVESTOR_ID_ALIASES, COMMITMENT_ALIASES], delimiter);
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
    const cols = splitCsvLine(lines[i]!, delimiter);
    const pid = (cols[pidIdx] ?? "").trim();
    if (isTotalLabel(pid)) continue;
    if (!pid) {
      if (!(cols[commIdx] ?? "").trim()) continue;
      return { ok: false, error: { row: rowNum, message: `Row ${rowNum}: a commitment without an investor ID.` } };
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
    if (discIdx >= 0 && (cols[discIdx] ?? "").trim().length > 0) {
      const cleaned = boundedRate(cols[discIdx]!, 100);
      if ("error" in cleaned) {
        return {
          ok: false,
          error: { row: rowNum, message: `Row ${rowNum}: fee_discount_pct "${cols[discIdx]}" ${cleaned.error}.` },
        };
      }
      discount = cleaned.value;
    }

    let rateOverride: string | null = null;
    if (rateIdx >= 0 && (cols[rateIdx] ?? "").trim().length > 0) {
      const cleaned = boundedRate(cols[rateIdx]!, 10);
      if ("error" in cleaned) {
        return {
          ok: false,
          error: { row: rowNum, message: `Row ${rowNum}: fee_rate_override "${cols[rateIdx]}" ${cleaned.error}.` },
        };
      }
      rateOverride = cleaned.value;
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
  const tooLarge = csvTextSizeError(text);
  if (tooLarge) return { ok: false, error: { row: 1, message: tooLarge } };
  const delimiter = detectDelimiter(text);
  const lines = text.split(/\r?\n/);
  if (lines.filter((l) => l.trim()).length < 2) {
    return { ok: false, error: { row: 1, message: "Bill CSV must have a header row and at least one line." } };
  }
  const found = findHeaderRow(lines, [INVESTOR_ID_ALIASES, BILL_AMOUNT_ALIASES], delimiter);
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
  const usedIds = new Set<string>();
  let sumCents = 0n;
  let statedTotal: { row: number; cents: bigint } | null = null;

  for (let i = rowIndex + 1; i < lines.length; i += 1) {
    const rowNum = i + 1;
    const cols = splitCsvLine(lines[i]!, delimiter);
    if (cols.every((c) => c === "")) continue;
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

    // Decisions are stored by line ID, so two lines may never share one.
    let itemId = rawItem || `L-${i - rowIndex}`;
    if (usedIds.has(itemId)) itemId = `${itemId} (row ${rowNum})`;
    usedIds.add(itemId);

    sumCents += amtCents;
    items.push({
      item_id: itemId,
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

const DOCUMENT_ALIASES = ["document", "source_document", "source"];
const PAGE_ALIASES = ["page", "source_page"];
const COMPANY_ALIASES = ["company", "portfolio_company", "company_name", "investment"];
const SECURITY_ALIASES = ["security", "security_name", "instrument", "security_id"];
const PURCHASE_DATE_ALIASES = ["purchase_date", "acquisition_date", "date_acquired", "investment_date"];
const COST_ALIASES = ["cost", "invested_cost", "cost_basis", "acquisition_cost"];
const SOLD_COST_ALIASES = ["sold_cost", "cost_sold", "cost_of_part_sold", "realized_cost", "realised_cost"];
const SOLD_DATE_ALIASES = ["sold_date", "sale_date", "realization_date", "realisation_date"];
const WRITTEN_DOWN_ALIASES = ["written_down", "write_down", "write_down_amount", "writedown"];
const WRITTEN_DOWN_DATE_ALIASES = ["written_down_date", "write_down_date", "writedown_date"];
const CREDIT_DATE_ALIASES = ["date", "credit_date", "effective_date"];
const INCOME_TYPE_ALIASES = ["type", "fee_type", "income_type"];
const INCOME_AMOUNT_ALIASES = ["amount", "gross_amount", "fee_amount"];

/** Reads rows under a header, so both importers below fail in the same way. */
function readTable(
  text: string,
  required: readonly (readonly string[])[],
  headerHelp: string,
): { rows: { rowNum: number; get: (aliases: readonly string[]) => string }[] } | { error: CsvParseError } {
  const tooLarge = csvTextSizeError(text);
  if (tooLarge) return { error: { row: 1, message: tooLarge } };
  const delimiter = detectDelimiter(text);
  const lines = text.split(/\r?\n/);
  const found = findHeaderRow(lines, required, delimiter);
  if (!found) return { error: { row: 1, message: headerHelp } };
  const rows = [];
  for (let i = found.rowIndex + 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i]!, delimiter);
    if (cols.every((c) => c === "")) continue;
    rows.push({
      rowNum: i + 1,
      get: (aliases: readonly string[]) => {
        const idx = findHeaderCol(found.header, aliases);
        return idx >= 0 ? (cols[idx] ?? "").trim() : "";
      },
    });
  }
  if (rows.length === 0) {
    return { error: { row: found.rowIndex + 2, message: "No rows found after the header." } };
  }
  return { rows };
}

/** Amount in cents as text, "" when blank, or the original text so the row check can refuse it. */
function amountCell(raw: string): string {
  if (raw === "") return "";
  const cents = parseExactCents(raw);
  return cents === null ? raw : formatCents(cents);
}

export function parseInvestmentsCsv(text: string): CsvResult<InvestmentRow> {
  const table = readTable(
    text,
    [COMPANY_ALIASES, PURCHASE_DATE_ALIASES, COST_ALIASES, DOCUMENT_ALIASES, PAGE_ALIASES],
    "Header must include company, purchase_date, cost, document and page.",
  );
  if ("error" in table) return { ok: false, error: table.error };
  const items: InvestmentRow[] = [];
  const seen = new Map<string, number>();
  for (const { rowNum, get } of table.rows) {
    if (isTotalLabel(get(COMPANY_ALIASES))) continue;
    const row: InvestmentRow = {
      company: get(COMPANY_ALIASES),
      security: get(SECURITY_ALIASES),
      purchaseDate: get(PURCHASE_DATE_ALIASES),
      cost: amountCell(get(COST_ALIASES)),
      soldCost: amountCell(get(SOLD_COST_ALIASES)),
      soldDate: get(SOLD_DATE_ALIASES),
      writtenDown: amountCell(get(WRITTEN_DOWN_ALIASES)),
      writtenDownDate: get(WRITTEN_DOWN_DATE_ALIASES),
      document: get(DOCUMENT_ALIASES),
      page: get(PAGE_ALIASES),
    };
    const error = investmentError(row);
    if (error) return { ok: false, error: { row: rowNum, message: `Row ${rowNum}: ${error}` } };
    const key = JSON.stringify(row);
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      return {
        ok: false,
        error: { row: rowNum, message: `Row ${rowNum}: exactly the same as row ${earlier}. Remove one or tell them apart.` },
      };
    }
    seen.set(key, rowNum);
    items.push(row);
  }
  if (items.length === 0) return { ok: false, error: { row: 1, message: "No investments found." } };
  return { ok: true, items };
}

function normalizeIncomeType(raw: string): PortfolioFeeType | null {
  const v = normHeader(raw).toUpperCase().replace(/_FEE$/, "");
  const names: Record<string, PortfolioFeeType> = {
    TRANSACTION: "TRANSACTION",
    MONITORING: "MONITORING",
    DIRECTORS: "DIRECTORS_FEE",
    DIRECTOR: "DIRECTORS_FEE",
    DIRECTOR_S: "DIRECTORS_FEE",
    BREAKUP: "BREAKUP_FEE",
    BREAK_UP: "BREAKUP_FEE",
    DEFERRED_INTEREST: "DEFERRED_INTEREST",
    PLACEMENT_AGENT: "PLACEMENT_AGENT_FEE",
    ORG_EXPENSE_EXCESS: "ORG_EXPENSE_EXCESS",
    OTHER: "OTHER",
  };
  if (Object.hasOwn(names, v)) return names[v]!;
  const byLabel = Object.entries(FEE_TYPE_LABELS).find(([, label]) => normHeader(label) === normHeader(raw));
  return byLabel ? (byLabel[0] as PortfolioFeeType) : null;
}

export function parseCompanyFeesCsv(text: string): CsvResult<CompanyFeeRow> {
  const table = readTable(
    text,
    [CREDIT_DATE_ALIASES, COMPANY_ALIASES, INCOME_TYPE_ALIASES, INCOME_AMOUNT_ALIASES, DOCUMENT_ALIASES, PAGE_ALIASES],
    "Header must include date, company, type, amount, document and page.",
  );
  if ("error" in table) return { ok: false, error: table.error };
  const items: CompanyFeeRow[] = [];
  const seen = new Map<string, number>();
  for (const { rowNum, get } of table.rows) {
    if (isTotalLabel(get(COMPANY_ALIASES))) continue;
    const rawType = get(INCOME_TYPE_ALIASES);
    const feeType = normalizeIncomeType(rawType);
    if (!feeType) {
      return {
        ok: false,
        error: {
          row: rowNum,
          message: `Row ${rowNum}: unknown type "${rawType}". Use transaction, monitoring, directors, breakup, deferred_interest, placement_agent, org_expense_excess or other.`,
        },
      };
    }
    const row: CompanyFeeRow = {
      creditDate: get(CREDIT_DATE_ALIASES),
      company: get(COMPANY_ALIASES),
      feeType,
      amount: amountCell(get(INCOME_AMOUNT_ALIASES)),
      document: get(DOCUMENT_ALIASES),
      page: get(PAGE_ALIASES),
    };
    const error = companyFeeError(row);
    if (error) return { ok: false, error: { row: rowNum, message: `Row ${rowNum}: ${error}` } };
    const key = JSON.stringify(row);
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      return {
        ok: false,
        error: { row: rowNum, message: `Row ${rowNum}: exactly the same as row ${earlier}. Remove one or tell them apart.` },
      };
    }
    seen.set(key, rowNum);
    items.push(row);
  }
  if (items.length === 0) return { ok: false, error: { row: 1, message: "No amounts found." } };
  return { ok: true, items };
}

/** For amounts typed on screen. Blank stays blank. Unreadable text comes back unchanged. */
export function readTypedAmount(raw: string): string {
  return amountCell(raw.trim());
}
