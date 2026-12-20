"""Fund, LPA terms, partner, side-letter, and portfolio investment models."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field


class FairValueLevel(str, Enum):
    LEVEL_1 = "Level 1"
    LEVEL_2 = "Level 2"
    LEVEL_3 = "Level 3"


class SideLetter(BaseModel):
    partner_id: str
    investment_period_fee_rate: Decimal | None = None
    post_step_down_fee_rate: Decimal | None = None
    excused_investments: list[str] = Field(default_factory=list)
    notes: str = ""


class Partner(BaseModel):
    partner_id: str
    name: str
    partner_type: Literal["GP", "LP"]
    investor_category: str
    commitment: Decimal
    close_round: int = 1
    close_date: date
    is_fee_exempt: bool = False
    is_carry_exempt: bool = False
    prior_contributions: Decimal = Decimal("0.00")
    prior_distributions: Decimal = Decimal("0.00")
    prior_recallable_distributions: Decimal = Decimal("0.00")
    prior_ending_capital: Decimal = Decimal("0.00")
    prior_management_fees: Decimal = Decimal("0.00")
    prior_fund_expenses: Decimal = Decimal("0.00")
    prior_realized_gain: Decimal = Decimal("0.00")
    prior_unrealized_appreciation: Decimal = Decimal("0.00")
    prior_hlbv_carry_reallocation: Decimal = Decimal("0.00")
    prior_offset_carryforward: Decimal = Decimal("0.00")


class LPATerms(BaseModel):
    fund_id: str
    fund_name: str
    legal_domicile: str = "Delaware, USA"
    accounting_standard: str = "US GAAP (ASC 946)"
    vintage_year: int
    total_target_commitment: Decimal
    investment_period_start: date
    investment_period_end: date
    fund_term_years: int = 10
    mgmt_fee_rate_investment: Decimal = Decimal("0.0200")
    mgmt_fee_rate_post_step_down: Decimal = Decimal("0.0150")
    monitoring_fee_offset_pct: Decimal = Decimal("1.00")
    org_expense_cap: Decimal = Decimal("1500000.00")
    preferred_return_rate: Decimal = Decimal("0.08")
    carry_rate: Decimal = Decimal("0.20")
    gp_catchup_pct: Decimal = Decimal("1.00")
    equalization_interest_rate: Decimal = Decimal("0.08")
    waterfall_model: Literal["EUROPEAN_WHOLE_FUND", "AMERICAN_DEAL_BY_DEAL"] = (
        "EUROPEAN_WHOLE_FUND"
    )


class PortfolioInvestment(BaseModel):
    investment_id: str
    company_name: str
    sector: str
    geography: str
    fair_value_level: FairValueLevel
    valuation_methodology: str
    acquisition_date: date
    currency: str = "USD"
    local_cost_basis: Decimal
    usd_cost_basis: Decimal
    prior_usd_cost_basis: Decimal = Decimal("0.00")
    prior_usd_fair_value: Decimal
    local_fair_value: Decimal
    fx_rate_to_usd: Decimal = Decimal("1.0000")
    usd_fair_value: Decimal
    realized_proceeds_qtd: Decimal = Decimal("0.00")
    realized_gain_qtd: Decimal = Decimal("0.00")
    recallable_distribution_qtd: Decimal = Decimal("0.00")
    excused_partner_ids: list[str] = Field(default_factory=list)


class FundSnapshot(BaseModel):
    as_of_date: date
    quarter_start_date: date
    quarter_label: str
    lpa: LPATerms
    partners: list[Partner]
    side_letters: list[SideLetter]
    investments: list[PortfolioInvestment]
    beginning_cash: Decimal
    ending_cash_gl: Decimal
    fund_expenses_qtd: Decimal
    interest_income_qtd: Decimal = Decimal("0.00")
    broken_deal_expense_unbooked: Decimal
    monitoring_fees_qtd: Decimal
    prior_fee_offset_carryforward: Decimal = Decimal("0.00")
    org_expenses_itd: Decimal = Decimal("1420000.00")
    liabilities_gl: Decimal = Decimal("0.00")
    prior_cumulative_distributions_to_lps: Decimal = Decimal("0.00")
    prior_realized_carry_distributed: Decimal = Decimal("0.00")
