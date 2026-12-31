/**
 * Pure TypeScript private-fund management fee engine.
 * Parity target: `src/pe_control_tower/core/fee_verifier.py` (`_compute_partner_fee_and_offset_pool`).
 *
 * Guarantees:
 * - Zero runtime dependencies
 * - Zero Node/Bun built-ins (browser-safe)
 * - Zero IEEE-754 floating point for money, rates, or day-count fractions
 * - Explicit "not modelled" reporting for every unsupported setting
 */

import { allocateCents, type Weight } from "./allocate.ts";
import { cmpYmd, inclusiveDays, nextDay, parseYmd, type YMD } from "./calendar.ts";
import { dayCount } from "./dayCount.ts";
import {
  addRat,
  centsToRat,
  cmpRat,
  divRat,
  formatCents,
  formatRat,
  mulRat,
  ONE,
  parseDecimal,
  rat,
  ratToCents,
  subRat,
  ZERO,
  type Rat,
} from "./rational.ts";
import type {
  AdversarialTrapChecksInput,
  FeeTermSheetInput,
  NotModelledIssue,
  PartnerFeeOverrideInput,
  PartnerFeeResult,
  PeriodFeeResult,
  PortfolioCompanyFeeInput,
  WorkingStep,
} from "./types.ts";

const DEFAULT_OFFSET_SOURCES: readonly string[] = [
  "TRANSACTION",
  "MONITORING",
  "DEFERRED_INTEREST",
  "DIRECTORS_FEE",
  "BREAKUP_FEE",
  "ORG_EXPENSE_EXCESS",
  "PLACEMENT_AGENT_FEE",
];

const SUPPORTED_BASES = new Set([
  "COMMITTED_CAPITAL",
  "INVESTED_CAPITAL",
  "NET_INVESTED_CAPITAL",
  "NAV",
]);

const SUPPORTED_TRIGGERS = new Set([
  "NONE",
  "INVESTMENT_PERIOD_END",
  "COMMITMENT_EXPIRY_DATE",
  "SUCCESSOR_FUND_CLOSE",
]);

const SUPPORTED_BASIS_LEVELS = new Set(["SECURITY_LEVEL", "PORTFOLIO_COMPANY_LEVEL"]);

const SUPPORTED_DUPLICATION_RULES = new Set([
  "PER_FUND_PRO_RATA",
  "NO_DUPLICATION_ACROSS_FUNDS",
]);

const SUPPORTED_EXCUSE_MODES = new Set(["REDUCE_DEAL_BASIS", "REALLOCATE_PARTICIPATING"]);

const SUPPORTED_ROUNDING_POLICIES = new Set([
  "ROUND_HALF_UP_CENTS",
  "LARGEST_REMAINDER_FUND_ALLOC",
]);

const SUPPORTED_DAY_COUNTS = new Set(["ACT/365", "ACT/360", "ACT/ACT", "30/360", "QUARTERLY_1_4"]);

function toRat(value: string | number | null | undefined, fallback: Rat, field: string): Rat {
  if (value === undefined || value === null) return fallback;
  const text = typeof value === "number" ? value.toString() : value;
  const parsed = parseDecimal(text);
  if (parsed === null) {
    throw new Error(`invalid decimal value for ${field}: ${JSON.stringify(value)}`);
  }
  return parsed;
}

function toYmd(raw: string | null | undefined, field: string): YMD {
  if (raw === undefined || raw === null) {
    throw new Error(`missing date for ${field}`);
  }
  const parsed = parseYmd(raw);
  if (parsed === null) {
    throw new Error(`invalid date for ${field}: ${JSON.stringify(raw)}`);
  }
  return parsed;
}

interface NormalizedTraps {
  include_deferred_fee_interest_in_offset: boolean;
  prevent_cross_fund_offset_duplication: boolean;
  enforce_security_level_basis: boolean;
  apply_write_down_step_down: boolean;
  carry_forward_excess_offsets_per_lp: boolean;
  exclude_gp_commitment_from_fee_base: boolean;
}

function normalizeTraps(raw: AdversarialTrapChecksInput | undefined): NormalizedTraps {
  return {
    include_deferred_fee_interest_in_offset: raw?.include_deferred_fee_interest_in_offset ?? true,
    prevent_cross_fund_offset_duplication: raw?.prevent_cross_fund_offset_duplication ?? true,
    enforce_security_level_basis: raw?.enforce_security_level_basis ?? false,
    apply_write_down_step_down: raw?.apply_write_down_step_down ?? true,
    carry_forward_excess_offsets_per_lp: raw?.carry_forward_excess_offsets_per_lp ?? true,
    exclude_gp_commitment_from_fee_base: raw?.exclude_gp_commitment_from_fee_base ?? true,
  };
}

interface NormalizedPartner {
  partnerId: string;
  partnerName: string;
  commitment: Rat;
  isGp: boolean;
  feeExempt: boolean;
  feeDiscountPct: Rat;
  feeRateOverride: Rat | null;
  excusedDealIds: Set<string>;
  priorOffsetCarryforward: Rat;
}

interface NormalizedDeal {
  itemId: string;
  portfolioCompany: string;
  dealId: string;
  securityId: string;
  feeType: string;
  grossAmount: Rat;
  fundOwnershipShare: Rat;
  deferredInterestAmount: Rat;
  affiliatedFundCount: number;
  writeDownAmount: Rat;
  permanentImpairmentFlag: boolean;
  lpaBasisAmount: Rat;
  effectiveDate: YMD | null;
  eventType: string | null;
  acquiredDate: YMD | null;
}

