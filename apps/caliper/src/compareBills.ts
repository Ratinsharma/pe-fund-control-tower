/**
 * Part 4: Compare a corrected bill against an earlier bill from the same period.
 * Matches by (partnerId, category, deal_id), never by line number.
 * Duplicate keys are marked "Not certain" — never guessed.
 */

import { formatCents, parseDecimal, ratToCents, type NoticeVerificationReport } from "@caliper/engine";
import type { BillVersion } from "./ledger.ts";

export interface BillComparisonRow {
  key: string;
  label: string;
  status: "MATCHED" | "ADDED" | "REMOVED" | "UNCERTAIN";
  oldAmount: string | null;
  newAmount: string | null;
  change: string | null;
  remainingDifference: string | null;
}

function toCents(raw: string): bigint | null {
  const r = parseDecimal(raw);
  return r ? ratToCents(r) : null;
}

function lineKey(partnerId: string, category: string, dealId?: string): string {
  return `${partnerId.trim()}\u0000${category.trim().toUpperCase()}\u0000${(dealId ?? "").trim()}`;
}

function lineLabel(partnerId: string, category: string, dealId?: string): string {
  const cat = category.replace(/_/g, " ").toLowerCase();
  return dealId?.trim() ? `${partnerId}, ${cat} (${dealId.trim()})` : `${partnerId}, ${cat}`;
}

/** Earlier bills belonging to the same terms version as the active bill. */
export function eligiblePriorBills(
  bills: readonly BillVersion[],
  activeTermsVersion: number,
  activeBillVersion: number,
): BillVersion[] {
  return bills
    .filter(
      (b) =>
        b.version < activeBillVersion &&
        b.termsVersion !== undefined &&
        b.termsVersion === activeTermsVersion,
    )
    .sort((a, b) => b.version - a.version);
}

export function compareBills(
  oldBill: BillVersion,
  newBill: BillVersion,
  report: NoticeVerificationReport | null,
): BillComparisonRow[] {
  const oldGroups = new Map<string, BillVersion["items"]>();
  const newGroups = new Map<string, BillVersion["items"]>();
  const labels = new Map<string, string>();

  for (const item of oldBill.items) {
    const k = lineKey(item.partner_id, item.category, item.deal_id);
    labels.set(k, lineLabel(item.partner_id, item.category, item.deal_id));
    oldGroups.set(k, [...(oldGroups.get(k) ?? []), item]);
  }
  for (const item of newBill.items) {
    const k = lineKey(item.partner_id, item.category, item.deal_id);
    labels.set(k, lineLabel(item.partner_id, item.category, item.deal_id));
    newGroups.set(k, [...(newGroups.get(k) ?? []), item]);
  }

  const remainingByKey = new Map<string, string | null>();
  if (report) {
    for (const ri of report.items) {
      const k = lineKey(ri.partnerId, ri.category, "");
      remainingByKey.set(k, ri.variance);
    }
  }

  const rows: BillComparisonRow[] = [];
  const allKeys = [...new Set([...oldGroups.keys(), ...newGroups.keys()])];

  for (const k of allKeys) {
    const o = oldGroups.get(k) ?? [];
    const n = newGroups.get(k) ?? [];
    const label = labels.get(k) ?? k;

    if (o.length > 1 || n.length > 1) {
      rows.push({
        key: k,
        label: `${label} (match not certain: duplicate lines)`,
        status: "UNCERTAIN",
        oldAmount: null,
        newAmount: null,
        change: null,
        remainingDifference: null,
      });
      continue;
    }

    const oldItem = o[0] ?? null;
    const newItem = n[0] ?? null;
    const oldCents = oldItem ? toCents(String(oldItem.reported_amount)) : null;
    const newCents = newItem ? toCents(String(newItem.reported_amount)) : null;

    if (oldItem && newItem && oldCents !== null && newCents !== null) {
      rows.push({
        key: k,
        label,
        status: "MATCHED",
        oldAmount: formatCents(oldCents),
        newAmount: formatCents(newCents),
        change: formatCents(newCents - oldCents),
        remainingDifference: remainingByKey.get(k) ?? null,
      });
    } else if (!oldItem && newItem && newCents !== null) {
      rows.push({
        key: k,
        label,
        status: "ADDED",
        oldAmount: null,
        newAmount: formatCents(newCents),
        change: formatCents(newCents),
        remainingDifference: remainingByKey.get(k) ?? null,
      });
    } else if (oldItem && !newItem && oldCents !== null) {
      rows.push({
        key: k,
        label,
        status: "REMOVED",
        oldAmount: formatCents(oldCents),
        newAmount: null,
        change: formatCents(-oldCents),
        remainingDifference: null,
      });
    } else {
      rows.push({
        key: k,
        label,
        status: "UNCERTAIN",
        oldAmount: null,
        newAmount: null,
        change: null,
        remainingDifference: null,
      });
    }
  }

  return rows;
}
