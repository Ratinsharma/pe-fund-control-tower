/**
 * Step 3: Downloadable blank CSV templates for investors, investments, and bills.
 * Header names match the exact canonical columns expected by `csv.ts` parsers.
 */

export type TemplateKind = "investors" | "investments" | "bills";

export interface CsvTemplate {
  kind: TemplateKind;
  filename: string;
  label: string;
  description: string;
  headers: readonly string[];
  csv: string;
}

export const INVESTORS_TEMPLATE_FILENAME = "caliper-investors-template.csv";
export const INVESTORS_TEMPLATE_HEADERS = [
  "partner_id",
  "partner_name",
  "commitment_usd",
  "is_gp",
  "fee_exempt",
  "fee_discount_pct",
  "fee_rate_override",
  "excused_deal_ids",
  "prior_offset_carryforward",
] as const;
export const INVESTORS_TEMPLATE_CSV = INVESTORS_TEMPLATE_HEADERS.join(",") + "\n";

export const INVESTMENTS_TEMPLATE_FILENAME = "caliper-investments-template.csv";
export const INVESTMENTS_TEMPLATE_HEADERS = [
  "company",
  "security",
  "purchase_date",
  "cost",
  "sold_cost",
  "sold_date",
  "written_down",
  "written_down_date",
  "document",
  "page",
] as const;
export const INVESTMENTS_TEMPLATE_CSV = INVESTMENTS_TEMPLATE_HEADERS.join(",") + "\n";

export const BILLS_TEMPLATE_FILENAME = "caliper-bills-template.csv";
export const BILLS_TEMPLATE_HEADERS = [
  "item_id",
  "partner_id",
  "partner_name",
  "category",
  "reported_amount",
  "deal_id",
  "description",
] as const;
export const BILLS_TEMPLATE_CSV = BILLS_TEMPLATE_HEADERS.join(",") + "\n";

export const CSV_TEMPLATES: Record<TemplateKind, CsvTemplate> = {
  investors: {
    kind: "investors",
    filename: INVESTORS_TEMPLATE_FILENAME,
    label: "Investors template",
    description: "Partner IDs, commitments, exemptions, discounts, and carryforwards.",
    headers: INVESTORS_TEMPLATE_HEADERS,
    csv: INVESTORS_TEMPLATE_CSV,
  },
  investments: {
    kind: "investments",
    filename: INVESTMENTS_TEMPLATE_FILENAME,
    label: "Investments template",
    description: "Portfolio company cost, sales, write-downs, and source page references.",
    headers: INVESTMENTS_TEMPLATE_HEADERS,
    csv: INVESTMENTS_TEMPLATE_CSV,
  },
  bills: {
    kind: "bills",
    filename: BILLS_TEMPLATE_FILENAME,
    label: "Bills template",
    description: "Notice line items with investor IDs, categories, and billed amounts.",
    headers: BILLS_TEMPLATE_HEADERS,
    csv: BILLS_TEMPLATE_CSV,
  },
};

export function getCsvTemplate(kind: TemplateKind): CsvTemplate {
  return CSV_TEMPLATES[kind];
}

export function downloadCsvTemplate(kind: TemplateKind): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const template = CSV_TEMPLATES[kind];
  const blob = new Blob([template.csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = template.filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
