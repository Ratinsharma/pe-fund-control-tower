/**
 * Single row model and query contract shared by table, charts, reports, and export.
 * Exact bigint cents for sorting and totals — never IEEE-754 floats.
 */

import { formatCents, parseDecimal, ratToCents, type NoticeVerificationItem } from "@caliper/engine";
import { GP_ONLY_CAVEAT } from "./caveat.ts";
import type { NotCheckedNoticeLine } from "./ledger.ts";

export type FeeSortField = "partnerId" | "reported" | "expected" | "variance" | "status";
export type SortDir = "asc" | "desc";

export interface FeeViewState {
  search: string;
  statuses: string[];
  minAbsVarianceCents: bigint | null;
  sortField: FeeSortField;
  sortDir: SortDir;
  groupBy: "none" | "status" | "category";
}

export const DEFAULT_VIEW_STATE: FeeViewState = {
  search: "",
  statuses: [],
  minAbsVarianceCents: null,
  sortField: "partnerId",
  sortDir: "asc",
  groupBy: "none",
};

export interface FeeTotals {
  count: number;
  hiddenCount: number;
  reportedCents: bigint;
  expectedCents: bigint;
  varianceCents: bigint;
  hiddenReportedCents: bigint;
}

export interface FeeGroup {
  key: string;
  label: string;
  rows: NoticeVerificationItem[];
  reportedCents: bigint;
}

export interface SelectedFees {
  rows: NoticeVerificationItem[];
  groups: FeeGroup[];
  totals: FeeTotals;
}

function centsOf(raw: string | null | undefined): bigint {
  if (!raw) return 0n;
  const r = parseDecimal(raw);
  return r ? ratToCents(r) : 0n;
}

function absBigInt(x: bigint): bigint {
  return x < 0n ? -x : x;
}

export function selectFees(
  fees: readonly NoticeVerificationItem[],
  view: FeeViewState,
): SelectedFees {
  const q = view.search.trim().toLowerCase();
  const statusSet = new Set(view.statuses);

  const matched: NoticeVerificationItem[] = [];
  let hiddenCount = 0;
  let hiddenReportedCents = 0n;

  for (const row of fees) {
    let ok = true;
    if (statusSet.size > 0 && !statusSet.has(row.coverageStatus)) ok = false;
    if (ok && view.minAbsVarianceCents !== null) {
      const av = row.variance !== null ? absBigInt(centsOf(row.variance)) : absBigInt(centsOf(row.reportedAmount));
      if (av < view.minAbsVarianceCents) ok = false;
    }
    if (ok && q.length > 0) {
      const hay = `${row.partnerId} ${row.category} ${row.plainCause ?? ""} ${row.explanation}`.toLowerCase();
      if (!hay.includes(q)) ok = false;
    }
    if (ok) {
      matched.push(row);
    } else {
      hiddenCount += 1;
      hiddenReportedCents += centsOf(row.reportedAmount) * BigInt(row.countsInTotal);
    }
  }

  const mul = view.sortDir === "asc" ? 1 : -1;
  matched.sort((a, b) => {
    let cmp = 0;
    if (view.sortField === "partnerId") cmp = a.partnerId.localeCompare(b.partnerId);
    else if (view.sortField === "status") cmp = a.coverageStatus.localeCompare(b.coverageStatus);
    else if (view.sortField === "reported") cmp = centsOf(a.reportedAmount) < centsOf(b.reportedAmount) ? -1 : centsOf(a.reportedAmount) > centsOf(b.reportedAmount) ? 1 : 0;
    else if (view.sortField === "expected") cmp = centsOf(a.expectedAmount) < centsOf(b.expectedAmount) ? -1 : centsOf(a.expectedAmount) > centsOf(b.expectedAmount) ? 1 : 0;
    else if (view.sortField === "variance") cmp = centsOf(a.variance) < centsOf(b.variance) ? -1 : centsOf(a.variance) > centsOf(b.variance) ? 1 : 0;
    if (cmp === 0) cmp = a.itemId.localeCompare(b.itemId);
    return cmp * mul;
  });

  let reportedCents = 0n;
  let expectedCents = 0n;
  let varianceCents = 0n;
  for (const r of matched) {
    const sign = BigInt(r.countsInTotal);
    reportedCents += centsOf(r.reportedAmount) * sign;
    if (r.expectedAmount !== null) expectedCents += centsOf(r.expectedAmount) * sign;
    if (r.variance !== null) varianceCents += centsOf(r.variance) * sign;
  }

  const groupMap = new Map<string, NoticeVerificationItem[]>();
  for (const r of matched) {
    const gk =
      view.groupBy === "status"
        ? r.coverageStatus
        : view.groupBy === "category"
          ? r.category
          : "ALL";
    groupMap.set(gk, [...(groupMap.get(gk) ?? []), r]);
  }
  const groups: FeeGroup[] = [...groupMap.entries()].map(([key, rows]) => ({
    key,
    label: key === "ALL" ? "All lines" : key.replace(/_/g, " "),
    rows,
    reportedCents: rows.reduce((acc, r) => acc + centsOf(r.reportedAmount) * BigInt(r.countsInTotal), 0n),
  }));

  return {
    rows: matched,
    groups,
    totals: {
      count: matched.length,
      hiddenCount,
      reportedCents,
      expectedCents,
      varianceCents,
      hiddenReportedCents,
    },
  };
}

/**
 * Prevents spreadsheet formula injection (CWE-1236) by prefixing dangerous
 * cells with a quote. Excel/Sheets strip leading whitespace (including tab,
 * CR and NBSP) before evaluating, so the trigger check runs on the stripped
 * value and also covers `|`. A plain signed number is not a formula and is
 * left numeric, so exported amounts stay numbers.
 */
export function safeCsvCell(value: string): string {
  const stripped = value.replace(/^[\s\u00a0\ufeff]+/, "");
  const plainNumber = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(stripped);
  const needsPrefix = !plainNumber && (/^[=+\-@|]/.test(stripped) || /^[\t\r]/.test(value));
  const safe = needsPrefix ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportFeesCsv(
  rows: readonly NoticeVerificationItem[],
  notChecked: readonly NotCheckedNoticeLine[] = [],
): string {
  const header = ["Investor", "Category", "Billed", "Expected", "Difference", "Status", "Cause", "Caveat"];
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push(
      [
        safeCsvCell(r.partnerId),
        safeCsvCell(r.category),
        safeCsvCell(r.reportedAmount),
        safeCsvCell(r.expectedAmount ?? ""),
        safeCsvCell(r.variance ?? ""),
        safeCsvCell(r.coverageStatus),
        safeCsvCell(r.plainCause ?? r.explanation),
        safeCsvCell(GP_ONLY_CAVEAT),
      ].join(","),
    );
  }
  // Part of the notice that was not modelled (expenses etc.) is exported
  // too, marked present-not-checked — never silently dropped.
  for (const l of notChecked) {
    lines.push(
      [
        "",
        safeCsvCell(l.type),
        safeCsvCell(l.amount),
        "",
        "",
        "PRESENT_NOT_CHECKED",
        safeCsvCell(`${l.description} (notice row ${l.row}) — present on the notice, not checked, not in the checked total`),
        safeCsvCell(GP_ONLY_CAVEAT),
      ].join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}
