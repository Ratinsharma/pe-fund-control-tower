/**
 * Step 3 & Step 5: Structured column matching and reusable administrator
 * column mapping helpers. Stored inside local settings so a second quarter
 * from the same administrator loads without matching columns again.
 */

import { detectDelimiter, splitCsvLine } from "./csv.ts";
import type { SavedColumnMap } from "./settings.ts";

export interface TargetFieldSpec {
  key: string;
  label: string;
  required?: boolean;
  aliases?: readonly string[];
}

export type MappingConfidence = "exact" | "alias" | "heuristic" | "none";

export interface ColumnSuggestion {
  sourceHeader: string;
  sourceIndex: number;
  targetKey: string | null;
  confidence: MappingConfidence;
}

export interface SuggestedMappingResult {
  suggestions: ColumnSuggestion[];
  mapping: Record<string, string>;
  sampleRows: string[][];
  missingRequired: string[];
}

export const INVESTOR_TARGET_FIELDS: readonly TargetFieldSpec[] = [
  { key: "partner_id", label: "Investor ID", required: true, aliases: ["lp_id", "investor_id", "id", "account_id", "lp", "partner", "code"] },
  { key: "partner_name", label: "Investor name", aliases: ["lp_name", "investor_name", "legal_name", "name", "investor"] },
  { key: "commitment_usd", label: "Commitment", required: true, aliases: ["commitment", "committed_capital", "commitment_amount", "committed", "capital_committed"] },
  { key: "is_gp", label: "General partner?", aliases: ["gp"] },
  { key: "fee_exempt", label: "Fee exempt?", aliases: ["exempt"] },
  { key: "fee_discount_pct", label: "Fee discount", aliases: ["discount_pct", "discount", "side_letter_discount"] },
  { key: "fee_rate_override", label: "Rate override", aliases: ["rate_override", "custom_rate"] },
  { key: "excused_deal_ids", label: "Excused deals", aliases: ["excused_deals", "excused"] },
  { key: "prior_offset_carryforward", label: "Prior offset carryforward", aliases: ["offset_carryforward", "carryforward"] },
];

export const INVESTMENT_TARGET_FIELDS: readonly TargetFieldSpec[] = [
  { key: "company", label: "Company", required: true, aliases: ["portfolio_company", "company_name", "investment", "asset"] },
  { key: "security", label: "Security", aliases: ["security_name", "instrument", "security_id"] },
  { key: "purchase_date", label: "Purchase date", required: true, aliases: ["acquisition_date", "date_acquired", "investment_date", "bought"] },
  { key: "cost", label: "Cost", required: true, aliases: ["invested_cost", "cost_basis", "acquisition_cost", "amount"] },
  { key: "sold_cost", label: "Sold cost", aliases: ["cost_sold", "cost_of_part_sold", "realized_cost", "realised_cost"] },
  { key: "sold_date", label: "Sold date", aliases: ["sale_date", "realization_date", "realisation_date"] },
  { key: "written_down", label: "Written down", aliases: ["write_down", "write_down_amount", "writedown"] },
  { key: "written_down_date", label: "Written down date", aliases: ["write_down_date", "writedown_date"] },
  { key: "document", label: "Source document", required: true, aliases: ["source_document", "source", "doc"] },
  { key: "page", label: "Source page", required: true, aliases: ["source_page", "pg"] },
];

export const BILL_TARGET_FIELDS: readonly TargetFieldSpec[] = [
  { key: "item_id", label: "Line ID", aliases: ["line_id", "line_no", "ref", "reference"] },
  { key: "partner_id", label: "Investor ID", required: true, aliases: ["lp_id", "investor_id", "id", "account_id", "lp", "partner"] },
  { key: "partner_name", label: "Investor name", aliases: ["lp_name", "investor_name", "legal_name", "name", "investor"] },
  { key: "category", label: "Category", aliases: ["line_type", "fee_type", "type"] },
  { key: "reported_amount", label: "Billed amount", required: true, aliases: ["billed_amount", "amount", "fee_amount", "total_due", "net_amount", "due"] },
  { key: "deal_id", label: "Deal ID", aliases: ["fund_deal", "deal", "investment"] },
  { key: "description", label: "Description", aliases: ["memo", "notes", "line_description"] },
];

function normKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function tokensOf(norm: string): string[] {
  return norm.split("_").filter(Boolean);
}

/**
 * Inspects the column headers and up to the first 5 sample rows to suggest a
 * structured dropdown mapping from spreadsheet headings to expected Caliper fields.
 */
