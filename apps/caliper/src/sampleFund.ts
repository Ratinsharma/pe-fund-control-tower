/**
 * Invented sample fund featuring the known Q3 2026 mid-quarter step-down answer:
 *   $100m commitment, $60m invested, Q3 2026, 365-day year:
 *   2% on commitment to 15 August, then 1.5% on invested cost.
 *   Billed $504,109.59 | Correct $365,479.45 | Difference $138,630.14.
 */

import type { FeeTermSheetInput, NoticeLineItemInput } from "@caliper/engine";
import { EMPTY_FACTS, type PeriodFacts } from "./facts.ts";
import type { TermSourceRef } from "./ledger.ts";

export const SAMPLE_TERMS: FeeTermSheetInput = {
  fund_id: "NORTHSTAR-IV",
  fund_name: "Northstar Buyout IV (Invented Sample)",
  lpa_version: "LPA-2024",
  currency: "USD",
  billing_timing: "IN_ARREARS",
  perspective: "GP_PRE_RELEASE",
  period_label: "Q3 2026",
  period_start: "2026-07-01",
  period_end: "2026-09-30",
  fee_basis_pre_step_down: "COMMITTED_CAPITAL",
  fee_basis_post_step_down: "INVESTED_CAPITAL",
  annual_fee_rate_pre: "0.02",
  annual_fee_rate_post: "0.015",
  step_down_trigger: "INVESTMENT_PERIOD_END",
  step_down_date: "2026-08-15",
  day_count: "ACT/365",
  basis_level: "SECURITY_LEVEL",
  excuse_allocation_mode: "REDUCE_DEAL_BASIS",
  offset_duplication_rule: "NO_DUPLICATION_ACROSS_FUNDS",
  fee_line_basis: "NET",
  rounding_policy: "LARGEST_REMAINDER_FUND_ALLOC",
  rounding_tolerance_per_lp: "0.05",
  rounding_tolerance_fund: "0.50",
  partners: [
    {
      partner_id: "LP-02",
      partner_name: "Harbor State Pension (Invented)",
      commitment_usd: "100000000.00",
    },
  ],
  portfolio_fee_items: [],
};

export const SAMPLE_FACTS: PeriodFacts = {
  ...EMPTY_FACTS,
  billingTiming: "IN_ARREARS",
  offsetAnswer: "NO",
  investedTiming: "DAILY",
  waiverAnswer: "NO",
  lateInvestorAnswer: "NO",
  costScope: "ENTERED_INVESTORS",
  investments: [
    {
      company: "Meridian Industrial (Invented)",
      security: "Series A shares",
      purchaseDate: "2024-03-01",
      cost: "60000000.00",
      soldCost: "",
      soldDate: "",
      writtenDown: "",
      writtenDownDate: "",
      document: "Schedule of investments 30 Jun 2026",
      page: "3",
    },
  ],
};

export const SAMPLE_BILL: NoticeLineItemInput[] = [
  {
    item_id: "BILL-LP02",
    partner_id: "LP-02",
    partner_name: "Harbor State Pension (Invented)",
    category: "MANAGEMENT_FEE",
    reported_amount: "504109.59",
    description: "Q3 2026 quarterly management fee",
  },
];

export const SAMPLE_SOURCES: Record<string, TermSourceRef> = {
  period_start: { document: "Q3 2026 Admin Fee Notice", page: "1", confirmed: true, confirmedBy: "Sample Reviewer" },
  period_end: { document: "Q3 2026 Admin Fee Notice", page: "1", confirmed: true, confirmedBy: "Sample Reviewer" },
  fee_basis_pre_step_down: { document: "Northstar IV LPA", page: "42", confirmed: true, confirmedBy: "Sample Reviewer" },
  fee_basis_post_step_down: { document: "Northstar IV LPA", page: "43", confirmed: true, confirmedBy: "Sample Reviewer" },
  annual_fee_rate_pre: { document: "Northstar IV LPA", page: "42", confirmed: true, confirmedBy: "Sample Reviewer" },
  annual_fee_rate_post: { document: "Northstar IV LPA", page: "43", confirmed: true, confirmedBy: "Sample Reviewer" },
  step_down_date: { document: "Investment Period End Notice", page: "2", confirmed: true, confirmedBy: "Sample Reviewer" },
  step_down_trigger: { document: "Northstar IV LPA", page: "43", confirmed: true, confirmedBy: "Sample Reviewer" },
  offset_rule: { document: "Northstar IV LPA", page: "47", confirmed: true, confirmedBy: "Sample Reviewer" },
  day_count: { document: "Northstar IV LPA", page: "44", confirmed: true, confirmedBy: "Sample Reviewer" },
  currency: { document: "Northstar IV LPA", page: "12", confirmed: true, confirmedBy: "Sample Reviewer" },
};
