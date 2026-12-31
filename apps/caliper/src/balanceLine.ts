/**
 * Exact balance line proving every reported penny is accounted for:
 *   correct + overbilled - underbilled - missing + rounding + notChecked === billed
 */

import { formatCents, parseDecimal, ratToCents, type NoticeVerificationReport } from "@caliper/engine";

export interface BalanceLine {
  correctCents: bigint;
  overbilledCents: bigint;
  underbilledCents: bigint;
  missingCents: bigint;
  roundingCents: bigint;
  notCheckedCents: bigint;
  billedCents: bigint;
  reconciled: boolean;
  allChecked: boolean;
  formatted: {
    correct: string;
    overbilled: string;
    underbilled: string;
    missing: string;
    rounding: string;
    notChecked: string;
    billed: string;
  };
}

function centsOf(raw: string | null | undefined): bigint {
  if (!raw) return 0n;
  const r = parseDecimal(raw);
  return r ? ratToCents(r) : 0n;
}

export function computeBalanceLine(report: NoticeVerificationReport): BalanceLine {
  let correctCents = 0n;
  let overbilledCents = 0n;
  let underbilledCents = 0n;
  let missingCents = 0n;
  let roundingCents = 0n;
  let notCheckedCents = 0n;
  let billedCents = 0n;

  for (const item of report.items) {
    const sign = BigInt(item.countsInTotal);
    if (sign === 0n) continue;
    const rep = centsOf(item.reportedAmount) * sign;
    billedCents += rep;

    if (item.expectedAmount === null || item.coverageStatus === "NOT_EVALUATED") {
      if (item.blockingFlags.includes("MISSING_PARTNER_NOTICE")) {
        missingCents += centsOf(item.expectedAmount) * sign;
      } else {
        notCheckedCents += rep;
      }
      continue;
    }

    const exp = centsOf(item.expectedAmount) * sign;
    const diff = rep - exp;
    correctCents += exp;
    if (item.varianceBucket === "ROUNDING_CONVENTION_DELTA") {
      roundingCents += diff;
    } else if (diff > 0n) {
      overbilledCents += diff;
    } else if (diff < 0n) {
      underbilledCents += -diff;
    }
  }

  const lhs =
    correctCents + overbilledCents - underbilledCents - missingCents + roundingCents + notCheckedCents;

  return {
    correctCents,
    overbilledCents,
    underbilledCents,
    missingCents,
    roundingCents,
    notCheckedCents,
    billedCents,
    reconciled: lhs === billedCents,
    allChecked: notCheckedCents === 0n && missingCents === 0n,
    formatted: {
      correct: formatCents(correctCents),
      overbilled: formatCents(overbilledCents),
      underbilled: formatCents(underbilledCents),
      missing: formatCents(missingCents),
      rounding: formatCents(roundingCents),
      notChecked: formatCents(notCheckedCents),
      billed: formatCents(billedCents),
    },
  };
}
