"""Deterministic close outputs: allocations, fees, waterfalls, recon, and partner capital."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

from pe_control_tower.models.audit import (
    BreakAnalysis,
    ControlCheckResult,
    NumberGroundingResult,
)
from pe_control_tower.models.events import ExtractedNotice


class PartnerAllocation(BaseModel):
    event_id: str
    partner_id: str
    partner_name: str
    commitment_weight: Decimal
    participating_weight: Decimal
    is_excused: bool = False
    allocated_amount: Decimal
    deal_component: Decimal = Decimal("0.00")
    fee_expense_component: Decimal = Decimal("0.00")


class EqualizationSchedule(BaseModel):
    close_round: int
    equalization_date: date
    late_partner_id: str
    late_partner_name: str
    catchup_principal: Decimal
    equalization_interest: Decimal
    days_elapsed: int
    annual_rate: Decimal
    recipient_allocations: dict[str, Decimal] = Field(default_factory=dict)


class FeeScheduleLine(BaseModel):
    partner_id: str
    partner_name: str
    fee_base_type: Literal["COMMITMENT", "ACTIVE_INVESTED_COST", "EXEMPT"]
    fee_base_amount: Decimal
    annual_rate: Decimal
    day_count_fraction: Decimal
    gross_fee: Decimal
    monitoring_fee_offset: Decimal
    net_fee_charged: Decimal
    offset_carryforward_end: Decimal
    side_letter_applied: bool = False


class WaterfallTierAllocation(BaseModel):
    tier_number: int
    tier_name: str
    total_tier_amount: Decimal
    lp_amount: Decimal
    gp_amount: Decimal
    notes: str = ""


class WaterfallResult(BaseModel):
    model_type: Literal["EUROPEAN_WHOLE_FUND", "AMERICAN_DEAL_BY_DEAL"]
    nav_multiplier: Decimal = Decimal("1.00")
    total_distributable_proceeds: Decimal
    tiers: list[WaterfallTierAllocation]
    total_to_lps: Decimal
    total_to_gp_co_invest: Decimal
    total_gp_carry: Decimal
    prior_realized_carry: Decimal
    hlbv_accrued_carry_itd: Decimal
    hlbv_carry_change_qtd: Decimal
    american_simulated_carry: Decimal
    potential_clawback_exposure: Decimal


class ReconBreak(BaseModel):
    break_id: str
    category: Literal["CASH", "POSITION_FX", "CAPITAL"]
    classification: Literal[
        "MATCHED",
        "MATCHED_SPLIT",
        "TIMING",
        "IMMATERIAL_ROUNDING",
        "MATERIAL_BREAK",
    ]
    reference_id: str
    counterparty_id: str
    expected_amount: Decimal
    observed_amount: Decimal
    variance: Decimal
    abs_variance: Decimal
    aging_days: int
    sla_breach: bool
    summary: str
    signoff_status: Literal[
        "AUTO_CLEARED",
        "OPEN",
        "AJE_APPROVED",
        "TIMING_CLEARED",
        "ESCALATED",
    ] = "OPEN"
    reviewer: str | None = None
    reviewer_note: str | None = None
    reviewed_at: str | None = None


class PartnerCapitalAccount(BaseModel):
    partner_id: str
    partner_name: str
    partner_type: Literal["GP", "LP"]
    commitment: Decimal
    beginning_capital: Decimal
    contributions_qtd: Decimal
    distributions_qtd: Decimal
    recallable_distributions_qtd: Decimal
    management_fees_qtd: Decimal
    fund_expenses_qtd: Decimal
    realized_gain_qtd: Decimal
    unrealized_appreciation_change_qtd: Decimal
    hlbv_carry_reallocation_qtd: Decimal
    ending_capital: Decimal
    itd_contributions: Decimal
    itd_distributions: Decimal
    itd_recallable_distributions: Decimal
    unfunded_commitment: Decimal
    dpi: Decimal
    rvpi: Decimal
    tvpi: Decimal
    net_xirr: Decimal


class ScheduleOfInvestmentsRow(BaseModel):
    investment_id: str
    company_name: str
    sector: str
    geography: str
    fair_value_level: str
    valuation_methodology: str
    currency: str
    local_fair_value: Decimal
    fx_rate: Decimal
    usd_cost_basis: Decimal
    prior_usd_fair_value: Decimal
    usd_fair_value: Decimal
    unrealized_gain_loss_itd: Decimal
    unrealized_change_qtd: Decimal
    realized_gain_qtd: Decimal
    moic: Decimal


class ClosePackage(BaseModel):
    run_id: str
    fund_name: str
    as_of_date: date
    quarter_label: str
    close_status: Literal[
        "BLOCKED_HARD_FAILURE",
        "PENDING_REVIEW",
        "VERIFIED_TIE_OUT",
    ]
    non_reliance_notice: str = (
        "NON-RELIANCE OVERSIGHT EVIDENCE: Automated mathematical tie-out against "
        "user-supplied fee terms. Not an audit, certification, or legal opinion."
    )
    non_goals: list[str] = Field(
        default_factory=lambda: [
            "Not a NAV release gate or administrator sign-off",
            "Not an audit, certification, or legal opinion",
            "Not a general-ledger system of record",
        ]
    )
    llm_provider_used: str
    total_commitments: Decimal
    total_unfunded: Decimal
    fund_nav: Decimal
    ending_cash: Decimal
    total_portfolio_fv: Decimal
    total_mgmt_fees_net: Decimal
    total_monitoring_offset: Decimal
    fund_dpi: Decimal
    fund_rvpi: Decimal
    fund_tvpi: Decimal
    fund_net_xirr: Decimal
    extracted_notices: list[ExtractedNotice] = Field(default_factory=list)
    call_allocations: list[PartnerAllocation] = Field(default_factory=list)
    distribution_allocations: list[PartnerAllocation] = Field(default_factory=list)
    equalization: EqualizationSchedule | None = None
    fee_schedule: list[FeeScheduleLine] = Field(default_factory=list)
    waterfall: WaterfallResult
    soi_rows: list[ScheduleOfInvestmentsRow] = Field(default_factory=list)
    partner_capital_accounts: list[PartnerCapitalAccount] = Field(default_factory=list)
    recon_breaks: list[ReconBreak] = Field(default_factory=list)
    break_analyses: list[BreakAnalysis] = Field(default_factory=list)
    controls: list[ControlCheckResult] = Field(default_factory=list)
    cfo_commentary: str = ""
    grounding_report: NumberGroundingResult
    workpaper_path: str = ""
    ilpa_pdf_paths: dict[str, str] = Field(default_factory=dict)
