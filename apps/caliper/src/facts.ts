/**
 * What the period needs besides the fee terms: the investments the fee is
 * charged on, and the portfolio-company income that reduces it.
 *
 * Anything missing is a problem to show, never a zero to calculate with.
 */

import {
  addRat,
  cmpRat,
  cmpYmd,
  divRat,
  formatCents,
  mulRat,
  parseDecimal,
  parseYmd,
  quarterBounds,
  ratToCents,
  subRat,
  ZERO,
  type FeeTermSheetInput,
  type PortfolioCompanyFeeInput,
  type PortfolioFeeType,
  type Rat,
} from "@caliper/engine";

export interface InvestmentRow {
  company: string;
  security: string;
  purchaseDate: string;
  cost: string;
  /** Cost of the part that was sold, not the sale price. */
  soldCost: string;
  soldDate: string;
  writtenDown: string;
  writtenDownDate: string;
  document: string;
  page: string;
}

export interface CompanyFeeRow {
  /** The date from which the agreement gives investors credit for this income. */
  creditDate: string;
  company: string;
  feeType: PortfolioFeeType;
  amount: string;
  document: string;
  page: string;
}

export type OffsetAnswer = "" | "YES" | "NO" | "NOT_SURE";
export type InvestedTimingAnswer = "" | "DAILY" | "FIRST_DAY" | "NOT_SURE";
export type YesNoNotSure = "" | "YES" | "NO" | "NOT_SURE";
/** Whether entered investment costs are the whole fund's or only entered investors' share. */
export type CostScope = "" | "FUND_TOTAL" | "ENTERED_INVESTORS" | "NOT_SURE";

export interface PeriodFacts {
  offsetAnswer: OffsetAnswer;
  /** The user states that no portfolio-company income falls in this period. */
  noIncomeThisPeriod: boolean;
  /** Whether the costs entered include the share of investors who pay no fee. */
  costIncludesNonPaying: "" | "YES" | "NO";
  /** Optional for saved files from before this question existed; unanswered blocks invested-capital verdicts. */
  costScope?: CostScope;
  /** Whole-fund commitments, required to scale fund-total costs to entered investors. */
  fundTotalCommitments?: string;
  /** Part 1a: whether mid-period buys/sales/write-downs change this period's fee. */
  investedTiming: InvestedTimingAnswer;
  /** Part 1b: whether the manager waived any of this period's fee. */
  waiverAnswer: YesNoNotSure;
  waiverAmount: string;
  waiverDocument: string;
  waiverPage: string;
  waiverSharedByCommitment: YesNoNotSure;
  /** Part 1c: whether the bill includes late-investor catch-up charges. */
  lateInvestorAnswer: YesNoNotSure;
  /** Part 3: whether the agreement changed since the last period (optional on first period). */
  agreementChanged?: YesNoNotSure;
  investments: InvestmentRow[];
  companyFees: CompanyFeeRow[];
}

export const EMPTY_FACTS: PeriodFacts = {
  offsetAnswer: "",
  noIncomeThisPeriod: false,
  costIncludesNonPaying: "",
  costScope: "",
  fundTotalCommitments: "",
  investedTiming: "",
  waiverAnswer: "",
  waiverAmount: "",
  waiverDocument: "",
  waiverPage: "",
  waiverSharedByCommitment: "",
  lateInvestorAnswer: "",
  investments: [],
  companyFees: [],
};

export const FEE_TYPE_LABELS: Record<PortfolioFeeType, string> = {
  TRANSACTION: "Transaction fee",
  MONITORING: "Monitoring fee",
  DIRECTORS_FEE: "Directors' fee",
  BREAKUP_FEE: "Break-up fee",
  DEFERRED_INTEREST: "Interest on deferred fees",
  PLACEMENT_AGENT_FEE: "Placement agent fee",
  ORG_EXPENSE_EXCESS: "Organisation costs above the cap",
  OTHER: "Other (gives no credit)",
};

export interface Problem {
  id: string;
  message: string;
}

function money(raw: string): Rat | null {
  return parseDecimal(raw.trim());
}

function isPositive(raw: string): boolean {
  const r = money(raw);
  return r !== null && cmpRat(r, ZERO) > 0;
}

