/**
 * Part 4: Compare a corrected bill against an earlier bill from the same period.
 * Matches by normalized (partnerId, category, deal_id), never by line number.
 * Duplicate keys are marked "Not certain" — never guessed.
 */

import { formatCents, parseDecimal, ratToCents, type NoticeVerificationReport } from "@caliper/engine";
import type { BillVersion, TermsVersion } from "./ledger.ts";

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

function normId(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function lineKey(partnerId: string, category: string, dealId?: string): string {
  return `${normId(partnerId)}\u0000${category.trim().toUpperCase()}\u0000${normId(dealId ?? "")}`;
}

function baseKey(partnerId: string, category: string): string {
  return `${normId(partnerId)}\u0000${category.trim().toUpperCase()}`;
}

function lineLabel(partnerId: string, category: string, dealId?: string): string {
  const cat = category.replace(/_/g, " ").toLowerCase();
  return dealId?.trim() ? `${partnerId}, ${cat} (${dealId.trim()})` : `${partnerId}, ${cat}`;
}

/**
 * Earlier bills belonging to the same period (same start/end dates via their
 * termsVersion, or same activeTermsVersion when reopened).
 * Bills from a different period are excluded.
 */
export function eligiblePriorBills(
  bills: readonly BillVersion[],
  activeTermsVersion: number,
  activeBillVersion: number,
  termsVersions?: readonly TermsVersion[],
): BillVersion[] {
  const activeTv = termsVersions?.find((tv) => tv.version === activeTermsVersion);
  const byVer = new Map<number, TermsVersion>();
  if (termsVersions) {
    for (const tv of termsVersions) byVer.set(tv.version, tv);
  }
  const hasOnlyOnePeriod =
    termsVersions !== undefined &&
    new Set(termsVersions.map((tv) => `${tv.terms.period_start}|${tv.terms.period_end}`)).size <= 1;

  return bills
    .filter((b) => {
      if (b.version >= activeBillVersion) return false;
      if (b.termsVersion === activeTermsVersion) return true;
      if (b.termsVersion !== undefined && activeTv) {
        const bTv = byVer.get(b.termsVersion);
        if (!bTv) return false;
        return (
          bTv.terms.period_start === activeTv.terms.period_start &&
          bTv.terms.period_end === activeTv.terms.period_end
        );
      }
      if (b.termsVersion === undefined && hasOnlyOnePeriod) return true;
      return false;
    })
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
    if (!labels.has(k)) labels.set(k, lineLabel(item.partner_id, item.category, item.deal_id));
    newGroups.set(k, [...(newGroups.get(k) ?? []), item]);
  }

  const remainingByKey = new Map<string, string | null>();
  const remainingByBase = new Map<string, string | null>();
  const baseCounts = new Map<string, number>();
  if (report) {
    for (const ri of report.items) {
      const itemRef = newBill.items.find((bi) => bi.item_id === ri.itemId);
      const ek = lineKey(ri.partnerId, ri.category, itemRef?.deal_id);
      remainingByKey.set(ek, ri.variance);
      const bk = baseKey(ri.partnerId, ri.category);
      baseCounts.set(bk, (baseCounts.get(bk) ?? 0) + 1);
      remainingByBase.set(bk, ri.variance);
    }
  }

  const remainingFor = (k: string, partnerId: string, category: string): string | null => {
    if (remainingByKey.has(k)) return remainingByKey.get(k) ?? null;
    const bk = baseKey(partnerId, category);
    if (baseCounts.get(bk) === 1) return remainingByBase.get(bk) ?? null;
    return null;
  };

  const rows: BillComparisonRow[] = [];
  const allKeys = [...new Set([...oldGroups.keys(), ...newGroups.keys()])];

  for (const k of allKeys) {
    const o = oldGroups.get(k) ?? [];
    const n = newGroups.get(k) ?? [];
    const label = labels.get(k) ?? k;
    const refItem = n[0] ?? o[0];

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
    const rem = refItem ? remainingFor(k, refItem.partner_id, refItem.category) : null;

    if (oldItem && newItem && oldCents !== null && newCents !== null) {
      rows.push({
        key: k,
        label,
        status: "MATCHED",
        oldAmount: formatCents(oldCents),
        newAmount: formatCents(newCents),
        change: formatCents(newCents - oldCents),
        remainingDifference: rem,
      });
    } else if (!oldItem && newItem && newCents !== null) {
      rows.push({
        key: k,
        label,
        status: "ADDED",
        oldAmount: null,
        newAmount: formatCents(newCents),
        change: formatCents(newCents),
        remainingDifference: rem,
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