function normalizePartner(p: PartnerFeeOverrideInput): NormalizedPartner {
  const pid = p.partner_id.trim();
  if (pid.length === 0) {
    throw new Error("partner_id must not be empty");
  }
  const commitment = toRat(p.commitment_usd, ZERO, `partner[${pid}].commitment_usd`);
  if (cmpRat(commitment, ZERO) < 0) {
    throw new Error(`partner[${pid}].commitment_usd must be >= 0`);
  }
  const feeDiscountPct = toRat(p.fee_discount_pct, ZERO, `partner[${pid}].fee_discount_pct`);
  if (cmpRat(feeDiscountPct, ZERO) < 0 || cmpRat(feeDiscountPct, ONE) > 0) {
    throw new Error(`partner[${pid}].fee_discount_pct must be in [0, 1]`);
  }
  const feeRateOverride =
    p.fee_rate_override !== undefined && p.fee_rate_override !== null
      ? toRat(p.fee_rate_override, ZERO, `partner[${pid}].fee_rate_override`)
      : null;
  if (
    feeRateOverride !== null &&
    (cmpRat(feeRateOverride, ZERO) < 0 || cmpRat(feeRateOverride, rat(1n, 10n)) > 0)
  ) {
    throw new Error(
      `partner[${pid}].fee_rate_override must be in [0, 0.1] (at most 10%/yr; rates are decimals, 1.5% is 0.015)`,
    );
  }
  const priorOffsetCarryforward = toRat(
    p.prior_offset_carryforward,
    ZERO,
    `partner[${pid}].prior_offset_carryforward`,
  );
  if (cmpRat(priorOffsetCarryforward, ZERO) < 0) {
    throw new Error(`partner[${pid}].prior_offset_carryforward must be >= 0`);
  }
  return {
    partnerId: pid,
    partnerName: p.partner_name ?? "",
    commitment,
    isGp: p.is_gp ?? false,
    feeExempt: p.fee_exempt ?? false,
    feeDiscountPct,
    feeRateOverride,
    excusedDealIds: new Set(p.excused_deal_ids ?? []),
    priorOffsetCarryforward,
  };
}

function normalizeDeal(item: PortfolioCompanyFeeInput): NormalizedDeal {
  const grossAmount = toRat(item.gross_amount, ZERO, `item[${item.item_id}].gross_amount`);
  const fundOwnershipShare = toRat(
    item.fund_ownership_share,
    ONE,
    `item[${item.item_id}].fund_ownership_share`,
  );
  const deferredInterestAmount = toRat(
    item.deferred_interest_amount,
    ZERO,
    `item[${item.item_id}].deferred_interest_amount`,
  );
  const writeDownAmount = toRat(
    item.write_down_amount,
    ZERO,
    `item[${item.item_id}].write_down_amount`,
  );
  const lpaBasisAmount = toRat(
    item.lpa_basis_amount,
    ZERO,
    `item[${item.item_id}].lpa_basis_amount`,
  );
  const effectiveDate =
    item.effective_date !== undefined && item.effective_date !== null
      ? toYmd(item.effective_date, `item[${item.item_id}].effective_date`)
      : null;
  const eventType = item.event_type ?? null;
  const acquiredDate = item.acquired_date
    ? toYmd(item.acquired_date, `item[${item.item_id}].acquired_date`)
    : null;
  if (acquiredDate !== null) {
    if ((eventType !== "REALIZATION" && eventType !== "WRITEDOWN") || effectiveDate === null) {
      throw new Error(`item[${item.item_id}].acquired_date needs a dated sale or write-down`);
    }
    if (cmpYmd(effectiveDate, acquiredDate) < 0) {
      throw new Error(`item[${item.item_id}].effective_date must be on or after acquired_date`);
    }
  }
  return {
    itemId: item.item_id,
    portfolioCompany: item.portfolio_company,
    dealId: item.deal_id ?? "",
    securityId: item.security_id ?? "",
    feeType: item.fee_type,
    grossAmount,
    fundOwnershipShare,
    deferredInterestAmount,
    affiliatedFundCount: item.affiliated_fund_count ?? 1,
    writeDownAmount,
    permanentImpairmentFlag: item.permanent_impairment_flag ?? false,
    lpaBasisAmount,
    effectiveDate,
    eventType,
    acquiredDate,
  };
}

function activeFeeBases(
  preBasis: string,
  postBasis: string,
  trigger: string,
  periodStart: YMD,
  periodEnd: YMD,
  stepDownDate: YMD | null,
  stepDownPeriodRule: string | null | undefined,
): Set<string> {
  const dated = trigger !== "NONE" && stepDownDate !== null;
  const post = dated && cmpYmd(periodStart, stepDownDate) > 0;
  const split =
    dated &&
    cmpYmd(periodStart, stepDownDate) <= 0 &&
    cmpYmd(stepDownDate, periodEnd) < 0 &&
    stepDownPeriodRule !== "OPENING_WHOLE_PERIOD";
  const bases = new Set<string>();
  if (!post) bases.add(preBasis);
  if (post || split) bases.add(postBasis);
  return bases;
}

function offsettableAmount(
  item: NormalizedDeal,
  offsetSources: Set<string>,
  includeDeferredInterest: boolean,
): Rat | null {
  const interest = includeDeferredInterest ? item.deferredInterestAmount : ZERO;
  if (offsetSources.has(item.feeType)) {
    return addRat(item.grossAmount, interest);
  }
  if (cmpRat(interest, ZERO) > 0) {
    return interest;
  }
  return null;
}

/**
 * Inspects every field of `FeeTermSheetInput` and returns explicit `NotModelledIssue`
 * entries for any unsupported or judgment-dependent setting.
 */
