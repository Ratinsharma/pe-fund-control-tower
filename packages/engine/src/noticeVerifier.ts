/**
 * Pure TypeScript bill/notice comparison engine mirroring Python
 * `src/pe_control_tower/core/fee_verifier.py::verify_fee_notice`.
 *
 * Guarantees:
 * - Zero runtime dependencies
 * - Zero Node/Bun built-ins (browser-safe)
 * - Zero IEEE-754 floating point for money, rates, or tolerances
 * - Explicit reporting of missing, unknown, duplicate, and ambiguous lines
 */

import { allocateCents, type Weight } from "./allocate.ts";
import { inclusiveDays, parseYmd, type YMD } from "./calendar.ts";
import { computePeriodFeesForComparison } from "./feeEngine.ts";
import {
  addRat,
  centsToRat,
  cmpRat,
  divRat,
  formatCents,
  mulRat,
  parseDecimal,
  rat,
  ratToCents,
  subRat,
  ZERO,
  type Rat,
} from "./rational.ts";
import type {
  FeeTermSheetInput,
  ItemCategory,
  NoticeLineItemInput,
  NotModelledIssue,
  PartnerFeeResult,
} from "./types.ts";

export type CoverageStatus = "VERIFIED_FULL" | "DISAGREEMENT" | "PARTIAL" | "NOT_EVALUATED";
export type VarianceBucket =
  | "EXACT_MATCH"
  | "ROUNDING_CONVENTION_DELTA"
  | "MATERIAL_DISAGREEMENT"
  | "UNVERIFIED";
export type BlockingFlag =
  | "POLICY_JUDGMENT_REQUIRED"
  | "AMBIGUOUS_MATCH"
  | "MISSING_DISCLOSURE"
  | "MISSING_PARTNER_NOTICE";
export type VerificationStatus =
  | "VERIFIED"
  | "DISAGREEMENTS_FOUND"
  | "INCOMPLETE_MISSING_PARTNERS"
  | "NOT_EVALUATED";

export interface NoticeVerificationItem {
  itemId: string;
  partnerId: string;
  category: ItemCategory;
  reportedAmount: string;
  expectedAmount: string | null;
  variance: string | null;
  absVariance: string | null;
  toleranceUsed: string | null;
  coverageStatus: CoverageStatus;
  varianceBucket: VarianceBucket;
  blockingFlags: BlockingFlag[];
  lpaClauseRef: string;
  explanation: string;
  plainCause: string | null;
  secPatternTag: string | null;
  countsInTotal: number;
  partnerWorking: PartnerFeeResult | null;
}

export interface NoticeVerificationReport {
  status: VerificationStatus;
  fundId: string;
  fundName: string;
  periodLabel: string;
  currency: string;
  notModelled: NotModelledIssue[];
  missingPartnerIds: string[];
  unknownPartnerIds: string[];
  itemsChecked: number;
  verifiedFullCount: number;
  roundingDeltaCount: number;
  disagreementCount: number;
  partialCount: number;
  notEvaluatedCount: number;
  totalReported: string;
  totalExpected: string;
  totalMaterialVariance: string;
  totalAbsMaterialVariance: string;
  totalRoundingDelta: string;
  items: NoticeVerificationItem[];
}

const SPLIT_CATEGORIES = new Set<ItemCategory>([
  "CAPITAL_CALL",
  "DISTRIBUTION",
  "RECALLABLE_DISTRIBUTION",
]);

// Scaled tolerance slope from Python `_per_lp_tolerance`: 0.06 / 400000
const TOLERANCE_SLOPE = rat(6n, 40_000_000n);

function toRat(value: string | number | null | undefined, fallback: Rat): Rat {
  if (value === undefined || value === null) return fallback;
  const parsed = parseDecimal(typeof value === "number" ? value.toString() : value);
  if (parsed === null) throw new Error(`invalid decimal value: ${JSON.stringify(value)}`);
  return parsed;
}

function toCents(value: string | number | null | undefined, fallback = 0n): bigint {
  if (value === undefined || value === null) return fallback;
  return ratToCents(toRat(value, ZERO));
}

function absBigInt(x: bigint): bigint {
  return x < 0n ? -x : x;
}

function currencySymbol(currency: string): string {
  if (currency === "EUR") return "€";
  if (currency === "GBP") return "£";
  return "$";
}

