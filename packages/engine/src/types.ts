/**
 * TypeScript schema types mirroring Python `FeeTermSheet` and `NoticeLineItem`
 * (`model_dump_json()` output). Money, rates, and fractions are decimal strings.
 * Zero runtime dependencies, zero floating point, zero Node/Bun built-ins.
 */

export type FeeBasisType =
  | "COMMITTED_CAPITAL"
  | "INVESTED_CAPITAL"
  | "NET_INVESTED_CAPITAL"
  | "NAV";

export type StepDownTrigger =
  | "NONE"
  | "INVESTMENT_PERIOD_END"
  | "COMMITMENT_EXPIRY_DATE"
  | "SUCCESSOR_FUND_CLOSE";

export type DayCountConvention =
  | "ACT/365"
  | "ACT/360"
  | "ACT/ACT"
  | "30/360"
  | "QUARTERLY_1_4";

export type BasisLevel = "SECURITY_LEVEL" | "PORTFOLIO_COMPANY_LEVEL";

export type OffsetDuplicationRule =
  | "PER_FUND_PRO_RATA"
  | "NO_DUPLICATION_ACROSS_FUNDS";

export type RoundingPolicy =
  | "ROUND_HALF_UP_CENTS"
  | "LARGEST_REMAINDER_FUND_ALLOC";

export type VerificationPerspective = "GP_PRE_RELEASE" | "LP_ONLY";

export type ExcuseAllocationMode =
  | "REDUCE_DEAL_BASIS"
  | "REALLOCATE_PARTICIPATING";

export type BillingTiming = "IN_ADVANCE" | "IN_ARREARS";

/** How the agreement charges a period that contains a step-down. */
export type StepDownPeriodRule =
  | "SPLIT_BY_DAYS"
  | "OPENING_WHOLE_PERIOD"
  | "OTHER"
  | "NOT_SURE";

export type PortfolioFeeType =
  | "TRANSACTION"
  | "MONITORING"
  | "DEFERRED_INTEREST"
  | "DIRECTORS_FEE"
  | "BREAKUP_FEE"
  | "ORG_EXPENSE_EXCESS"
  | "PLACEMENT_AGENT_FEE"
  | "OTHER";

export type PortfolioEventType = "ACQUISITION" | "REALIZATION" | "WRITEDOWN";

export type FeeLineBasis = "NET" | "GROSS";

export type ItemCategory =
  | "MANAGEMENT_FEE"
  | "FEE_OFFSET"
  | "CAPITAL_CALL"
  | "DISTRIBUTION"
  | "RECALLABLE_DISTRIBUTION"
  | "EQUALIZATION_PRINCIPAL"
  | "EQUALIZATION_INTEREST";

export interface PartnerFeeOverrideInput {
  partner_id: string;
  partner_name?: string;
  commitment_usd: string | number;
  is_gp?: boolean;
  fee_exempt?: boolean;
  fee_discount_pct?: string | number;
  fee_rate_override?: string | number | null;
  excused_deal_ids?: readonly string[];
  prior_offset_carryforward?: string | number;
  itd_contributions?: string | number;
  itd_recallable_distributions?: string | number;
  close_round?: number;
  close_date?: string | null;
}

export interface PortfolioCompanyFeeInput {
  item_id: string;
  portfolio_company: string;
  deal_id?: string;
  security_id?: string;
  fee_type: PortfolioFeeType;
  gross_amount: string | number;
  fund_ownership_share?: string | number;
  deferred_interest_amount?: string | number;
  affiliated_fund_count?: number;
  write_down_amount?: string | number;
  permanent_impairment_flag?: boolean;
  lpa_basis_amount?: string | number;
  effective_date?: string | null;
  event_type?: PortfolioEventType | null;
  /** Purchase date of an investment whose event is a sale or a write-down. */
  acquired_date?: string | null;
}

export interface AdversarialTrapChecksInput {
  include_deferred_fee_interest_in_offset?: boolean;
  prevent_cross_fund_offset_duplication?: boolean;
  enforce_security_level_basis?: boolean;
  apply_write_down_step_down?: boolean;
  carry_forward_excess_offsets_per_lp?: boolean;
  exclude_gp_commitment_from_fee_base?: boolean;
}