/** Returns what is wrong with the row, or null. Shared by the form and the file import. */
export function investmentError(row: InvestmentRow): string | null {
  if (!row.company.trim()) return "Company is missing.";
  if (!row.purchaseDate.trim()) return "Purchase date is missing.";
  const bought = parseYmd(row.purchaseDate);
  if (!bought) return `Purchase date "${row.purchaseDate}" must be a real date written YYYY-MM-DD.`;
  const cost = money(row.cost);
  if (!cost || cmpRat(cost, ZERO) <= 0) return `Cost "${row.cost}" must be an amount above zero.`;
  let reduced = ZERO;
  for (const [label, amountText, dateText] of [
    ["sold", row.soldCost, row.soldDate],
    ["written down", row.writtenDown, row.writtenDownDate],
  ] as const) {
    const amount = amountText.trim() ? money(amountText) : ZERO;
    if (!amount || cmpRat(amount, ZERO) < 0) return `Amount ${label} "${amountText}" is not a valid amount.`;
    if (cmpRat(amount, ZERO) === 0) {
      if (dateText.trim()) return `A date ${label} is given without an amount.`;
      continue;
    }
    const when = parseYmd(dateText);
    if (!when) return `The amount ${label} needs a real date written YYYY-MM-DD.`;
    if (cmpYmd(when, bought) < 0) return `The date ${label} is before the purchase date.`;
    reduced = addRat(reduced, amount);
  }
  if (cmpRat(reduced, cost) > 0) return "Cost sold plus written down is more than the cost.";
  if (!row.document.trim() || !row.page.trim()) return "Document name and page are required.";
  return null;
}