export function detectNotModelled(terms: FeeTermSheetInput): NotModelledIssue[] {
  const issues: NotModelledIssue[] = [];
  const periodStart = toYmd(terms.period_start, "period_start");
  const periodEnd = toYmd(terms.period_end, "period_end");
  const preBasis = terms.fee_basis_pre_step_down ?? "COMMITTED_CAPITAL";
  const postBasis = terms.fee_basis_post_step_down ?? "INVESTED_CAPITAL";
  const trigger = terms.step_down_trigger ?? "INVESTMENT_PERIOD_END";
  const stepDownDate =
    terms.step_down_date !== undefined && terms.step_down_date !== null
      ? toYmd(terms.step_down_date, "step_down_date")
      : null;
  const billingTiming = terms.billing_timing ?? "IN_ARREARS";
  const basisLevel = terms.basis_level ?? "PORTFOLIO_COMPANY_LEVEL";
  const dupRule = terms.offset_duplication_rule ?? "NO_DUPLICATION_ACROSS_FUNDS";
  const excuseMode = terms.excuse_allocation_mode ?? "REDUCE_DEAL_BASIS";
  const roundingPolicy = terms.rounding_policy ?? "LARGEST_REMAINDER_FUND_ALLOC";
  const dayCountConv = (terms.day_count ?? "ACT/365").trim().toUpperCase();
  const traps = normalizeTraps(terms.traps);
  const offsetSources = new Set(terms.offset_sources ?? DEFAULT_OFFSET_SOURCES);
  const deals = (terms.portfolio_fee_items ?? []).map(normalizeDeal);

  if (!SUPPORTED_BASES.has(preBasis)) {
    issues.push({
      field: "fee_basis_pre_step_down",
      value: preBasis,
      reason: `Fee basis '${preBasis}' is not modelled.`,
    });
  }
  if (!SUPPORTED_BASES.has(postBasis)) {
    issues.push({
      field: "fee_basis_post_step_down",
      value: postBasis,
      reason: `Fee basis '${postBasis}' is not modelled.`,
    });
  }
  if (!SUPPORTED_TRIGGERS.has(trigger)) {
    issues.push({
      field: "step_down_trigger",
      value: trigger,
      reason: `Step-down trigger '${trigger}' is not modelled.`,
    });
  }
  if (!SUPPORTED_BASIS_LEVELS.has(basisLevel)) {
    issues.push({
      field: "basis_level",
      value: basisLevel,
      reason: `Basis level '${basisLevel}' is not modelled.`,
    });
  }
  if (!SUPPORTED_DUPLICATION_RULES.has(dupRule)) {
    issues.push({
      field: "offset_duplication_rule",
      value: dupRule,
      reason: `Offset duplication rule '${dupRule}' is not modelled.`,
    });
  }
  if (!SUPPORTED_EXCUSE_MODES.has(excuseMode)) {
    issues.push({
      field: "excuse_allocation_mode",
      value: excuseMode,
      reason: `Excuse allocation mode '${excuseMode}' is not modelled.`,
    });
  }
  if (!SUPPORTED_ROUNDING_POLICIES.has(roundingPolicy)) {
    issues.push({
      field: "rounding_policy",
      value: roundingPolicy,
      reason: `Rounding policy '${roundingPolicy}' is not modelled.`,
    });
  }
  if (!SUPPORTED_DAY_COUNTS.has(dayCountConv)) {
    issues.push({
      field: "day_count",
      value: dayCountConv,
      reason: `Day-count convention '${dayCountConv}' is not modelled.`,
    });
  }

  // Billing timing states which period the bill covers; mid-period step-downs
  // under IN_ADVANCE must explicitly specify how the period is charged.
  if (billingTiming !== "IN_ARREARS" && billingTiming !== "IN_ADVANCE") {
    issues.push({
      field: "billing_timing",
      value: String(billingTiming),
      reason: `Billing timing '${billingTiming}' is not modelled. It must be IN_ARREARS or IN_ADVANCE, never assumed.`,
    });
  }

  const hasMidPeriodStepDown =
    trigger !== "NONE" &&
    stepDownDate !== null &&
    cmpYmd(periodStart, stepDownDate) <= 0 &&
    cmpYmd(stepDownDate, periodEnd) < 0;
  const stepDownPeriodRule = terms.step_down_period_rule ?? null;
  if (stepDownPeriodRule === "OTHER") {
    issues.push({
      field: "step_down_period_rule",
      value: stepDownPeriodRule,
      reason: "Another step-down period rule is not modelled. No verdict is shown.",
    });
  } else if (stepDownPeriodRule === "NOT_SURE") {
    issues.push({
      field: "step_down_period_rule",
      value: stepDownPeriodRule,
      reason: "Not known how the agreement charges a period that contains a step-down. No verdict is shown.",
    });
  } else if (
    stepDownPeriodRule !== null &&
    stepDownPeriodRule !== "SPLIT_BY_DAYS" &&
    stepDownPeriodRule !== "OPENING_WHOLE_PERIOD"
  ) {
    issues.push({
      field: "step_down_period_rule",
      value: String(stepDownPeriodRule),
      reason: `Step-down period rule '${stepDownPeriodRule}' is not modelled.`,
    });
  } else if (billingTiming === "IN_ADVANCE" && hasMidPeriodStepDown && stepDownPeriodRule === null) {
    issues.push({
      field: "step_down_period_rule",
      value: "",
      reason: "Not answered: how does the agreement charge a period billed in advance that contains a step-down?",
    });
  }

  // Rate caps / percent traps: rates are stored decimals (2% is 0.02).
  // Anything above 10%/yr is refused, never calculated.
  const maxAnnualRate = rat(1n, 10n);
  for (const [field, raw, fallback] of [
    ["annual_fee_rate_pre", terms.annual_fee_rate_pre, rat(2n, 100n)],
    ["annual_fee_rate_post", terms.annual_fee_rate_post, rat(15n, 1000n)],
  ] as const) {
    const rate = toRat(raw, fallback, field);
    if (cmpRat(rate, ZERO) < 0 || cmpRat(rate, maxAnnualRate) > 0) {
      issues.push({
        field,
        value: String(raw ?? ""),
        reason: `${field} is above 10% a year or below zero. Rates are stored as decimals: 2% is 0.02, never 2.`,
      });
    }
  }
  const offsetPercentage = toRat(terms.offset_percentage, ONE, "offset_percentage");
  if (cmpRat(offsetPercentage, ZERO) < 0 || cmpRat(offsetPercentage, ONE) > 0) {
    issues.push({
      field: "offset_percentage",
      value: String(terms.offset_percentage ?? ""),
      reason: "offset_percentage must be between 0 and 1. It is stored as a decimal: 80% is 0.8, never 80.",
    });
  }
  const feeWaiverAmount = toRat(terms.fee_waiver_amount, ZERO, "fee_waiver_amount");
  if (cmpRat(feeWaiverAmount, ZERO) < 0) {
    issues.push({
      field: "fee_waiver_amount",
      value: String(terms.fee_waiver_amount ?? ""),
      reason: "fee_waiver_amount must not be negative.",
    });
  }
  if (deals.some((d) => cmpRat(d.fundOwnershipShare, ZERO) < 0 || cmpRat(d.fundOwnershipShare, ONE) > 0)) {
    issues.push({
      field: "portfolio_fee_items.fund_ownership_share",
      value: "",
      reason: "fund_ownership_share must be between 0 and 1. It is stored as a decimal: 80% is 0.8, never 80.",
    });
  }
  if (deals.some((d) => cmpRat(d.grossAmount, ZERO) < 0)) {
    issues.push({
      field: "portfolio_fee_items.gross_amount",
      value: "",
      reason: "A portfolio-company income amount must not be negative.",
    });
  }

  if (
    basisLevel === "PORTFOLIO_COMPANY_LEVEL" &&
    !traps.enforce_security_level_basis &&
    traps.apply_write_down_step_down &&
    deals.some((d) => d.securityId.trim().length > 0 && cmpRat(d.writeDownAmount, ZERO) > 0)
  ) {
    issues.push({
      field: "basis_level",
      value: basisLevel,
      reason:
        "Whether the whole company is impaired is a judgement; PORTFOLIO_COMPANY_LEVEL without enforce_security_level_basis is not modelled.",
    });
  }

  const activeBases = activeFeeBases(
    preBasis,
    postBasis,
    trigger,
    periodStart,
    periodEnd,
    stepDownDate,
    stepDownPeriodRule,
  );
  if (activeBases.has("NET_INVESTED_CAPITAL")) {
    issues.push({
      field: "fee_basis_post_step_down",
      value: "NET_INVESTED_CAPITAL",
      reason: "Net invested capital is not modelled separately from invested capital.",
    });
  }
  if (
    activeBases.has("INVESTED_CAPITAL") &&
    !deals.some((d) => cmpRat(d.lpaBasisAmount, ZERO) > 0)
  ) {
    issues.push({
      field: "portfolio_fee_items.lpa_basis_amount",
      value: "",
      reason: "Invested capital is missing. This period's fee is charged on it, so the fee is not known.",
    });
  }
  if (activeBases.has("NAV")) {
    issues.push({
      field: "fee_basis_post_step_down",
      value: "NAV",
      reason: "No NAV is supplied, so a NAV fee basis is not modelled.",
    });
  }

  if (!traps.prevent_cross_fund_offset_duplication) {
    issues.push({
      field: "traps.prevent_cross_fund_offset_duplication",
      value: "false",
      reason: "The cross-fund offset check is off and sister-fund books are not an input.",
    });
  }

  if (
    deals.some(
      (d) =>
        d.affiliatedFundCount > 1 &&
        cmpRat(d.fundOwnershipShare, ONE) === 0 &&
        offsettableAmount(d, offsetSources, traps.include_deferred_fee_interest_in_offset) !== null,
    )
  ) {
    issues.push({
      field: "portfolio_fee_items.fund_ownership_share",
      value: "1",
      reason: "An offset item has more than one affiliated fund, and this fund's share was not given.",
    });
  }

  if (terms.mfn_clauses_unmodeled) {
    issues.push({
      field: "mfn_clauses_unmodeled",
      value: "true",
      reason: "MFN clauses are flagged as unmodelled.",
    });
  }

  if (terms.unmodeled_clauses && terms.unmodeled_clauses.length > 0) {
    issues.push({
      field: "unmodeled_clauses",
      value: terms.unmodeled_clauses.join(", "),
      reason: "One or more LPA clauses are flagged as unmodelled.",
    });
  }

  if (deals.some((d) => d.permanentImpairmentFlag)) {
    issues.push({
      field: "portfolio_fee_items.permanent_impairment_flag",
      value: "true",
      reason: "Permanent impairment flag requires judgement and is not modelled.",
    });
  }

  if (terms.custom_rules && terms.custom_rules.length > 0) {
    issues.push({
      field: "custom_rules",
      value: `${terms.custom_rules.length} rule(s)`,
      reason: "Custom rule AST evaluation is not modelled in the browser fee engine.",
    });
  }

  return issues;
}