function fmtMoney(currency: string, cents: bigint): string {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${neg ? "-" : ""}${currencySymbol(currency)}${whole}.${frac}`;
}

function perLpToleranceCents(configuredCents: bigint, expectedCents: bigint): bigint {
  if (configuredCents <= 0n) return 0n;
  const scaledRat = mulRat(centsToRat(absBigInt(expectedCents)), TOLERANCE_SLOPE);
  const scaledCents = ratToCents(scaledRat);
  return configuredCents >= scaledCents ? configuredCents : scaledCents;
}

function offsetCreditCents(amountCents: bigint): bigint {
  return amountCents < 0n ? -amountCents : amountCents;
}

function normPartnerKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function lineTotalSign(
  category: ItemCategory,
  partnerId: string,
  feeLineBasis: string | null | undefined,
  feePartnerIds: Set<string>,
): number {
  if (category !== "FEE_OFFSET") return 1;
  const separate = feeLineBasis === "GROSS" || !feePartnerIds.has(partnerId);
  return separate ? -1 : 0;
}

function classifySecPattern(
  terms: FeeTermSheetInput,
  item: NoticeLineItemInput,
  varianceCents: bigint,
): { tag: string | null; plain: string | null } {
  if (varianceCents === 0n) return { tag: null, plain: null };
  const desc = (item.description ?? "").toLowerCase();
  const deals = terms.portfolio_fee_items ?? [];
  const hasDeferred = deals.some((d) => cmpRat(toRat(d.deferred_interest_amount, ZERO), ZERO) > 0);
  const hasAffil = deals.some((d) => (d.affiliated_fund_count ?? 1) > 1);
  if (hasDeferred || hasAffil || desc.includes("offset") || desc.includes("tzp")) {
    if (item.category === "FEE_OFFSET" || desc.includes("offset") || hasDeferred) {
      return {
        tag: "SEC_TZP_2025_OFFSET_OR_INTEREST",
        plain: "Fee offset or deferred interest on portfolio-company fees differs from the terms.",
      };
    }
  }
  if (
    terms.basis_level === "SECURITY_LEVEL" ||
    desc.includes("security") ||
    desc.includes("insight")
  ) {
    return {
      tag: "SEC_INSIGHT_2023_SECURITY_LEVEL_BASIS",
      plain: "Fee basis appears not to reflect security-level adjustments.",
    };
  }
  const hasWriteDown = deals.some((d) => cmpRat(toRat(d.write_down_amount, ZERO), ZERO) > 0);
  if (
    (terms.step_down_date && terms.period_start > terms.step_down_date) ||
    hasWriteDown
  ) {
    return {
      tag: "SEC_EIC_2022_STEP_DOWN_OR_WRITEDOWN",
      plain: "Post-step-down rate, fee basis, or write-down adjustment differs from the terms.",
    };
  }
  return { tag: null, plain: null };
}

function computeUnfundedCents(
  commitment: Rat,
  itdContributions: Rat,
  itdRecallable: Rat,
): bigint {
  const raw = ratToCents(addRat(subRat(commitment, itdContributions), itdRecallable));
  const commCents = ratToCents(commitment);
  if (raw < 0n) return 0n;
  if (raw > commCents) return commCents;
  return raw;
}

/**
 * Compares administrator notice lines against calculated fees following
 * Python `verify_fee_notice`.
 */
export function verifyFeeNotice(
  terms: FeeTermSheetInput,
  noticeItems: readonly NoticeLineItemInput[],
): NoticeVerificationReport {
  if (noticeItems.length === 0) {
    throw new Error("noticeItems must not be empty");
  }

  const currency = terms.currency ?? "USD";
  const lpaVersion = terms.lpa_version ?? "LPA-v1.0";
  const perspective = terms.perspective ?? "GP_PRE_RELEASE";
  const feeLineBasis = terms.fee_line_basis ?? null;
  const tolPerLpCents = toCents(terms.rounding_tolerance_per_lp, 5n);
  const tolFundCents = toCents(terms.rounding_tolerance_fund, 50n);
  const deals = terms.portfolio_fee_items ?? [];
  const partners = terms.partners ?? [];
  const traps = terms.traps;
  const excludeGp = traps?.exclude_gp_commitment_from_fee_base ?? true;

  const periodCalc = computePeriodFeesForComparison(terms);
  const notModelled = periodCalc.notModelled;

  const partnerById = new Map<string, (typeof partners)[number]>();
  const calcByPartner = new Map<string, PartnerFeeResult>();
  for (const p of partners) partnerById.set(p.partner_id, p);
  for (const cp of periodCalc.partners) calcByPartner.set(cp.partnerId, cp);

  // Unique normalized partner lookup (exact partner_id wins; collision -> null)
  const lookup = new Map<string, string | null>();
  for (const p of partners) {
    const k = normPartnerKey(p.partner_id);
    if (k.length > 0) lookup.set(k, p.partner_id);
  }
  for (const p of partners) {
    const k = normPartnerKey(p.partner_name ?? "");
    if (k.length === 0) continue;
    if (lookup.has(k) && lookup.get(k) !== p.partner_id) {
      lookup.set(k, null);
    } else {
      lookup.set(k, p.partner_id);
    }
  }

  const resolvedPids: (string | null)[] = noticeItems.map((it) => {
    if (partnerById.has(it.partner_id)) return it.partner_id;
    for (const candidate of [it.partner_id, it.partner_name ?? ""]) {
      const k = normPartnerKey(candidate);
      if (k.length > 0 && lookup.has(k)) {
        return lookup.get(k) ?? null;
      }
    }
    return null;
  });

  // Duplicate key counts
  const seenKeys = new Map<string, number>();
  const keyOf = (pid: string, cat: string, dealId: string) => `${pid}\u0000${cat}\u0000${dealId}`;
  for (let i = 0; i < noticeItems.length; i += 1) {
    const it = noticeItems[i]!;
    const canon = resolvedPids[i] ?? it.partner_id;
    const k = keyOf(canon, it.category, it.deal_id ?? "");
    seenKeys.set(k, (seenKeys.get(k) ?? 0) + 1);
  }

  // Calls by investor for unfunded commitment check
  const callsByInvestor = new Map<string, bigint>();
  const splitTotals = new Map<string, bigint>();
  const splitInvestors = new Map<string, Set<string>>();
  for (let i = 0; i < noticeItems.length; i += 1) {
    const it = noticeItems[i]!;
    const rpid = resolvedPids[i] ?? null;
    const canon = rpid ?? it.partner_id;
    const dealId = it.deal_id ?? "";
    const repCents = toCents(it.reported_amount);
    if (it.category === "CAPITAL_CALL") {
      callsByInvestor.set(canon, (callsByInvestor.get(canon) ?? 0n) + repCents);
    }
    if (
      SPLIT_CATEGORIES.has(it.category) &&
      rpid !== null &&
      (seenKeys.get(keyOf(rpid, it.category, dealId)) ?? 0) === 1
    ) {
      const ek = `${it.category}\u0000${dealId}`;
      splitTotals.set(ek, (splitTotals.get(ek) ?? 0n) + repCents);
      if (!splitInvestors.has(ek)) splitInvestors.set(ek, new Set());
      splitInvestors.get(ek)!.add(rpid);
    }
  }

  const splitFair = new Map<string, Map<string, bigint>>();
  const splitWeight = new Map<string, Map<string, Rat>>();
  for (const [ek, totalAmt] of splitTotals.entries()) {
    const dealId = ek.split("\u0000")[1] ?? "";
    const weights: Weight[] = [];
    const wMap = new Map<string, Rat>();
    let wSum = ZERO;
    for (const p of partners) {
      const excused = dealId.length > 0 && (p.excused_deal_ids ?? []).includes(dealId);
      const w = excused ? ZERO : toRat(p.commitment_usd, ZERO);
      weights.push({ id: p.partner_id, w });
      wMap.set(p.partner_id, w);
      wSum = addRat(wSum, w);
    }
    splitWeight.set(ek, wMap);
    if (cmpRat(wSum, ZERO) > 0 && totalAmt >= 0n) {
      splitFair.set(ek, allocateCents(totalAmt, weights, "LARGEST_REMAINDER_FUND_ALLOC"));
    } else {
      const z = new Map<string, bigint>();
      for (const p of partners) z.set(p.partner_id, 0n);
      splitFair.set(ek, z);
    }
  }

  // Equalization expected map
  const eqExpected = new Map<string, bigint>();
  const priorCalledPct = toRat(terms.prior_called_pct, ZERO);
  const eqRate = toRat(terms.equalization_interest_rate, rat(8n, 100n));
  const firstClose: YMD | null = parseYmd(terms.initial_close_date ?? terms.period_start);
  const periodEndYmd: YMD | null = parseYmd(terms.period_end);
  if (firstClose && periodEndYmd && cmpRat(priorCalledPct, ZERO) > 0) {
    for (const p of partners) {
      if ((p.close_round ?? 1) <= 1) continue;
      const closeYmd = parseYmd(p.close_date ?? terms.period_end) ?? periodEndYmd;
      const rawDays = inclusiveDays(firstClose, closeYmd) - 1n;
      const daysElapsed = rawDays > 0n ? rawDays : 0n;
      const eqPrinCents = ratToCents(mulRat(toRat(p.commitment_usd, ZERO), priorCalledPct));
      const eqIntCents = ratToCents(
        mulRat(
          mulRat(centsToRat(eqPrinCents), eqRate),
          divRat(rat(daysElapsed, 1n), rat(365n, 1n)),
        ),
      );
      eqExpected.set(`EQUALIZATION_PRINCIPAL\u0000${p.partner_id}`, eqPrinCents);
      eqExpected.set(`EQUALIZATION_INTEREST\u0000${p.partner_id}`, eqIntCents);
    }
  }

  const globalFlags: BlockingFlag[] = [];
  if (notModelled.length > 0) {
    globalFlags.push("POLICY_JUDGMENT_REQUIRED");
  }

  const prelimItems: NoticeVerificationItem[] = [];
  const unknownPartnerSet = new Set<string>();
  let roundingCandidateSum = 0n;

  for (let i = 0; i < noticeItems.length; i += 1) {
    const it = noticeItems[i]!;
    const rpid = resolvedPids[i] ?? null;
    const canonPid = rpid ?? it.partner_id;
    const dealId = it.deal_id ?? "";
    const k = keyOf(canonPid, it.category, dealId);
    const flags: BlockingFlag[] = [...globalFlags];
    if (rpid === null) {
      unknownPartnerSet.add(it.partner_id);
      flags.push("AMBIGUOUS_MATCH");
    } else if ((seenKeys.get(k) ?? 0) > 1) {
      flags.push("AMBIGUOUS_MATCH");
    }

    const cp = calcByPartner.get(canonPid) ?? null;
    const clause = cp?.clauseRef ?? lpaVersion;

    if (perspective === "LP_ONLY" && it.category === "FEE_OFFSET" && deals.length === 0) {
      prelimItems.push({
        itemId: it.item_id,
        partnerId: canonPid,
        category: it.category,
        reportedAmount: formatCents(toCents(it.reported_amount)),
        expectedAmount: null,
        variance: null,
        absVariance: null,
        toleranceUsed: null,
        coverageStatus: "NOT_EVALUATED",
        varianceBucket: "UNVERIFIED",
        blockingFlags: [...flags, "MISSING_DISCLOSURE"],
        lpaClauseRef: `${lpaVersion} §Fee-Offset (Undisclosed in LP Notice)`,
        explanation:
          "Portfolio-company fee detail not disclosed in LP-only documents; cannot verify offset.",
        plainCause: "Portfolio-company fee schedule not disclosed.",
        secPatternTag: null,
        countsInTotal: 1,
        partnerWorking: null,
      });
      continue;
    }

    if (flags.includes("AMBIGUOUS_MATCH")) {
      prelimItems.push({
        itemId: it.item_id,
        partnerId: canonPid,
        category: it.category,
        reportedAmount: formatCents(toCents(it.reported_amount)),
        expectedAmount: null,
        variance: null,
        absVariance: null,
        toleranceUsed: null,
        coverageStatus: "NOT_EVALUATED",
        varianceBucket: "UNVERIFIED",
        blockingFlags: flags,
        lpaClauseRef: clause,
        explanation:
          rpid === null
            ? "Unknown partner ID requires human disambiguation."
            : "Duplicate line item requires human disambiguation.",
        plainCause: rpid === null ? "Unknown investor" : "Duplicate line item",
        secPatternTag: null,
        countsInTotal: 1,
        partnerWorking: null,
      });
      continue;
    }

    if (SPLIT_CATEGORIES.has(it.category)) {
      const reportedCents = toCents(it.reported_amount);
      const ek = `${it.category}\u0000${dealId}`;
      const fairCents = splitFair.get(ek)?.get(canonPid) ?? 0n;
      const weight = splitWeight.get(ek)?.get(canonPid) ?? ZERO;
      const sole = (splitInvestors.get(ek)?.size ?? 0) < 2;
      const tolFair = perLpToleranceCents(tolPerLpCents, fairCents);

      if (it.category === "CAPITAL_CALL") {
        const pObj = partnerById.get(canonPid)!;
        const unfunded = computeUnfundedCents(
          toRat(pObj.commitment_usd, ZERO),
          toRat(pObj.itd_contributions, ZERO),
          toRat(pObj.itd_recallable_distributions, ZERO),
        );
        let prior = 0n;
        for (let j = 0; j < i; j += 1) {
          const earlier = noticeItems[j]!;
          const earlierCanon = resolvedPids[j] ?? earlier.partner_id;
          if (earlier.category === "CAPITAL_CALL" && earlierCanon === canonPid) {
            prior += toCents(earlier.reported_amount);
          }
        }
        const remaining = unfunded - prior > 0n ? unfunded - prior : 0n;
        const over = reportedCents - remaining;
        const totalCalls = callsByInvestor.get(canonPid) ?? 0n;
        const tolCap = perLpToleranceCents(tolPerLpCents, remaining);
        const tolUnfunded = perLpToleranceCents(tolPerLpCents, unfunded);
        if (totalCalls - unfunded > tolUnfunded && over > tolCap) {
          prelimItems.push({
            itemId: it.item_id,
            partnerId: canonPid,
            category: it.category,
            reportedAmount: formatCents(reportedCents),
            expectedAmount: formatCents(remaining),
            variance: formatCents(over),
            absVariance: formatCents(absBigInt(over)),
            toleranceUsed: formatCents(tolCap),
            coverageStatus: "DISAGREEMENT",
            varianceBucket: "MATERIAL_DISAGREEMENT",
            blockingFlags: flags,
            lpaClauseRef: clause,
            explanation: `Call of ${fmtMoney(currency, reportedCents)} exceeds unfunded commitment still available (${fmtMoney(currency, remaining)}) by ${fmtMoney(currency, over)}.`,
            plainCause: "Capital call exceeds unfunded commitment",
            secPatternTag: null,
            countsInTotal: 1,
            partnerWorking: null,
          });
          continue;
        }
      }

      const diff = absBigInt(reportedCents - fairCents);
      if (diff > tolFair && (!sole || cmpRat(weight, ZERO) === 0)) {
        const varianceCents = reportedCents - fairCents;
        prelimItems.push({
          itemId: it.item_id,
          partnerId: canonPid,
          category: it.category,
          reportedAmount: formatCents(reportedCents),
          expectedAmount: formatCents(fairCents),
          variance: formatCents(varianceCents),
          absVariance: formatCents(absBigInt(varianceCents)),
          toleranceUsed: formatCents(tolFair),
          coverageStatus: "DISAGREEMENT",
          varianceBucket: "MATERIAL_DISAGREEMENT",
          blockingFlags: flags,
          lpaClauseRef: clause,
          explanation: `This line is ${fmtMoney(currency, reportedCents)} and this investor's share of the notice is ${fmtMoney(currency, fairCents)}.`,
          plainCause: "Share does not match commitment split",
          secPatternTag: null,
          countsInTotal: 1,
          partnerWorking: null,
        });
        continue;
      }

      if (sole || it.category === "CAPITAL_CALL") {
        prelimItems.push({
          itemId: it.item_id,
          partnerId: canonPid,
          category: it.category,
          reportedAmount: formatCents(reportedCents),
          expectedAmount: null,
          variance: null,
          absVariance: null,
          toleranceUsed: null,
          coverageStatus: "NOT_EVALUATED",
          varianceBucket: "UNVERIFIED",
          blockingFlags: flags,
          lpaClauseRef: clause,
          explanation: sole
            ? "Only one investor is on this notice, so the split says nothing. The total has nothing to be checked against."
            : "The split between investors is right, but the total has nothing to be checked against.",
          plainCause: null,
          secPatternTag: null,
          countsInTotal: 1,
          partnerWorking: null,
        });
        continue;
      }

      const varianceCents = reportedCents - fairCents;
      const absVar = absBigInt(varianceCents);
      const bucket: VarianceBucket = absVar === 0n ? "EXACT_MATCH" : "ROUNDING_CONVENTION_DELTA";
      if (absVar > 0n) roundingCandidateSum += absVar;
      prelimItems.push({
        itemId: it.item_id,
        partnerId: canonPid,
        category: it.category,
        reportedAmount: formatCents(reportedCents),
        expectedAmount: formatCents(fairCents),
        variance: formatCents(varianceCents),
        absVariance: formatCents(absVar),
        toleranceUsed: formatCents(tolFair),
        coverageStatus: "PARTIAL",
        varianceBucket: bucket,
        blockingFlags: flags,
        lpaClauseRef: clause,
        explanation:
          "The split between investors is right, but the total has nothing to be checked against.",
        plainCause: null,
        secPatternTag: null,
        countsInTotal: 1,
        partnerWorking: null,
      });
      continue;
    }

    let expectedCents = 0n;
    if (it.category === "MANAGEMENT_FEE") {
      const netCents = toCents(cp?.netFee ?? "0.00");
      const appliedCents = toCents(cp?.appliedOffset ?? "0.00");
      const grossLineCents = netCents + appliedCents;
      const reportedFeeCents = toCents(it.reported_amount);
      if (feeLineBasis === null) {
        const tolOff = perLpToleranceCents(tolPerLpCents, appliedCents);
        const tolFee = perLpToleranceCents(tolPerLpCents, grossLineCents);
        let matchingOffset = false;
        for (let j = 0; j < noticeItems.length; j += 1) {
          const other = noticeItems[j]!;
          const otherPid = resolvedPids[j] ?? null;
          if (other.category !== "FEE_OFFSET" || otherPid !== canonPid) continue;
          if ((seenKeys.get(keyOf(canonPid, other.category, other.deal_id ?? "")) ?? 0) > 1) {
            continue;
          }
          const amt = offsetCreditCents(toCents(other.reported_amount));
          if (amt !== 0n && absBigInt(amt - appliedCents) <= tolOff) {
            matchingOffset = true;
            break;
          }
        }
        if (matchingOffset && absBigInt(reportedFeeCents - grossLineCents) <= tolFee) {
          const judgeFlags: BlockingFlag[] = flags.includes("POLICY_JUDGMENT_REQUIRED")
            ? flags
            : [...flags, "POLICY_JUDGMENT_REQUIRED"];
          prelimItems.push({
            itemId: it.item_id,
            partnerId: canonPid,
            category: it.category,
            reportedAmount: formatCents(reportedFeeCents),
            expectedAmount: null,
            variance: null,
            absVariance: null,
            toleranceUsed: null,
            coverageStatus: "NOT_EVALUATED",
            varianceBucket: "UNVERIFIED",
            blockingFlags: judgeFlags,
            lpaClauseRef: clause,
            explanation: `The fee line of ${fmtMoney(currency, reportedFeeCents)} matches the fee before the offset (${fmtMoney(currency, grossLineCents)}). The fee after the offset is ${fmtMoney(currency, netCents)}. Set Fee line is shown to Before the offset (GROSS) or After the offset (NET).`,
            plainCause: "Fee line basis (gross vs net) not specified",
            secPatternTag: null,
            countsInTotal: 1,
            partnerWorking: cp,
          });
          continue;
        }
      }
      expectedCents = feeLineBasis === "GROSS" ? grossLineCents : netCents;
    } else if (it.category === "FEE_OFFSET") {
      expectedCents = toCents(cp?.appliedOffset ?? "0.00");
    } else if (
      it.category === "EQUALIZATION_PRINCIPAL" ||
      it.category === "EQUALIZATION_INTEREST"
    ) {
      expectedCents = eqExpected.get(`${it.category}\u0000${canonPid}`) ?? 0n;
    } else {
      prelimItems.push({
        itemId: it.item_id,
        partnerId: canonPid,
        category: it.category,
        reportedAmount: formatCents(toCents(it.reported_amount)),
        expectedAmount: null,
        variance: null,
        absVariance: null,
        toleranceUsed: null,
        coverageStatus: "NOT_EVALUATED",
        varianceBucket: "UNVERIFIED",
        blockingFlags: flags,
        lpaClauseRef: clause,
        explanation: "This line has no check.",
        plainCause: null,
        secPatternTag: null,
        countsInTotal: 1,
        partnerWorking: cp,
      });
      continue;
    }

    let reportedCents = toCents(it.reported_amount);
    let creditNote = "";
    if (it.category === "FEE_OFFSET" && reportedCents < 0n) {
      reportedCents = offsetCreditCents(reportedCents);
      creditNote = ` The notice prints this offset as a negative amount. That is a credit of ${fmtMoney(currency, reportedCents)}.`;
    }

    const varianceCents = reportedCents - expectedCents;
    const absVar = absBigInt(varianceCents);
    const tol = perLpToleranceCents(tolPerLpCents, expectedCents);

    let cov: CoverageStatus;
    let bucket: VarianceBucket;
    let secTag: string | null = null;
    let plainCause: string | null = null;
    let expl: string;

    if (absVar === 0n) {
      cov = flags.includes("POLICY_JUDGMENT_REQUIRED") ? "PARTIAL" : "VERIFIED_FULL";
      bucket = "EXACT_MATCH";
      expl = `Exact penny match against Fee-Term Sheet.${creditNote}`;
    } else if (absVar <= tol) {
      roundingCandidateSum += absVar;
      cov = flags.includes("POLICY_JUDGMENT_REQUIRED") ? "PARTIAL" : "VERIFIED_FULL";
      bucket = "ROUNDING_CONVENTION_DELTA";
      expl = `Within per-LP rounding tolerance (${fmtMoney(currency, tol)}).${creditNote}`;
    } else {
      cov = "DISAGREEMENT";
      bucket = "MATERIAL_DISAGREEMENT";
      const cls = classifySecPattern(terms, it, varianceCents);
      secTag = cls.tag;
      plainCause = cls.plain;
      expl = `Material variance of ${fmtMoney(currency, varianceCents)} (reported ${fmtMoney(currency, reportedCents)} vs. expected ${fmtMoney(currency, expectedCents)}) under ${clause}.${creditNote}`;
    }

    prelimItems.push({
      itemId: it.item_id,
      partnerId: canonPid,
      category: it.category,
      reportedAmount: formatCents(reportedCents),
      expectedAmount: formatCents(expectedCents),
      variance: formatCents(varianceCents),
      absVariance: formatCents(absVar),
      toleranceUsed: formatCents(tol),
      coverageStatus: cov,
      varianceBucket: bucket,
      blockingFlags: flags,
      lpaClauseRef: clause,
      explanation: expl,
      plainCause,
      secPatternTag: secTag,
      countsInTotal: 1,
      partnerWorking: cp,
    });
  }

  // Fund-level rounding cap promotion
  if (roundingCandidateSum > tolFundCents) {
    for (let i = 0; i < prelimItems.length; i += 1) {
      const item = prelimItems[i]!;
      if (item.varianceBucket === "ROUNDING_CONVENTION_DELTA") {
        prelimItems[i] = {
          ...item,
          coverageStatus: "DISAGREEMENT",
          varianceBucket: "MATERIAL_DISAGREEMENT",
          explanation: `Aggregate rounding delta (${fmtMoney(currency, roundingCandidateSum)}) exceeded fund cap (${fmtMoney(currency, tolFundCents)}); promoted to MATERIAL_DISAGREEMENT.`,
        };
      }
    }
  }

  // Missing partners (only when notice has at least one management fee line)
  const missingPartnerIds: string[] = [];
  const hasMgmtFeeLines = noticeItems.some((it) => it.category === "MANAGEMENT_FEE");
  if (hasMgmtFeeLines) {
    const resolvedMgmtPids = new Set<string>();
    for (let i = 0; i < noticeItems.length; i += 1) {
      if (noticeItems[i]!.category === "MANAGEMENT_FEE" && resolvedPids[i] !== null) {
        resolvedMgmtPids.add(resolvedPids[i]!);
      }
    }
    for (const p of partners) {
      const exempt = Boolean(p.fee_exempt) || (excludeGp && Boolean(p.is_gp));
      const cp = calcByPartner.get(p.partner_id) ?? null;
      const netCents = toCents(cp?.netFee ?? "0.00");
      const appliedCents = toCents(cp?.appliedOffset ?? "0.00");
      const expCents = feeLineBasis === "GROSS" ? netCents + appliedCents : netCents;
      if (!exempt && expCents > 0n && !resolvedMgmtPids.has(p.partner_id)) {
        missingPartnerIds.push(p.partner_id);
        prelimItems.push({
          itemId: `MISSING-${p.partner_id}`,
          partnerId: p.partner_id,
          category: "MANAGEMENT_FEE",
          reportedAmount: "0.00",
          expectedAmount: formatCents(expCents),
          variance: formatCents(-expCents),
          absVariance: formatCents(expCents),
          toleranceUsed: formatCents(perLpToleranceCents(tolPerLpCents, expCents)),
          coverageStatus: "NOT_EVALUATED",
          varianceBucket: "UNVERIFIED",
          blockingFlags: [...globalFlags, "MISSING_PARTNER_NOTICE"],
          lpaClauseRef: cp?.clauseRef ?? lpaVersion,
          explanation: `Completeness error: partner ${p.partner_id} has expected fee ${fmtMoney(currency, expCents)} but no management fee notice line was provided.`,
          plainCause: "Missing from bill",
          secPatternTag: null,
          countsInTotal: 1,
          partnerWorking: cp,
        });
      }
    }
  }

  // Missing offset lines when fee_line_basis === "GROSS"
  if (feeLineBasis === "GROSS") {
    const noticeFeePartners = new Set<string>();
    const noticeOffsetPartners = new Set<string>();
    for (let i = 0; i < noticeItems.length; i += 1) {
      const it = noticeItems[i]!;
      const rpid = resolvedPids[i] ?? null;
      if (
        it.category === "MANAGEMENT_FEE" &&
        rpid !== null &&
        (seenKeys.get(keyOf(rpid, it.category, it.deal_id ?? "")) ?? 0) === 1
      ) {
        noticeFeePartners.add(rpid);
      }
      if (it.category === "FEE_OFFSET") {
        noticeOffsetPartners.add(rpid ?? it.partner_id);
      }
    }
    const sortedFeePids = [...noticeFeePartners].sort();
    for (const pid of sortedFeePids) {
      const cp = calcByPartner.get(pid) ?? null;
      const appliedCents = toCents(cp?.appliedOffset ?? "0.00");
      if (appliedCents <= 0n || noticeOffsetPartners.has(pid)) continue;
      prelimItems.push({
        itemId: `MISSING-OFFSET-${pid}`,
        partnerId: pid,
        category: "FEE_OFFSET",
        reportedAmount: "0.00",
        expectedAmount: formatCents(appliedCents),
        variance: formatCents(-appliedCents),
        absVariance: formatCents(appliedCents),
        toleranceUsed: formatCents(perLpToleranceCents(tolPerLpCents, appliedCents)),
        coverageStatus: "DISAGREEMENT",
        varianceBucket: "MATERIAL_DISAGREEMENT",
        blockingFlags: [...globalFlags],
        lpaClauseRef: cp?.clauseRef ?? lpaVersion,
        explanation: `No offset line was on the notice. The offset of ${fmtMoney(currency, appliedCents)} was not given.`,
        plainCause: "Fee offset omitted from bill",
        secPatternTag: null,
        countsInTotal: 1,
        partnerWorking: cp,
      });
    }
  }

  // Assign countsInTotal and compute totals
  const feePartnerIds = new Set(
    prelimItems.filter((it) => it.category === "MANAGEMENT_FEE").map((it) => it.partnerId),
  );
  let totalReportedCents = 0n;
  let totalExpectedCents = 0n;
  let totalMatVarCents = 0n;
  let totalAbsMatVarCents = 0n;
  let totalRoundingCents = 0n;
  let verifiedFullCount = 0;
  let roundingDeltaCount = 0;
  let disagreementCount = 0;
  let partialCount = 0;
  let notEvaluatedCount = 0;

  const finalItems: NoticeVerificationItem[] = prelimItems.map((it) => {
    const sign = BigInt(lineTotalSign(it.category, it.partnerId, feeLineBasis, feePartnerIds));
    const rep = toCents(it.reportedAmount);
    totalReportedCents += rep * sign;
    if (it.expectedAmount !== null) {
      totalExpectedCents += toCents(it.expectedAmount) * sign;
    }
    if (it.varianceBucket === "MATERIAL_DISAGREEMENT" && it.variance !== null) {
      const sv = toCents(it.variance) * sign;
      totalMatVarCents += sv;
      totalAbsMatVarCents += absBigInt(sv);
    }
    if (it.varianceBucket === "ROUNDING_CONVENTION_DELTA" && it.variance !== null) {
      totalRoundingCents += toCents(it.variance);
      roundingDeltaCount += 1;
    }
    if (it.coverageStatus === "VERIFIED_FULL") verifiedFullCount += 1;
    else if (it.coverageStatus === "DISAGREEMENT") disagreementCount += 1;
    else if (it.coverageStatus === "PARTIAL") partialCount += 1;
    else notEvaluatedCount += 1;

    return { ...it, countsInTotal: Number(sign) };
  });

  if (disagreementCount > 0 && totalMatVarCents === 0n && totalAbsMatVarCents === 0n) {
    let includedAbs = 0n;
    for (const it of finalItems) {
      if (it.countsInTotal === 0 && it.varianceBucket === "MATERIAL_DISAGREEMENT" && it.variance !== null) {
        includedAbs += absBigInt(toCents(it.variance));
      }
    }
    if (includedAbs > 0n) totalAbsMatVarCents = includedAbs;
  }

  let status: VerificationStatus;
  if (missingPartnerIds.length > 0) status = "INCOMPLETE_MISSING_PARTNERS";
  else if (disagreementCount > 0) status = "DISAGREEMENTS_FOUND";
  else if (notModelled.length > 0 || notEvaluatedCount > 0 || partialCount > 0) status = "NOT_EVALUATED";
  else status = "VERIFIED";

  return {
    status,
    fundId: terms.fund_id,
    fundName: terms.fund_name,
    periodLabel: terms.period_label,
    currency,
    notModelled,
    missingPartnerIds,
    unknownPartnerIds: [...unknownPartnerSet],
    itemsChecked: finalItems.length,
    verifiedFullCount,
    roundingDeltaCount,
    disagreementCount,
    partialCount,
    notEvaluatedCount,
    totalReported: formatCents(totalReportedCents),
    totalExpected: formatCents(totalExpectedCents),
    totalMaterialVariance: formatCents(totalMatVarCents),
    totalAbsMaterialVariance: formatCents(totalAbsMatVarCents),
    totalRoundingDelta: formatCents(totalRoundingCents),
    items: finalItems,
  };
}
