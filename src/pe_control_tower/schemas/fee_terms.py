"""15-20 field Fee-Term Sheet and closed Custom Rule AST schemas (zero float)."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from enum import Enum
from typing import Literal, Union

from pydantic import BaseModel, ConfigDict, Field, model_validator


class FeeBasisType(str, Enum):
    COMMITTED_CAPITAL = "COMMITTED_CAPITAL"
    INVESTED_CAPITAL = "INVESTED_CAPITAL"
    NET_INVESTED_CAPITAL = "NET_INVESTED_CAPITAL"
    NAV = "NAV"


class StepDownTrigger(str, Enum):
    NONE = "NONE"
    INVESTMENT_PERIOD_END = "INVESTMENT_PERIOD_END"
    COMMITMENT_EXPIRY_DATE = "COMMITMENT_EXPIRY_DATE"
    SUCCESSOR_FUND_CLOSE = "SUCCESSOR_FUND_CLOSE"


class StepDownPeriodRule(str, Enum):
    SPLIT_BY_DAYS = "SPLIT_BY_DAYS"
    OPENING_WHOLE_PERIOD = "OPENING_WHOLE_PERIOD"
    OTHER = "OTHER"
    NOT_SURE = "NOT_SURE"


class DayCountConvention(str, Enum):
    ACT_365 = "ACT/365"
    ACT_360 = "ACT/360"
    ACT_ACT = "ACT/ACT"
    THIRTY_360 = "30/360"
    QUARTERLY_1_4 = "QUARTERLY_1_4"


class BasisLevel(str, Enum):
    SECURITY_LEVEL = "SECURITY_LEVEL"
    PORTFOLIO_COMPANY_LEVEL = "PORTFOLIO_COMPANY_LEVEL"


class OffsetDuplicationRule(str, Enum):
    PER_FUND_PRO_RATA = "PER_FUND_PRO_RATA"
    NO_DUPLICATION_ACROSS_FUNDS = "NO_DUPLICATION_ACROSS_FUNDS"


class RoundingPolicy(str, Enum):
    ROUND_HALF_UP_CENTS = "ROUND_HALF_UP_CENTS"
    LARGEST_REMAINDER_FUND_ALLOC = "LARGEST_REMAINDER_FUND_ALLOC"


class VerificationPerspective(str, Enum):
    GP_PRE_RELEASE = "GP_PRE_RELEASE"
    LP_ONLY = "LP_ONLY"


class ExcuseAllocationMode(str, Enum):
    REDUCE_DEAL_BASIS = "REDUCE_DEAL_BASIS"
    REALLOCATE_PARTICIPATING = "REALLOCATE_PARTICIPATING"


class CustomRuleOp(str, Enum):
    LITERAL = "literal"
    VAR = "var"
    ADD = "add"
    SUB = "sub"
    MUL = "mul"
    DIV = "div"
    MIN = "min"
    MAX = "max"
    IF_ELSE = "if_else"


class CustomRuleNode(BaseModel):
    """Closed AST node for safe tree-walking Decimal evaluation (no eval/exec)."""

    model_config = ConfigDict(extra="forbid")

    op: CustomRuleOp
    value: Decimal | None = None
    name: str | None = None
    left: CustomRuleNode | None = None
    right: CustomRuleNode | None = None
    cond_left: CustomRuleNode | None = None
    cond_op: Literal["gt", "gte", "lt", "lte", "eq"] | None = None
    cond_right: CustomRuleNode | None = None
    then_node: CustomRuleNode | None = None
    else_node: CustomRuleNode | None = None


class RuleBoundaryTest(BaseModel):
    """Mandatory boundary test paired with every custom rule."""

    model_config = ConfigDict(extra="forbid")

    test_name: str
    inputs: dict[str, Decimal]
    expected_output: Decimal


class CustomRuleDefinition(BaseModel):
    """Human-approved deterministic custom rule expression."""

    model_config = ConfigDict(extra="forbid")

    rule_id: str
    description: str
    target_field: Literal["gross_fee", "offset_credit", "net_fee", "capital_call"]
    ast: CustomRuleNode
    boundary_tests: list[RuleBoundaryTest] = Field(min_length=1)
    approved_by: str | None = None
    approved_at_iso: str | None = None


class PartnerFeeOverride(BaseModel):
    """Per-LP fee exemption, side-letter discount, or deal excuse."""

    model_config = ConfigDict(extra="forbid")

    partner_id: str
    partner_name: str = ""
    commitment_usd: Decimal
    is_gp: bool = False
    fee_exempt: bool = False
    fee_discount_pct: Decimal = Decimal("0.00")
    fee_rate_override: Decimal | None = None
    excused_deal_ids: list[str] = Field(default_factory=list)
    prior_offset_carryforward: Decimal = Decimal("0.00")
    itd_contributions: Decimal = Decimal("0.00")
    itd_recallable_distributions: Decimal = Decimal("0.00")
    close_round: int = 1
    close_date: date | None = None

    @model_validator(mode="after")
    def _validate_partner_fields(self) -> "PartnerFeeOverride":
        if not self.partner_id.strip():
            raise ValueError("partner_id must be non-empty")
        if self.commitment_usd < Decimal("0"):
            raise ValueError("commitment_usd must be non-negative")
        if not (Decimal("0") <= self.fee_discount_pct <= Decimal("1")):
            raise ValueError("fee_discount_pct must be between 0 and 1")
        if self.fee_rate_override is not None and not (
            Decimal("0") <= self.fee_rate_override <= Decimal("0.1")
        ):
            raise ValueError(
                "fee_rate_override must be between 0 and 0.1 (at most 10%/yr; "
                "rates are decimals, 1.5% is 0.015)"
            )
        if self.prior_offset_carryforward < Decimal("0"):
            raise ValueError("prior_offset_carryforward must be non-negative")
        return self


class PortfolioCompanyFeeInput(BaseModel):
    """Disclosed transaction/monitoring/interest fee item for offset calculation."""

    model_config = ConfigDict(extra="forbid")

    item_id: str
    portfolio_company: str
    deal_id: str = ""
    security_id: str = ""
    fee_type: Literal[
        "TRANSACTION",
        "MONITORING",
        "DEFERRED_INTEREST",
        "DIRECTORS_FEE",
        "BREAKUP_FEE",
        "ORG_EXPENSE_EXCESS",
        "PLACEMENT_AGENT_FEE",
        "OTHER",
    ]
    gross_amount: Decimal
    fund_ownership_share: Decimal = Decimal("1.0")
    deferred_interest_amount: Decimal = Decimal("0.00")
    affiliated_fund_count: int = 1
    write_down_amount: Decimal = Decimal("0.00")
    permanent_impairment_flag: bool = False
    lpa_basis_amount: Decimal = Decimal("0.00")
    effective_date: date | None = None
    event_type: Literal["ACQUISITION", "REALIZATION", "WRITEDOWN"] | None = None
    # Purchase date of an investment whose event is a sale or a write-down.
    acquired_date: date | None = None

    @model_validator(mode="after")
    def _validate_portfolio_item(self) -> "PortfolioCompanyFeeInput":
        if self.gross_amount < Decimal("0"):
            raise ValueError("gross_amount must be non-negative")
        if self.lpa_basis_amount < Decimal("0"):
            raise ValueError("lpa_basis_amount must be non-negative")
        if self.write_down_amount < Decimal("0"):
            raise ValueError("write_down_amount must be non-negative")
        if self.deferred_interest_amount < Decimal("0"):
            raise ValueError("deferred_interest_amount must be non-negative")
        if not (Decimal("0") <= self.fund_ownership_share <= Decimal("1")):
            raise ValueError("fund_ownership_share must be between 0 and 1")
        if self.acquired_date is not None:
            if self.event_type not in ("REALIZATION", "WRITEDOWN") or self.effective_date is None:
                raise ValueError("acquired_date needs a dated sale or write-down")
            if self.effective_date < self.acquired_date:
                raise ValueError("effective_date must be on or after acquired_date")
        return self


class AdversarialTrapChecks(BaseModel):
    """Explicit SEC-grade checks encoded in the Term Sheet."""

    model_config = ConfigDict(extra="forbid")

    include_deferred_fee_interest_in_offset: bool = True
    prevent_cross_fund_offset_duplication: bool = True
    enforce_security_level_basis: bool = False
    apply_write_down_step_down: bool = True
    carry_forward_excess_offsets_per_lp: bool = True
    exclude_gp_commitment_from_fee_base: bool = True


class FeeTermSheet(BaseModel):
    """15-20 field structured Fee-Term Sheet (no LPA upload required)."""

    model_config = ConfigDict(extra="forbid")

    fund_id: str
    fund_name: str
    lpa_version: str = "LPA-v1.0"
    currency: Literal["USD", "EUR", "GBP"] = "USD"
    billing_timing: Literal["IN_ADVANCE", "IN_ARREARS"] = "IN_ARREARS"
    perspective: VerificationPerspective = VerificationPerspective.GP_PRE_RELEASE

    # Core fee schedule fields
    period_label: str
    period_start: date
    period_end: date
    fee_basis_pre_step_down: FeeBasisType = FeeBasisType.COMMITTED_CAPITAL
    fee_basis_post_step_down: FeeBasisType = FeeBasisType.INVESTED_CAPITAL
    annual_fee_rate_pre: Decimal = Decimal("0.02")
    annual_fee_rate_post: Decimal = Decimal("0.015")
    step_down_trigger: StepDownTrigger = StepDownTrigger.INVESTMENT_PERIOD_END
    step_down_date: date | None = None
    step_down_period_rule: StepDownPeriodRule | None = None
    day_count: DayCountConvention = DayCountConvention.ACT_365
    basis_level: BasisLevel = BasisLevel.PORTFOLIO_COMPANY_LEVEL
    excuse_allocation_mode: ExcuseAllocationMode = ExcuseAllocationMode.REDUCE_DEAL_BASIS

    # Offset & rounding fields
    offset_percentage: Decimal = Decimal("1.00")
    offset_sources: list[str] = Field(
        default_factory=lambda: [
            "TRANSACTION",
            "MONITORING",
            "DEFERRED_INTEREST",
            "DIRECTORS_FEE",
            "BREAKUP_FEE",
            "ORG_EXPENSE_EXCESS",
            "PLACEMENT_AGENT_FEE",
        ]
    )
    offset_duplication_rule: OffsetDuplicationRule = (
        OffsetDuplicationRule.NO_DUPLICATION_ACROSS_FUNDS
    )
    # NET: the fee line is after the offset. GROSS: the fee line is before it.
    # None: either reading is possible until the notice shows which one it is.
    fee_line_basis: Literal["NET", "GROSS"] | None = None
    rounding_policy: RoundingPolicy = RoundingPolicy.LARGEST_REMAINDER_FUND_ALLOC
    rounding_tolerance_per_lp: Decimal = Decimal("0.05")
    rounding_tolerance_fund: Decimal = Decimal("0.50")
    prior_period_true_up: Decimal = Decimal("0.00")
    fee_waiver_amount: Decimal = Decimal("0.00")
    org_expenses_itd: Decimal = Decimal("0.00")
    org_expense_cap: Decimal = Decimal("0.00")
    equalization_interest_rate: Decimal = Decimal("0.08")
    initial_close_date: date | None = None
    prior_called_pct: Decimal = Decimal("0.00")

    # Amendment & scope completeness
    amendment_count_known: int = 0
    side_letters_provided_count: int = 0
    mfn_clauses_unmodeled: bool = False
    unmodeled_clauses: list[str] = Field(default_factory=list)

    # Partner & portfolio inputs
    partners: list[PartnerFeeOverride] = Field(default_factory=list)
    portfolio_fee_items: list[PortfolioCompanyFeeInput] = Field(default_factory=list)
    traps: AdversarialTrapChecks = Field(default_factory=AdversarialTrapChecks)
    custom_rules: list[CustomRuleDefinition] = Field(default_factory=list)

    @model_validator(mode="after")
    def _validate_dates_and_rates(self) -> "FeeTermSheet":
        if not self.fund_id.strip():
            raise ValueError("fund_id must be non-empty")
        if not self.fund_name.strip():
            raise ValueError("fund_name must be non-empty")
        if not self.period_label.strip():
            raise ValueError("period_label must be non-empty")
        if self.period_end < self.period_start:
            raise ValueError("period_end must be >= period_start")
        if not (Decimal("0") <= self.annual_fee_rate_pre <= Decimal("0.1")) or not (
            Decimal("0") <= self.annual_fee_rate_post <= Decimal("0.1")
        ):
            raise ValueError(
                "Annual fee rates must be between 0 and 0.1 (at most 10%/yr; "
                "rates are decimals, 2% is 0.02, never 2)"
            )
        if not (Decimal("0") <= self.offset_percentage <= Decimal("1")):
            raise ValueError("offset_percentage must be between 0 and 1")
        if self.fee_waiver_amount < Decimal("0"):
            raise ValueError("fee_waiver_amount must be non-negative")
        if self.org_expense_cap < Decimal("0") or self.org_expenses_itd < Decimal("0"):
            raise ValueError("org_expense_cap and org_expenses_itd must be non-negative")
        if self.rounding_tolerance_per_lp < Decimal("0") or self.rounding_tolerance_fund < Decimal("0"):
            raise ValueError("rounding tolerances must be non-negative")
        return self