/** Exact port of Python `fee_verifier._effective_deal_basis`. */
function effectiveDealBasis(
  item: NormalizedDeal,
  periodStart: YMD,
  periodEnd: YMD,
  applyWriteDown: boolean,
): Rat {
  const days = inclusiveDays(periodStart, periodEnd);
  const totalDays = days > 1n ? days : 1n;
  const writeDown = applyWriteDown ? item.writeDownAmount : ZERO;
  const diff = subRat(item.lpaBasisAmount, writeDown);
  const netStatic = cmpRat(diff, ZERO) > 0 ? diff : ZERO;

  if (item.effectiveDate === null || item.eventType === null) {
    return netStatic;
  }

  const eff = item.effectiveDate;
  if (item.acquiredDate !== null && cmpYmd(item.acquiredDate, periodStart) > 0) {
    // Bought inside this span, then sold or written down.
    const daysFrom = (d: YMD): Rat => (cmpYmd(d, periodEnd) > 0 ? ZERO : rat(inclusiveDays(d, periodEnd), 1n));
    const lost = item.eventType === "REALIZATION" ? item.lpaBasisAmount : writeDown;
    const held = subRat(mulRat(item.lpaBasisAmount, daysFrom(item.acquiredDate)), mulRat(lost, daysFrom(eff)));
    const weighted = divRat(held, rat(totalDays, 1n));
    return centsToRat(ratToCents(cmpRat(weighted, ZERO) > 0 ? weighted : ZERO));
  }
  if (cmpYmd(eff, periodStart) <= 0) {
    return item.eventType === "REALIZATION" ? ZERO : netStatic;
  }
  if (cmpYmd(eff, periodEnd) > 0) {
    return item.eventType === "ACQUISITION" ? ZERO : item.lpaBasisAmount;
  }

  const daysFromEff = inclusiveDays(eff, periodEnd);
  const rawBefore = inclusiveDays(periodStart, eff) - 1n;
  const daysBeforeEff = rawBefore > 0n ? rawBefore : 0n;

  if (item.eventType === "ACQUISITION") {
    return centsToRat(ratToCents(mulRat(item.lpaBasisAmount, divRat(rat(daysFromEff, 1n), rat(totalDays, 1n)))));
  }
  if (item.eventType === "REALIZATION") {
    return centsToRat(ratToCents(mulRat(item.lpaBasisAmount, divRat(rat(daysBeforeEff, 1n), rat(totalDays, 1n)))));
  }
  if (item.eventType === "WRITEDOWN") {
    const weightedWd = mulRat(writeDown, divRat(rat(daysFromEff, 1n), rat(totalDays, 1n)));
    const rem = subRat(item.lpaBasisAmount, weightedWd);
    return centsToRat(ratToCents(cmpRat(rem, ZERO) > 0 ? rem : ZERO));
  }
  return netStatic;
}