export function suggestColumnMapping(
  headers: readonly string[],
  sampleRows: readonly (readonly string[])[],
  targetFields: readonly TargetFieldSpec[],
): SuggestedMappingResult {
  const preview = sampleRows.slice(0, 5).map((r) => r.map((c) => c.trim()));
  const suggestions: ColumnSuggestion[] = headers.map((sourceHeader, sourceIndex) => ({
    sourceHeader,
    sourceIndex,
    targetKey: null,
    confidence: "none",
  }));
  const usedTargets = new Set<string>();

  // Pass 1: exact normalized match on key or label.
  for (const s of suggestions) {
    const h = normKey(s.sourceHeader);
    if (!h) continue;
    const match = targetFields.find(
      (f) => !usedTargets.has(f.key) && (normKey(f.key) === h || normKey(f.label) === h),
    );
    if (match) {
      s.targetKey = match.key;
      s.confidence = "exact";
      usedTargets.add(match.key);
    }
  }

  // Pass 2: exact normalized match on aliases.
  for (const s of suggestions) {
    if (s.targetKey) continue;
    const h = normKey(s.sourceHeader);
    if (!h) continue;
    const match = targetFields.find(
      (f) => !usedTargets.has(f.key) && (f.aliases ?? []).some((a) => normKey(a) === h),
    );
    if (match) {
      s.targetKey = match.key;
      s.confidence = "alias";
      usedTargets.add(match.key);
    }
  }

  // Pass 3: token overlap / substring match on key, label, or aliases.
  for (const s of suggestions) {
    if (s.targetKey) continue;
    const h = normKey(s.sourceHeader);
    if (!h) continue;
    const hTokens = new Set(tokensOf(h));
    let bestField: TargetFieldSpec | null = null;
    let bestScore = 0;
    for (const f of targetFields) {
      if (usedTargets.has(f.key)) continue;
      const candidates = [f.key, f.label, ...(f.aliases ?? [])].map(normKey).filter(Boolean);
      for (const cand of candidates) {
        const cTokens = tokensOf(cand);
        const overlap = cTokens.filter((t) => hTokens.has(t)).length;
        const score =
          cand.length >= 3 && (h.includes(cand) || cand.includes(h))
            ? overlap + 1
            : overlap;
        if (score > bestScore && score >= 1) {
          bestScore = score;
          bestField = f;
        }
      }
    }
    if (bestField) {
      s.targetKey = bestField.key;
      s.confidence = "heuristic";
      usedTargets.add(bestField.key);
    }
  }

  const mapping: Record<string, string> = {};
  for (const s of suggestions) {
    if (s.targetKey) mapping[s.sourceHeader] = s.targetKey;
  }
  const missingRequired = targetFields
    .filter((f) => f.required && !usedTargets.has(f.key))
    .map((f) => f.key);

  return { suggestions, mapping, sampleRows: preview, missingRequired };
}

/**
 * Rewrites table headers according to a chosen column mapping.
 * When `headers` is omitted, `rows[0]` is treated as the header row.
 */
export function applyColumnMapping(
  rows: readonly (readonly string[])[],
  mapping: Record<string, string>,
  headers?: readonly string[],
): string[][] {
  if (headers) {
    const mappedHeaders = headers.map((h) => mapping[h] ?? mapping[h.trim()] ?? h.trim());
    return [mappedHeaders, ...rows.map((r) => [...r])];
  }
  if (rows.length === 0) return [];
  const mappedHeaders = rows[0]!.map((h) => mapping[h] ?? mapping[h.trim()] ?? h.trim());
  return [mappedHeaders, ...rows.slice(1).map((r) => [...r])];
}

export function upsertColumnMap(
  maps: readonly SavedColumnMap[],
  administrator: string,
  columns: Record<string, string>,
): SavedColumnMap[] {
  const key = administrator.trim().toLowerCase();
  const next: SavedColumnMap = {
    administrator: administrator.trim(),
    columns: { ...columns },
    updatedAt: new Date().toISOString(),
  };
  const rest = maps.filter((m) => m.administrator.trim().toLowerCase() !== key);
  return [...rest, next].sort((a, b) => a.administrator.localeCompare(b.administrator));
}

export function findColumnMap(
  maps: readonly SavedColumnMap[],
  administrator: string,
): SavedColumnMap | null {
  const key = administrator.trim().toLowerCase();
  return maps.find((m) => m.administrator.trim().toLowerCase() === key) ?? null;
}

export function applyColumnMapToCsv(
  csvText: string,
  map: SavedColumnMap,
): string {
  const delimiter = detectDelimiter(csvText);
  const lines = csvText.split(/\r?\n/);
  if (lines.length === 0) return csvText;
  const header = splitCsvLine(lines[0]!, delimiter).map((h) => {
    const clean = h.trim();
    return map.columns[clean] ?? clean;
  });
  return [header.join(delimiter), ...lines.slice(1)].join("\n");
}