export interface CustomRuleDefinitionInput {
  rule_id: string;
  description?: string;
  target_field: string;
  ast?: unknown;
  boundary_tests?: readonly unknown[];
  approved_by?: string | null;
  approved_at_iso?: string | null;
}

export interface FeeTermSheetInput {
  fund_id: string;
  fund_name: string;
  lpa_version?: string;
  currency?: string;
  billing_timing?: BillingTiming;
  perspective?: VerificationPerspective;
  period_label: string;
  period_start: string;
  period_end: string;
  fee_basis_pre_step_down?: FeeBasisType;
  fee_basis_post_step_down?: FeeBasisType;
  annual_fee_rate_pre?: string | number;
  annual_fee_rate_post?: string | number;
  step_down_trigger?: StepDownTrigger;
  step_down_date?: string | null;
  /** How the agreement charges a period that contains a step-down. */
  step_down_period_rule?: StepDownPeriodRule | null;
  day_count?: DayCountConvention;
  basis_level?: BasisLevel;
  excuse_allocation_mode?: ExcuseAllocationMode;
  offset_percentage?: string | number;
  offset_sources?: readonly string[];
  offset_duplication_rule?: OffsetDuplicationRule;
  fee_line_basis?: FeeLineBasis | null;
  rounding_policy?: RoundingPolicy;
  rounding_tolerance_per_lp?: string | number;
  rounding_tolerance_fund?: string | number;
  prior_period_true_up?: string | number;
  fee_waiver_amount?: string | number;
  org_expenses_itd?: string | number;
  org_expense_cap?: string | number;
  equalization_interest_rate?: string | number;
  initial_close_date?: string | null;
  prior_called_pct?: string | number;
  amendment_count_known?: number;
  side_letters_provided_count?: number;
  mfn_clauses_unmodeled?: boolean;
  unmodeled_clauses?: readonly string[];
  partners?: readonly PartnerFeeOverrideInput[];
  portfolio_fee_items?: readonly PortfolioCompanyFeeInput[];
  traps?: AdversarialTrapChecksInput;
  custom_rules?: readonly CustomRuleDefinitionInput[];
}

export interface NoticeLineItemInput {
  item_id: string;
  partner_id: string;
  partner_name?: string;
  category: ItemCategory;
  reported_amount: string | number;
  deal_id?: string;
  description?: string;
  source_ref?: Record<string, unknown> | null;
}

export interface NotModelledIssue {
  field: string;
  value: string;
  reason: string;
}

export interface WorkingStep {
  outputField:
    | "grossFeeBeforeDiscount"
    | "discountAmount"
    | "grossFee"
    | "currentOffsetShare"
    | "priorCarryforwardIn"
    | "appliedOffset"
    | "carryforwardOut"
    | "waiverApplied"
    | "trueUpAdjustment"
    | "netFee"
    | "feeLineGross";
  inputs: Record<string, string>;
  operation: string;
  result: string;
  clauseRef: string;
}

export interface PartnerFeeResult {
  partnerId: string;
  partnerName: string;
  exempt: boolean;
  feeBasisType: string;
  feeBaseAmount: string;
  annualRatePre: string;
  annualRatePost: string;
  effectiveRate: string;
  discountPct: string;
  dayCountConvention: string;
  dayFraction: string;
  dayFractionDetail: string;
  grossFeeBeforeDiscount: string;
  discountAmount: string;
  grossFee: string;
  priorCarryforwardIn: string;
  currentOffsetShare: string;
  appliedOffset: string;
  carryforwardOut: string;
  waiverApplied: string;
  trueUpAdjustment: string;
  netFee: string;
  feeLineGross: string;
  clauseRef: string;
  working: WorkingStep[];
}

export interface PeriodFeeResult {
  status: "OK" | "NOT_MODELLED";
  fundId: string;
  fundName: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  offsetPool: string;
  totalGrossFee: string;
  totalDiscount: string;
  totalAppliedOffset: string;
  totalCarryforwardOut: string;
  totalWaiverApplied: string;
  totalTrueUp: string;
  totalNetFee: string;
  notModelled: NotModelledIssue[];
  partners: PartnerFeeResult[];
}