/** Exact port of Python `fee_verifier._invested_by_partner`. */
function investedByPartner(
  partners: readonly NormalizedPartner[],
  deals: readonly NormalizedDeal[],
  feePayingPartners: readonly NormalizedPartner[],
  excuseMode: string,
  applyWriteDown: boolean,
  periodStart: YMD,
  periodEnd: YMD,
): Map<string, Rat> {
  const invested = new Map<string, Rat>();
  for (const p of partners) {
    invested.set(p.partnerId, ZERO);
  }
  if (cmpYmd(periodEnd, periodStart) < 0) {
    return invested;
  }
  for (const item of deals) {
    const dealBasis = effectiveDealBasis(item, periodStart, periodEnd, applyWriteDown);
    if (cmpRat(dealBasis, ZERO) <= 0) continue;
    const dealKey = item.dealId.length > 0 ? item.dealId : item.itemId;
    const participating = feePayingPartners.filter(
      (p) => !p.excusedDealIds.has(dealKey) && !p.excusedDealIds.has(item.portfolioCompany),
    );
    let denom = ZERO;
    if (excuseMode === "REDUCE_DEAL_BASIS") {
      // Pro-rata by total commitments: an exempt/GP/excused share is removed,
      // never reallocated onto the remaining investors.
      for (const p of partners) denom = addRat(denom, p.commitment);
    } else {
      for (const p of participating) denom = addRat(denom, p.commitment);
    }
    if (cmpRat(denom, ZERO) > 0) {
      for (const p of participating) {
        const share = centsToRat(ratToCents(mulRat(dealBasis, divRat(p.commitment, denom))));
        invested.set(p.partnerId, addRat(invested.get(p.partnerId) ?? ZERO, share));
      }
    }
  }
  return invested;
}

function allocatePoolOrZeros(
  totalCents: bigint,
  weights: readonly Weight[],
  policy: string,
  hasPositiveWeight: boolean,
): Map<string, bigint> {
  const zeros = new Map<string, bigint>();
  for (const w of weights) zeros.set(w.id, 0n);
  if (!hasPositiveWeight || totalCents === 0n) return zeros;
  return allocateCents(totalCents, weights, policy);
}