export function companyFeeError(row: CompanyFeeRow): string | null {
  if (!parseYmd(row.creditDate)) return `Date "${row.creditDate}" must be a real date written YYYY-MM-DD.`;
  if (!row.company.trim()) return "Company is missing.";
  if (!Object.hasOwn(FEE_TYPE_LABELS, row.feeType)) return `Unknown type "${row.feeType}".`;
  if (!isPositive(row.amount)) return `Amount "${row.amount}" must be above zero.`;
  if (!row.document.trim() || !row.page.trim()) return "Document name and page are required.";
  return null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The label always comes from the dates, so it cannot name the wrong quarter. */
export function periodLabel(start: string, end: string): string {
  const s = parseYmd(start);
  const e = parseYmd(end);
  if (!s || !e || cmpYmd(e, s) < 0) return "Period dates not valid";
  const q = quarterBounds(s);
  if (cmpYmd(q.start, s) === 0 && cmpYmd(q.end, e) === 0) return `Q${Math.ceil(s.m / 3)} ${s.y}`;
  return `${s.d} ${MONTHS[s.m - 1]} ${s.y} to ${e.d} ${MONTHS[e.m - 1]} ${e.y}`;
}

/** True when some day of this period is charged on invested capital. */
export function usesInvestedCapital(terms: FeeTermSheetInput): boolean {
  const start = parseYmd(terms.period_start);
  const end = parseYmd(terms.period_end);
  const stepDown = terms.step_down_date ? parseYmd(terms.step_down_date) : null;
  const dated = terms.step_down_trigger !== "NONE" && stepDown !== null;
  const allPost = dated && start !== null && cmpYmd(start, stepDown) > 0;
  const somePost = dated && end !== null && cmpYmd(stepDown, end) < 0;
  return (
    (!allPost && terms.fee_basis_pre_step_down === "INVESTED_CAPITAL") ||
    (somePost && terms.fee_basis_post_step_down === "INVESTED_CAPITAL")
  );
}

function inPeriod(date: string, terms: FeeTermSheetInput): boolean {
  const d = parseYmd(date);
  const s = parseYmd(terms.period_start);
  const e = parseYmd(terms.period_end);
  return d !== null && s !== null && e !== null && cmpYmd(d, s) >= 0 && cmpYmd(d, e) <= 0;
}

export function feesInPeriod(terms: FeeTermSheetInput, facts: PeriodFacts): CompanyFeeRow[] {
  return facts.companyFees.filter((f) => inPeriod(f.creditDate, terms));
}

/** Share of commitments held by investors who pay the fee. Null when it is all of them. */
function payingShare(terms: FeeTermSheetInput): Rat | null {
  let all = ZERO;
  let paying = ZERO;
  for (const p of terms.partners ?? []) {
    const c = parseDecimal(String(p.commitment_usd)) ?? ZERO;
    all = addRat(all, c);
    if (!p.fee_exempt && !p.is_gp) paying = addRat(paying, c);
  }
  return cmpRat(all, ZERO) > 0 && cmpRat(all, paying) !== 0 ? divRat(paying, all) : null;
}

export function hasNonPayingInvestors(terms: FeeTermSheetInput): boolean {
  return payingShare(terms) !== null;
}

/** A sale or write-down after the cutoff date does not touch this period's fee. */
function reductionByCutoff(amount: string, date: string, cutoffDate: string): Rat {
  const when = parseYmd(date);
  const cutoff = parseYmd(cutoffDate);
  if (!when || !cutoff || cmpYmd(when, cutoff) > 0) return ZERO;
  return money(amount) ?? ZERO;
}

function stepDownIntoInvestedMidPeriod(terms: FeeTermSheetInput): boolean {
  const start = parseYmd(terms.period_start);
  const end = parseYmd(terms.period_end);
  const stepDown = terms.step_down_date ? parseYmd(terms.step_down_date) : null;
  return (
    terms.step_down_trigger !== "NONE" &&
    start !== null &&
    end !== null &&
    stepDown !== null &&
    cmpYmd(start, stepDown) <= 0 &&
    cmpYmd(stepDown, end) < 0 &&
    terms.fee_basis_post_step_down === "INVESTED_CAPITAL"
  );
}

function investmentItems(
  row: InvestmentRow,
  index: number,
  scale: Rat | null,
  terms: FeeTermSheetInput,
  firstDayOnly: boolean,
): PortfolioCompanyFeeInput[] {
  const amount = (r: Rat) => formatCents(ratToCents(scale ? mulRat(r, scale) : r));
  const cutoffDate = firstDayOnly ? terms.period_start : terms.period_end;
  if (firstDayOnly) {
    const bought = parseYmd(row.purchaseDate);
    const start = parseYmd(terms.period_start);
    if (!bought || !start || cmpYmd(bought, start) > 0) return [];
  }
  const cost = money(row.cost) ?? ZERO;
  const sold = reductionByCutoff(row.soldCost, row.soldDate, cutoffDate);
  const writtenDown = reductionByCutoff(row.writtenDown, row.writtenDownDate, cutoffDate);
  const base = {
    portfolio_company: row.company.trim(),
    deal_id: row.security.trim() || row.company.trim(),
    security_id: row.security.trim(),
    fee_type: "OTHER" as const,
    gross_amount: "0",
  };
  const items: PortfolioCompanyFeeInput[] = [];
  const kept = subRat(cost, sold);
  if (firstDayOnly) {
    const netBasis = subRat(kept, writtenDown);
    if (cmpRat(netBasis, ZERO) > 0) {
      items.push({
        ...base,
        item_id: `INV-${index + 1}`,
        lpa_basis_amount: amount(netBasis),
        effective_date: terms.period_start,
        event_type: "ACQUISITION",
      });
    }
    return items;
  }
  if (cmpRat(sold, ZERO) > 0) {
    items.push({
      ...base,
      item_id: `INV-${index + 1}-SOLD`,
      lpa_basis_amount: amount(sold),
      effective_date: row.soldDate,
      event_type: "REALIZATION",
      acquired_date: row.purchaseDate,
    });
  }
  if (cmpRat(kept, ZERO) > 0) {
    items.push({
      ...base,
      item_id: `INV-${index + 1}`,
      lpa_basis_amount: amount(kept),
      ...(cmpRat(writtenDown, ZERO) > 0
        ? {
            write_down_amount: amount(writtenDown),
            effective_date: row.writtenDownDate,
            event_type: "WRITEDOWN" as const,
            acquired_date: row.purchaseDate,
          }
        : { effective_date: row.purchaseDate, event_type: "ACQUISITION" as const }),
    });
  }
  return items;
}

export interface PreparedPeriod {
  /** Terms with the investments and credits filled in, ready to calculate. */
  terms: FeeTermSheetInput;
  /** Anything here means the fee is not known and no result may be shown. */
  problems: Problem[];
}

export function preparePeriod(terms: FeeTermSheetInput, facts: PeriodFacts): PreparedPeriod {
  const problems: Problem[] = [];
  const add = (id: string, message: string) => problems.push({ id, message });

  if ((terms.partners ?? []).length === 0) add("investors", "No investors are entered.");
  if (terms.step_down_trigger !== "NONE" && !terms.step_down_date) {
    add("step_down_date", "The agreement has a step-down, but its date is missing.");
  }
  for (const [key, label] of [
    ["annual_fee_rate_pre", "Annual rate"],
    ["annual_fee_rate_post", "Annual rate after the step-down"],
  ] as const) {
    if (key === "annual_fee_rate_post" && terms.step_down_trigger === "NONE") continue;
    const rate = parseDecimal(String(terms[key] ?? "").trim());
    if (rate === null) add(key, `${label} is missing or is not a number.`);
    else if (cmpRat(rate, ZERO) < 0 || cmpRat(rate, parseDecimal("0.1")!) > 0) {
      add(key, `${label} is above 10% a year or below zero. Enter 2% as 0.02.`);
    }
  }

  const items: PortfolioCompanyFeeInput[] = [];
  if (usesInvestedCapital(terms)) {
    if (facts.investedTiming === "") {
      add(
        "invested_timing",
        "Not answered: if an investment is bought, sold or written down during the period, does this period's fee change?",
      );
    } else if (facts.investedTiming === "NOT_SURE") {
      add(
        "invested_timing",
        "Not known: you are not sure how mid-period purchases, sales or write-downs affect this period's fee.",
      );
    } else if (facts.investedTiming === "FIRST_DAY" && stepDownIntoInvestedMidPeriod(terms)) {
      add(
        "invested_timing",
        "Not supported: a step-down inside the period moves the fee onto invested capital, so the agreement could mean the first day or the step-down date.",
      );
    }
    const firstDayOnly = facts.investedTiming === "FIRST_DAY";
    if (facts.investments.length === 0) {
      add("invested_capital", "Not known: invested capital is missing. This period's fee is charged on it.");
    }
    const share = payingShare(terms);
    if (share && facts.investments.length > 0 && facts.costIncludesNonPaying === "") {
      add(
        "cost_scope",
        "Some investors pay no fee. Say whether the investment costs include their share.",
      );
    }
    // LP-share guard: fund-level costs entered for a small LP must never
    // silently become that LP's fee basis.
    const enteredCommitments = (terms.partners ?? []).reduce(
      (sum, partner) => addRat(sum, parseDecimal(String(partner.commitment_usd)) ?? ZERO),
      ZERO,
    );
    let fundScale: Rat | null = null;
    if (facts.investments.length > 0) {
      if (!facts.costScope) {
        add(
          "cost_share_scope",
          "Not answered: are these costs the whole fund's, or only the entered investors' share?",
        );
      } else if (facts.costScope === "NOT_SURE") {
        add(
          "cost_share_scope",
          "Not known: you are not sure whether these costs are the whole fund's or only the entered investors' share. No verdict can be shown until this is known.",
        );
      } else if (facts.costScope === "FUND_TOTAL") {
        const fundTotal = money(facts.fundTotalCommitments ?? "");
        if (!fundTotal || cmpRat(fundTotal, ZERO) <= 0) {
          add("fund_total_commitments", "Enter the whole fund's total commitments so fund-level costs can be scaled to the entered investors.");
        } else if (cmpRat(fundTotal, enteredCommitments) < 0) {
          add("fund_total_commitments", "The whole fund's total commitments cannot be less than the entered investors' commitments.");
        } else {
          fundScale = divRat(enteredCommitments, fundTotal);
        }
      }
      // Hard guard regardless of the answer: net cost (after scaling fund
      // totals to entered investors) above entered commitments is the
      // classic fund-vs-share mix-up.
      let netCost = ZERO;
      for (const row of facts.investments) {
        if (investmentError(row)) continue;
        const net = subRat(subRat(money(row.cost) ?? ZERO, money(row.soldCost) ?? ZERO), money(row.writtenDown) ?? ZERO);
        netCost = addRat(netCost, fundScale ? mulRat(net, fundScale) : net);
      }
      if (cmpRat(enteredCommitments, ZERO) > 0 && cmpRat(netCost, enteredCommitments) > 0) {
        add(
          "cost_exceeds_commitments",
          "The net investment cost entered is more than the entered investors' total commitments. This usually means whole-fund costs were entered for only some investors. Say the costs are the whole fund's and enter total fund commitments, or enter only the entered investors' share. No verdict is shown.",
        );
      }
    }
    // Engine allocates invested basis pro-rata by total commitments, so
    // costs including non-paying shares need no scaling; costs entered for
    // paying investors only are grossed up to the whole-fund figure.
    const payingScale =
      facts.costIncludesNonPaying === "NO" && share ? divRat(parseDecimal("1")!, share) : null;
    const scale = fundScale && payingScale ? mulRat(fundScale, payingScale) : (fundScale ?? payingScale);
    facts.investments.forEach((row, i) => {
      const error = investmentError(row);
      if (error) {
        add(`investment-${i}`, `Investment ${i + 1} (${row.company || "no name"}): ${error}`);
        return;
      }
      items.push(...investmentItems(row, i, scale, terms, firstDayOnly));
    });
  }

  let feeWaiverAmount = "0";
  if (facts.waiverAnswer === "") {
    add("waiver", "Not answered: did the manager waive any of this period's fee?");
  } else if (facts.waiverAnswer === "NOT_SURE") {
    add("waiver", "Not known: you are not sure whether the manager waived any of this period's fee.");
  } else if (facts.waiverAnswer === "YES") {
    if (!isPositive(facts.waiverAmount)) {
      add("waiver_amount", "Enter the waived fee amount above zero.");
    }
    if (!facts.waiverDocument.trim() || !facts.waiverPage.trim()) {
      add("waiver_source", "Fee waiver needs a document name and page.");
    }
    if (facts.waiverSharedByCommitment === "") {
      add("waiver_shared", "Not answered: is the fee waiver shared among fee-paying investors by commitment?");
    } else if (facts.waiverSharedByCommitment !== "YES") {
      add(
        "waiver_shared",
        "Not supported: Caliper only models fee waivers shared among fee-paying investors by commitment.",
      );
    } else if (isPositive(facts.waiverAmount)) {
      feeWaiverAmount = facts.waiverAmount.trim();
    }
  }

  if (facts.lateInvestorAnswer === "") {
    add("late_investor", "Not answered: does this bill include a catch-up charge for a late investor?");
  } else if (facts.lateInvestorAnswer === "NOT_SURE") {
    add("late_investor", "Not known: you are not sure whether this bill includes a late-investor catch-up charge.");
  }

  let offsetPercentage = "0";
  const counted = feesInPeriod(terms, facts);
  if (facts.offsetAnswer === "YES") {
    facts.companyFees.forEach((row, i) => {
      if (!parseYmd(row.creditDate)) {
        add(`company-fee-${i}`, `Portfolio-company income ${i + 1} (${row.company || "no name"}): the date is missing.`);
      }
    });
  }
  if (facts.offsetAnswer === "") {
    add("offset", "Not answered: does the agreement reduce the fee by income from portfolio companies?");
  } else if (facts.offsetAnswer === "NOT_SURE") {
    add(
      "offset",
      "Not known: you are not sure whether income from portfolio companies reduces the fee. Check the agreement first.",
    );
  } else if (facts.offsetAnswer === "YES") {
    const pct = parseDecimal(String(terms.offset_percentage ?? "").trim());
    if (pct === null || cmpRat(pct, ZERO) <= 0 || cmpRat(pct, parseDecimal("1")!) > 0) {
      add("offset_percentage", "Enter the share of that income credited to investors, from 0.01 to 1 (1 means 100%).");
    } else {
      offsetPercentage = String(terms.offset_percentage).trim();
    }
    if (counted.length === 0 && !facts.noIncomeThisPeriod) {
      add(
        "offset_amounts",
        "Not known: income from portfolio companies reduces the fee, but none is entered for this period. Enter it, or state that there was none.",
      );
    }
    if (counted.length > 0 && facts.noIncomeThisPeriod) {
      add("offset_amounts", "You stated there was no portfolio-company income this period, but amounts are entered for it.");
    }
    counted.forEach((row, i) => {
      const error = companyFeeError(row);
      if (error) add(`company-fee-${i}`, `Portfolio-company income ${i + 1}: ${error}`);
      else {
        items.push({
          item_id: `INC-${i + 1}`,
          portfolio_company: row.company.trim(),
          fee_type: row.feeType,
          gross_amount: row.amount,
        });
      }
    });
  } else if ((terms.partners ?? []).some((p) => isPositive(String(p.prior_offset_carryforward ?? "0")))) {
    add(
      "offset",
      "The investor list brings forward an offset credit, but you answered that the agreement has no such credit.",
    );
  }

  return {
    terms: {
      ...terms,
      offset_percentage: offsetPercentage,
      fee_waiver_amount: feeWaiverAmount,
      portfolio_fee_items: items,
    },
    problems,
  };
}