function computeInternal(terms: FeeTermSheetInput, strictNotModelled: boolean): PeriodFeeResult {
  const periodStart = toYmd(terms.period_start, "period_start");
  const periodEnd = toYmd(terms.period_end, "period_end");
  if (cmpYmd(periodEnd, periodStart) < 0) {
    throw new Error("period_end must be on or after period_start");
  }

  const lpaVersion = terms.lpa_version ?? "LPA-v1.0";
  const currency = terms.currency ?? "USD";
  const preBasis = terms.fee_basis_pre_step_down ?? "COMMITTED_CAPITAL";
  const postBasis = terms.fee_basis_post_step_down ?? "INVESTED_CAPITAL";
  const annualFeeRatePre = toRat(terms.annual_fee_rate_pre, rat(2n, 100n), "annual_fee_rate_pre");
  const annualFeeRatePost = toRat(terms.annual_fee_rate_post, rat(15n, 1000n), "annual_fee_rate_post");
  const stepDownTrigger = terms.step_down_trigger ?? "INVESTMENT_PERIOD_END";
  const stepDownDate =
    terms.step_down_date !== undefined && terms.step_down_date !== null
      ? toYmd(terms.step_down_date, "step_down_date")
      : null;
  const dayCountConv = terms.day_count ?? "ACT/365";
  const excuseMode = terms.excuse_allocation_mode ?? "REDUCE_DEAL_BASIS";
  const offsetPercentage = toRat(terms.offset_percentage, ONE, "offset_percentage");
  const offsetSources = new Set(terms.offset_sources ?? DEFAULT_OFFSET_SOURCES);
  const roundingPolicy = terms.rounding_policy ?? "LARGEST_REMAINDER_FUND_ALLOC";
  const priorPeriodTrueUp = toRat(terms.prior_period_true_up, ZERO, "prior_period_true_up");
  const feeWaiverAmount = toRat(terms.fee_waiver_amount, ZERO, "fee_waiver_amount");
  const orgExpensesItd = toRat(terms.org_expenses_itd, ZERO, "org_expenses_itd");
  const orgExpenseCap = toRat(terms.org_expense_cap, ZERO, "org_expense_cap");
  const traps = normalizeTraps(terms.traps);
  const partners = (terms.partners ?? []).map(normalizePartner);
  const deals = (terms.portfolio_fee_items ?? []).map(normalizeDeal);

  const notModelled = detectNotModelled(terms);
  if (strictNotModelled && notModelled.length > 0) {
    return {
      status: "NOT_MODELLED",
      fundId: terms.fund_id,
      fundName: terms.fund_name,
      periodLabel: terms.period_label,
      periodStart: terms.period_start,
      periodEnd: terms.period_end,
      currency,
      offsetPool: "0.00",
      totalGrossFee: "0.00",
      totalDiscount: "0.00",
      totalAppliedOffset: "0.00",
      totalCarryforwardOut: "0.00",
      totalWaiverApplied: "0.00",
      totalTrueUp: "0.00",
      totalNetFee: "0.00",
      notModelled,
      partners: [],
    };
  }

  const isPostStepDown =
    stepDownTrigger !== "NONE" && stepDownDate !== null && cmpYmd(periodStart, stepDownDate) > 0;
  const isSplitQuarter =
    stepDownTrigger !== "NONE" &&
    stepDownDate !== null &&
    cmpYmd(periodStart, stepDownDate) <= 0 &&
    cmpYmd(stepDownDate, periodEnd) < 0 &&
    terms.step_down_period_rule !== "OPENING_WHOLE_PERIOD";

  const feePayingPartners = partners.filter(
    (p) => !p.feeExempt && !(traps.exclude_gp_commitment_from_fee_base && p.isGp),
  );
  let totalFeePayingComm = ZERO;
  for (const p of feePayingPartners) {
    totalFeePayingComm = addRat(totalFeePayingComm, p.commitment);
  }

  const partnerInvestedMap = investedByPartner(
    partners,
    deals,
    feePayingPartners,
    excuseMode,
    traps.apply_write_down_step_down,
    periodStart,
    periodEnd,
  );
  const preInvestedMap = isSplitQuarter && stepDownDate !== null
    ? investedByPartner(
        partners,
        deals,
        feePayingPartners,
        excuseMode,
        traps.apply_write_down_step_down,
        periodStart,
        stepDownDate,
      )
    : partnerInvestedMap;
  const postInvestedMap = isSplitQuarter && stepDownDate !== null
    ? investedByPartner(
        partners,
        deals,
        feePayingPartners,
        excuseMode,
        traps.apply_write_down_step_down,
        nextDay(stepDownDate),
        periodEnd,
      )
    : partnerInvestedMap;

  // Offset pool calculation matching Python rounding cadence
  let totalOffsetPoolCents = 0n;
  for (const item of deals) {
    const baseFeeAmt = offsettableAmount(
      item,
      offsetSources,
      traps.include_deferred_fee_interest_in_offset,
    );
    if (baseFeeAmt === null) continue;
    const fundShareCents = ratToCents(mulRat(baseFeeAmt, item.fundOwnershipShare));
    const offsetContribCents = ratToCents(mulRat(centsToRat(fundShareCents), offsetPercentage));
    totalOffsetPoolCents += offsetContribCents;
  }
  if (cmpRat(orgExpenseCap, ZERO) > 0 && cmpRat(orgExpensesItd, orgExpenseCap) > 0) {
    const orgExcessCents = ratToCents(subRat(orgExpensesItd, orgExpenseCap));
    totalOffsetPoolCents += ratToCents(mulRat(centsToRat(orgExcessCents), offsetPercentage));
  }

  const feePayingWeights: Weight[] = partners.map((p) => {
    const exempt = p.feeExempt || (traps.exclude_gp_commitment_from_fee_base && p.isGp);
    return { id: p.partnerId, w: exempt ? ZERO : p.commitment };
  });
  const hasPositiveWeight = cmpRat(totalFeePayingComm, ZERO) > 0;

  const offsetShareMap = allocatePoolOrZeros(
    totalOffsetPoolCents,
    feePayingWeights,
    roundingPolicy,
    hasPositiveWeight,
  );
  const trueUpCents = ratToCents(priorPeriodTrueUp);
  const trueUpMap = allocatePoolOrZeros(
    trueUpCents,
    feePayingWeights,
    roundingPolicy,
    hasPositiveWeight,
  );
  const waiverCents = cmpRat(feeWaiverAmount, ZERO) > 0 ? ratToCents(feeWaiverAmount) : 0n;
  const waiverMap = allocatePoolOrZeros(
    waiverCents,
    feePayingWeights,
    roundingPolicy,
    hasPositiveWeight,
  );

  const fullDc = dayCount(periodStart, periodEnd, dayCountConv);

  let totalGrossCents = 0n;
  let totalDiscountCents = 0n;
  let totalAppliedOffsetCents = 0n;
  let totalCarryOutCents = 0n;
  let totalWaiverCents = 0n;
  let totalTrueUpCents = 0n;
  let totalNetCents = 0n;

  const partnerResults: PartnerFeeResult[] = [];

  for (const p of partners) {
    const exempt = p.feeExempt || (traps.exclude_gp_commitment_from_fee_base && p.isGp);
    if (exempt) {
      const clauseRef = `${lpaVersion} §Fee-Exempt / GP Exclusion`;
      partnerResults.push({
        partnerId: p.partnerId,
        partnerName: p.partnerName,
        exempt: true,
        feeBasisType: "EXEMPT",
        feeBaseAmount: "0.00",
        annualRatePre: formatRat(annualFeeRatePre),
        annualRatePost: formatRat(annualFeeRatePost),
        effectiveRate: "0",
        discountPct: formatRat(p.feeDiscountPct),
        dayCountConvention: dayCountConv,
        dayFraction: formatRat(fullDc.fraction),
        dayFractionDetail: fullDc.detail,
        grossFeeBeforeDiscount: "0.00",
        discountAmount: "0.00",
        grossFee: "0.00",
        priorCarryforwardIn: formatCents(ratToCents(p.priorOffsetCarryforward)),
        currentOffsetShare: "0.00",
        appliedOffset: "0.00",
        carryforwardOut: "0.00",
        waiverApplied: "0.00",
        trueUpAdjustment: "0.00",
        netFee: "0.00",
        feeLineGross: "0.00",
        clauseRef,
        working: [
          {
            outputField: "netFee",
            inputs: {
              fee_exempt: String(p.feeExempt),
              is_gp: String(p.isGp),
              exclude_gp_commitment_from_fee_base: String(traps.exclude_gp_commitment_from_fee_base),
            },
            operation: "exempt_or_gp_excluded",
            result: "0.00",
            clauseRef,
          },
        ],
      });
      continue;
    }

    const preInvestedCents = ratToCents(preInvestedMap.get(p.partnerId) ?? ZERO);
    const postInvestedCents = ratToCents(postInvestedMap.get(p.partnerId) ?? ZERO);
    const partnerInvestedCents = ratToCents(partnerInvestedMap.get(p.partnerId) ?? ZERO);

    const baseRatePre = p.feeRateOverride ?? annualFeeRatePre;
    const baseRatePost = p.feeRateOverride ?? annualFeeRatePost;
    const discountMult = subRat(ONE, p.feeDiscountPct);
    const ratePre = mulRat(baseRatePre, discountMult);
    const ratePost = mulRat(baseRatePost, discountMult);

    let grossBeforeDiscountCents = 0n;
    let grossCents = 0n;
    let basisUsedCents = 0n;
    let rateUsed = ratePre;
    let basisTypeStr = "";
    let clauseRef = "";
    const working: WorkingStep[] = [];

    if (isSplitQuarter && stepDownDate !== null) {
      const f1 = dayCount(periodStart, stepDownDate, dayCountConv);
      const f2 = dayCount(nextDay(stepDownDate), periodEnd, dayCountConv);
      const b1 = preBasis === "COMMITTED_CAPITAL" ? p.commitment : centsToRat(preInvestedCents);
      const b2 = postBasis === "COMMITTED_CAPITAL" ? p.commitment : centsToRat(postInvestedCents);
      const g1Before = ratToCents(mulRat(mulRat(b1, baseRatePre), f1.fraction));
      const g2Before = ratToCents(mulRat(mulRat(b2, baseRatePost), f2.fraction));
      const g1 = ratToCents(mulRat(mulRat(b1, ratePre), f1.fraction));
      const g2 = ratToCents(mulRat(mulRat(b2, ratePost), f2.fraction));
      grossBeforeDiscountCents = g1Before + g2Before;
      grossCents = g1 + g2;
      basisUsedCents = ratToCents(b2);
      rateUsed = ratePost;
      basisTypeStr = `SPLIT (${preBasis} -> ${postBasis})`;
      clauseRef = `${lpaVersion} §Step-Down Proration (${terms.step_down_date ?? ""})`;
      working.push({
        outputField: "grossFeeBeforeDiscount",
        inputs: {
          b1: formatCents(ratToCents(b1)),
          baseRatePre: formatRat(baseRatePre),
          f1: f1.detail,
          b2: formatCents(ratToCents(b2)),
          baseRatePost: formatRat(baseRatePost),
          f2: f2.detail,
        },
        operation: "round_half_up(b1 * baseRatePre * f1) + round_half_up(b2 * baseRatePost * f2)",
        result: formatCents(grossBeforeDiscountCents),
        clauseRef,
      });
      working.push({
        outputField: "grossFee",
        inputs: {
          b1: formatCents(ratToCents(b1)),
          ratePre: formatRat(ratePre),
          f1: f1.detail,
          g1: formatCents(g1),
          b2: formatCents(ratToCents(b2)),
          ratePost: formatRat(ratePost),
          f2: f2.detail,
          g2: formatCents(g2),
        },
        operation: "round_half_up(b1 * ratePre * f1) + round_half_up(b2 * ratePost * f2)",
        result: formatCents(grossCents),
        clauseRef,
      });
    } else if (isPostStepDown) {
      const basisRat =
        postBasis === "COMMITTED_CAPITAL" ? p.commitment : centsToRat(partnerInvestedCents);
      basisUsedCents = ratToCents(basisRat);
      rateUsed = ratePost;
      grossBeforeDiscountCents = ratToCents(mulRat(mulRat(basisRat, baseRatePost), fullDc.fraction));
      grossCents = ratToCents(mulRat(mulRat(basisRat, ratePost), fullDc.fraction));
      basisTypeStr = postBasis;
      clauseRef = `${lpaVersion} §Post-Step-Down (${basisTypeStr})`;
      working.push({
        outputField: "grossFeeBeforeDiscount",
        inputs: {
          basis: formatCents(basisUsedCents),
          baseRatePost: formatRat(baseRatePost),
          dayFraction: fullDc.detail,
        },
        operation: "round_half_up(basis * baseRatePost * dayFraction)",
        result: formatCents(grossBeforeDiscountCents),
        clauseRef,
      });
      working.push({
        outputField: "grossFee",
        inputs: {
          basis: formatCents(basisUsedCents),
          ratePost: formatRat(ratePost),
          dayFraction: fullDc.detail,
        },
        operation: "round_half_up(basis * ratePost * dayFraction)",
        result: formatCents(grossCents),
        clauseRef,
      });
    } else {
      const basisRat =
        preBasis === "COMMITTED_CAPITAL" ? p.commitment : centsToRat(partnerInvestedCents);
      basisUsedCents = ratToCents(basisRat);
      rateUsed = ratePre;
      grossBeforeDiscountCents = ratToCents(mulRat(mulRat(basisRat, baseRatePre), fullDc.fraction));
      grossCents = ratToCents(mulRat(mulRat(basisRat, ratePre), fullDc.fraction));
      basisTypeStr = preBasis;
      clauseRef = `${lpaVersion} §Investment-Period (${basisTypeStr})`;
      working.push({
        outputField: "grossFeeBeforeDiscount",
        inputs: {
          basis: formatCents(basisUsedCents),
          baseRatePre: formatRat(baseRatePre),
          dayFraction: fullDc.detail,
        },
        operation: "round_half_up(basis * baseRatePre * dayFraction)",
        result: formatCents(grossBeforeDiscountCents),
        clauseRef,
      });
      working.push({
        outputField: "grossFee",
        inputs: {
          basis: formatCents(basisUsedCents),
          ratePre: formatRat(ratePre),
          dayFraction: fullDc.detail,
        },
        operation: "round_half_up(basis * ratePre * dayFraction)",
        result: formatCents(grossCents),
        clauseRef,
      });
    }

    const discountCents = grossBeforeDiscountCents - grossCents;
    working.push({
      outputField: "discountAmount",
      inputs: {
        grossFeeBeforeDiscount: formatCents(grossBeforeDiscountCents),
        grossFee: formatCents(grossCents),
        feeDiscountPct: formatRat(p.feeDiscountPct),
      },
      operation: "grossFeeBeforeDiscount - grossFee",
      result: formatCents(discountCents),
      clauseRef: `${lpaVersion} §Side-Letter-Discount`,
    });

    const currShareCents = offsetShareMap.get(p.partnerId) ?? 0n;
    const priorCarryCents = ratToCents(p.priorOffsetCarryforward);
    const availOffsetCents = currShareCents + priorCarryCents;
    const appliedOffsetCents = grossCents < availOffsetCents ? grossCents : availOffsetCents;
    const excessOffsetCents = availOffsetCents - appliedOffsetCents;
    const carryOutCents = traps.carry_forward_excess_offsets_per_lp
      ? excessOffsetCents > 0n
        ? excessOffsetCents
        : 0n
      : 0n;
    const partnerTrueUpCents = trueUpMap.get(p.partnerId) ?? 0n;
    const afterOffsetCents = grossCents - appliedOffsetCents;
    const partnerWaiverCap = waiverMap.get(p.partnerId) ?? 0n;
    const waiverAppliedCents =
      afterOffsetCents < partnerWaiverCap ? afterOffsetCents : partnerWaiverCap;
    const rawNetCents = grossCents - appliedOffsetCents - waiverAppliedCents + partnerTrueUpCents;
    const netCents = rawNetCents > 0n ? rawNetCents : 0n;
    const feeLineGrossCents = netCents + appliedOffsetCents;

    working.push(
      {
        outputField: "currentOffsetShare",
        inputs: {
          offsetPool: formatCents(totalOffsetPoolCents),
          commitment: formatCents(ratToCents(p.commitment)),
          roundingPolicy,
        },
        operation: "allocate(offsetPool, feePayingCommitments, roundingPolicy)",
        result: formatCents(currShareCents),
        clauseRef: `${lpaVersion} §Fee-Offset`,
      },
      {
        outputField: "priorCarryforwardIn",
        inputs: { prior_offset_carryforward: formatCents(priorCarryCents) },
        operation: "round_half_up(prior_offset_carryforward)",
        result: formatCents(priorCarryCents),
        clauseRef: `${lpaVersion} §Offset-Carryforward`,
      },
      {
        outputField: "appliedOffset",
        inputs: {
          grossFee: formatCents(grossCents),
          currentOffsetShare: formatCents(currShareCents),
          priorCarryforwardIn: formatCents(priorCarryCents),
        },
        operation: "min(grossFee, currentOffsetShare + priorCarryforwardIn)",
        result: formatCents(appliedOffsetCents),
        clauseRef: `${lpaVersion} §Fee-Offset`,
      },
      {
        outputField: "carryforwardOut",
        inputs: {
          availableOffset: formatCents(availOffsetCents),
          appliedOffset: formatCents(appliedOffsetCents),
          carry_forward_excess_offsets_per_lp: String(traps.carry_forward_excess_offsets_per_lp),
        },
        operation: traps.carry_forward_excess_offsets_per_lp
          ? "max(availableOffset - appliedOffset, 0)"
          : "0 (carry-forward disabled)",
        result: formatCents(carryOutCents),
        clauseRef: `${lpaVersion} §Offset-Carryforward`,
      },
      {
        outputField: "waiverApplied",
        inputs: {
          afterOffset: formatCents(afterOffsetCents),
          waiverShare: formatCents(partnerWaiverCap),
        },
        operation: "min(grossFee - appliedOffset, waiverShare)",
        result: formatCents(waiverAppliedCents),
        clauseRef: `${lpaVersion} §Fee-Waiver`,
      },
      {
        outputField: "trueUpAdjustment",
        inputs: {
          prior_period_true_up: formatCents(trueUpCents),
          roundingPolicy,
        },
        operation: "allocate(prior_period_true_up, feePayingCommitments, roundingPolicy)",
        result: formatCents(partnerTrueUpCents),
        clauseRef: `${lpaVersion} §True-Up`,
      },
      {
        outputField: "netFee",
        inputs: {
          grossFee: formatCents(grossCents),
          appliedOffset: formatCents(appliedOffsetCents),
          waiverApplied: formatCents(waiverAppliedCents),
          trueUpAdjustment: formatCents(partnerTrueUpCents),
        },
        operation: "max(grossFee - appliedOffset - waiverApplied + trueUpAdjustment, 0)",
        result: formatCents(netCents),
        clauseRef,
      },
      {
        outputField: "feeLineGross",
        inputs: {
          netFee: formatCents(netCents),
          appliedOffset: formatCents(appliedOffsetCents),
        },
        operation: "netFee + appliedOffset",
        result: formatCents(feeLineGrossCents),
        clauseRef,
      },
    );

    totalGrossCents += grossCents;
    totalDiscountCents += discountCents;
    totalAppliedOffsetCents += appliedOffsetCents;
    totalCarryOutCents += carryOutCents;
    totalWaiverCents += waiverAppliedCents;
    totalTrueUpCents += partnerTrueUpCents;
    totalNetCents += netCents;

    partnerResults.push({
      partnerId: p.partnerId,
      partnerName: p.partnerName,
      exempt: false,
      feeBasisType: basisTypeStr,
      feeBaseAmount: formatCents(basisUsedCents),
      annualRatePre: formatRat(baseRatePre),
      annualRatePost: formatRat(baseRatePost),
      effectiveRate: formatRat(rateUsed),
      discountPct: formatRat(p.feeDiscountPct),
      dayCountConvention: dayCountConv,
      dayFraction: formatRat(fullDc.fraction),
      dayFractionDetail: fullDc.detail,
      grossFeeBeforeDiscount: formatCents(grossBeforeDiscountCents),
      discountAmount: formatCents(discountCents),
      grossFee: formatCents(grossCents),
      priorCarryforwardIn: formatCents(priorCarryCents),
      currentOffsetShare: formatCents(currShareCents),
      appliedOffset: formatCents(appliedOffsetCents),
      carryforwardOut: formatCents(carryOutCents),
      waiverApplied: formatCents(waiverAppliedCents),
      trueUpAdjustment: formatCents(partnerTrueUpCents),
      netFee: formatCents(netCents),
      feeLineGross: formatCents(feeLineGrossCents),
      clauseRef,
      working,
    });
  }

  return {
    status: notModelled.length > 0 ? "NOT_MODELLED" : "OK",
    fundId: terms.fund_id,
    fundName: terms.fund_name,
    periodLabel: terms.period_label,
    periodStart: terms.period_start,
    periodEnd: terms.period_end,
    currency,
    offsetPool: formatCents(totalOffsetPoolCents),
    totalGrossFee: formatCents(totalGrossCents),
    totalDiscount: formatCents(totalDiscountCents),
    totalAppliedOffset: formatCents(totalAppliedOffsetCents),
    totalCarryforwardOut: formatCents(totalCarryOutCents),
    totalWaiverApplied: formatCents(totalWaiverCents),
    totalTrueUp: formatCents(totalTrueUpCents),
    totalNetFee: formatCents(totalNetCents),
    notModelled,
    partners: partnerResults,
  };
}

/**
 * Pure period fee calculation. Stops with `status: "NOT_MODELLED"` when any
 * unsupported setting is present, naming every offending field in `notModelled`.
 */
export function computePeriodFees(terms: FeeTermSheetInput): PeriodFeeResult {
  return computeInternal(terms, true);
}

/**
 * Computes partner figures even when `notModelled` warnings are present, so the
 * differential crosscheck CLI can verify arithmetic parity with Python's
 * `_compute_partner_fee_and_offset_pool` alongside explicit `notModelled` flags.
 */
export function computePeriodFeesForComparison(terms: FeeTermSheetInput): PeriodFeeResult {
  return computeInternal(terms, false);
}
