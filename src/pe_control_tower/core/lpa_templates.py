"""Parameterized ILPA Model LPA templates & deterministic clause presets (zero float)."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

from pe_control_tower.core.money import ZERO, D, largest_remainder_allocate, q_cents
from pe_control_tower.core.rule_interpreter import verify_custom_rule_boundaries
from pe_control_tower.schemas.fee_terms import (
    AdversarialTrapChecks,
    BasisLevel,
    CustomRuleDefinition,
    CustomRuleNode,
    CustomRuleOp,
    DayCountConvention,
    FeeBasisType,
    FeeTermSheet,
    OffsetDuplicationRule,
    PartnerFeeOverride,
    RoundingPolicy,
    RuleBoundaryTest,
    StepDownTrigger,
    VerificationPerspective,
)

TEMPLATE_CATALOG: dict[str, dict[str, Any]] = {
    "ILPA_2020_WOF": {
        "template_id": "ILPA_2020_WOF",
        "name": "ILPA Model LPA (Whole-of-Fund Waterfall)",
        "category": "Institutional Buyout (ILPA Standard)",
        "summary": "2.00% commitment pre-step-down -> 1.50% net invested capital post-step-down, 100% fee offset incl. deferred-fee interest, security-level write-downs, ACT/365.",
        "annual_fee_rate_pre": Decimal("0.0200"),
        "annual_fee_rate_post": Decimal("0.0150"),
        "fee_basis_pre": FeeBasisType.COMMITTED_CAPITAL,
        "fee_basis_post": FeeBasisType.NET_INVESTED_CAPITAL,
        "basis_level": BasisLevel.SECURITY_LEVEL,
        "step_down_trigger": StepDownTrigger.INVESTMENT_PERIOD_END,
        "day_count": DayCountConvention.ACT_365,
        "offset_percentage": Decimal("1.00"),
        "org_expense_cap": Decimal("750000.00"),
    },
    "ILPA_2020_DBD": {
        "template_id": "ILPA_2020_DBD",
        "name": "ILPA Model LPA (Deal-by-Deal Waterfall)",
        "category": "Deal-by-Deal Private Equity",
        "summary": "2.00% commitment -> 1.50% security-level active invested cost, permanent impairment step-down, 100% offset, ACT/365.",
        "annual_fee_rate_pre": Decimal("0.0200"),
        "annual_fee_rate_post": Decimal("0.0150"),
        "fee_basis_pre": FeeBasisType.COMMITTED_CAPITAL,
        "fee_basis_post": FeeBasisType.NET_INVESTED_CAPITAL,
        "basis_level": BasisLevel.SECURITY_LEVEL,
        "step_down_trigger": StepDownTrigger.COMMITMENT_EXPIRY_DATE,
        "day_count": DayCountConvention.ACT_365,
        "offset_percentage": Decimal("1.00"),
        "org_expense_cap": Decimal("500000.00"),
    },
    "MID_MARKET_BUYOUT_80_OFFSET": {
        "template_id": "MID_MARKET_BUYOUT_80_OFFSET",
        "name": "Mid-Market Buyout (80% Offset / Quarterly 1/4)",
        "category": "Mid-Market Buyout",
        "summary": "2.00% commitment -> 1.75% invested capital, 80% transaction/monitoring offset, QUARTERLY_1_4 convention, $500K org cap.",
        "annual_fee_rate_pre": Decimal("0.0200"),
        "annual_fee_rate_post": Decimal("0.0175"),
        "fee_basis_pre": FeeBasisType.COMMITTED_CAPITAL,
        "fee_basis_post": FeeBasisType.INVESTED_CAPITAL,
        "basis_level": BasisLevel.SECURITY_LEVEL,
        "step_down_trigger": StepDownTrigger.INVESTMENT_PERIOD_END,
        "day_count": DayCountConvention.QUARTERLY_1_4,
        "offset_percentage": Decimal("0.80"),
        "org_expense_cap": Decimal("500000.00"),
    },
    "VENTURE_STEPDOWN_DECLINING": {
        "template_id": "VENTURE_STEPDOWN_DECLINING",
        "name": "Venture / Growth Equity (2.50% -> 1.75% Step-Down)",
        "category": "Venture Capital",
        "summary": "2.50% commitment during investment period -> 1.75% net invested capital post-step-down, 100% fee offset, ACT/365.",
        "annual_fee_rate_pre": Decimal("0.0250"),
        "annual_fee_rate_post": Decimal("0.0175"),
        "fee_basis_pre": FeeBasisType.COMMITTED_CAPITAL,
        "fee_basis_post": FeeBasisType.NET_INVESTED_CAPITAL,
        "basis_level": BasisLevel.SECURITY_LEVEL,
        "step_down_trigger": StepDownTrigger.INVESTMENT_PERIOD_END,
        "day_count": DayCountConvention.ACT_365,
        "offset_percentage": Decimal("1.00"),
        "org_expense_cap": Decimal("350000.00"),
    },
}


def list_lpa_templates() -> list[dict[str, str]]:
    """Return metadata for all built-in ILPA Model LPA & PE templates."""
    return [
        {
            "template_id": t["template_id"],
            "name": t["name"],
            "category": t["category"],
            "summary": t["summary"],
            "annual_fee_rate_pre": str(t["annual_fee_rate_pre"]),
            "annual_fee_rate_post": str(t["annual_fee_rate_post"]),
            "fee_basis_pre": t["fee_basis_pre"].value,
            "fee_basis_post": t["fee_basis_post"].value,
            "day_count": t["day_count"].value,
            "offset_percentage": str(t["offset_percentage"]),
        }
        for t in TEMPLATE_CATALOG.values()
    ]


def build_term_sheet_from_template(
    template_id: str,
    *,
    fund_id: str = "ILPA-FUND-I",
    fund_name: str = "Sample Buyout Fund I, L.P.",
    currency: str = "USD",
    period_label: str = "Q1 2026",
    period_start: date = date(2026, 1, 1),
    period_end: date = date(2026, 3, 31),
    step_down_date: date | None = date(2025, 12, 31),
    total_commitment: Decimal = Decimal("100000000.00"),
    perspective: VerificationPerspective = VerificationPerspective.LP_ONLY,
) -> FeeTermSheet:
    """Build a ready-to-verify FeeTermSheet from a deterministic ILPA/PE template."""
    key = template_id.strip().upper()
    if key not in TEMPLATE_CATALOG:
        raise ValueError(f"Unknown LPA template_id: {template_id}")
    tpl = TEMPLATE_CATALOG[key]

    comm = q_cents(D(total_commitment))
    gp_comm = q_cents(comm * Decimal("0.02"))
    lp_pool = q_cents(comm - gp_comm)
    lp_allocs = largest_remainder_allocate(
        lp_pool,
        {"LP-01": Decimal("50"), "LP-02": Decimal("30"), "LP-03": Decimal("20")},
    )
    partners = [
        PartnerFeeOverride(
            partner_id="GP-01",
            partner_name="General Partner, L.P.",
            commitment_usd=gp_comm,
            is_gp=True,
            fee_exempt=True,
        ),
        PartnerFeeOverride(
            partner_id="LP-01",
            partner_name="Endowment Anchor LP",
            commitment_usd=lp_allocs["LP-01"],
        ),
        PartnerFeeOverride(
            partner_id="LP-02",
            partner_name="Pension System LP",
            commitment_usd=lp_allocs["LP-02"],
        ),
        PartnerFeeOverride(
            partner_id="LP-03",
            partner_name="Family Office LP",
            commitment_usd=lp_allocs["LP-03"],
        ),
    ]

    curr = currency.strip().upper()
    if curr not in ("USD", "EUR", "GBP"):
        curr = "USD"

    return FeeTermSheet(
        fund_id=fund_id,
        fund_name=fund_name,
        lpa_version=f"{tpl['template_id']}-v2020",
        currency=curr,  # type: ignore[arg-type]
        perspective=perspective,
        period_label=period_label,
        period_start=period_start,
        period_end=period_end,
        fee_basis_pre_step_down=tpl["fee_basis_pre"],
        fee_basis_post_step_down=tpl["fee_basis_post"],
        annual_fee_rate_pre=tpl["annual_fee_rate_pre"],
        annual_fee_rate_post=tpl["annual_fee_rate_post"],
        step_down_trigger=tpl["step_down_trigger"],
        step_down_date=step_down_date,
        day_count=tpl["day_count"],
        basis_level=tpl["basis_level"],
        offset_percentage=tpl["offset_percentage"],
        offset_duplication_rule=OffsetDuplicationRule.NO_DUPLICATION_ACROSS_FUNDS,
        rounding_policy=RoundingPolicy.LARGEST_REMAINDER_FUND_ALLOC,
        org_expense_cap=tpl["org_expense_cap"],
        partners=partners,
        traps=AdversarialTrapChecks(
            include_deferred_fee_interest_in_offset=True,
            prevent_cross_fund_offset_duplication=True,
            enforce_security_level_basis=(tpl["basis_level"] == BasisLevel.SECURITY_LEVEL),
            apply_write_down_step_down=True,
            carry_forward_excess_offsets_per_lp=True,
            exclude_gp_commitment_from_fee_base=True,
        ),
    )


def build_clause_preset(preset_id: str, *, approved_by: str = "Controller") -> tuple[CustomRuleDefinition, list[dict[str, str]]]:
    """Build a parameterized, boundary-tested CustomRuleDefinition without LLM AST synthesis."""
    key = preset_id.strip().upper()
    if key == "LESSER_OF_COMMITTED_INVESTED":
        ast = CustomRuleNode(
            op=CustomRuleOp.MUL,
            left=CustomRuleNode(
                op=CustomRuleOp.MIN,
                left=CustomRuleNode(op=CustomRuleOp.VAR, name="committed_capital"),
                right=CustomRuleNode(op=CustomRuleOp.VAR, name="net_invested_capital"),
            ),
            right=CustomRuleNode(
                op=CustomRuleOp.MUL,
                left=CustomRuleNode(op=CustomRuleOp.VAR, name="annual_rate"),
                right=CustomRuleNode(op=CustomRuleOp.VAR, name="day_fraction"),
            ),
        )
        tests = [
            RuleBoundaryTest(
                test_name="committed_below_invested",
                inputs={
                    "committed_capital": Decimal("1000.00"),
                    "net_invested_capital": Decimal("1500.00"),
                    "annual_rate": Decimal("0.02"),
                    "day_fraction": Decimal("0.25"),
                },
                expected_output=Decimal("5.00"),
            ),
            RuleBoundaryTest(
                test_name="invested_below_committed",
                inputs={
                    "committed_capital": Decimal("2000.00"),
                    "net_invested_capital": Decimal("1000.00"),
                    "annual_rate": Decimal("0.02"),
                    "day_fraction": Decimal("0.25"),
                },
                expected_output=Decimal("5.00"),
            ),
        ]
        desc = "Lesser of committed_capital and net_invested_capital * annual_rate * day_fraction"
    elif key == "WRITEDOWN_FLOOR_ZERO":
        ast = CustomRuleNode(
            op=CustomRuleOp.MUL,
            left=CustomRuleNode(
                op=CustomRuleOp.MAX,
                left=CustomRuleNode(op=CustomRuleOp.LITERAL, value=ZERO),
                right=CustomRuleNode(
                    op=CustomRuleOp.SUB,
                    left=CustomRuleNode(op=CustomRuleOp.VAR, name="invested_capital"),
                    right=CustomRuleNode(op=CustomRuleOp.VAR, name="write_down_amount"),
                ),
            ),
            right=CustomRuleNode(
                op=CustomRuleOp.MUL,
                left=CustomRuleNode(op=CustomRuleOp.VAR, name="annual_rate"),
                right=CustomRuleNode(op=CustomRuleOp.VAR, name="day_fraction"),
            ),
        )
        tests = [
            RuleBoundaryTest(
                test_name="partial_writedown",
                inputs={
                    "invested_capital": Decimal("2000.00"),
                    "write_down_amount": Decimal("1000.00"),
                    "annual_rate": Decimal("0.02"),
                    "day_fraction": Decimal("0.25"),
                },
                expected_output=Decimal("5.00"),
            ),
            RuleBoundaryTest(
                test_name="full_writedown_floored_at_zero",
                inputs={
                    "invested_capital": Decimal("1000.00"),
                    "write_down_amount": Decimal("1500.00"),
                    "annual_rate": Decimal("0.02"),
                    "day_fraction": Decimal("0.25"),
                },
                expected_output=Decimal("0.00"),
            ),
        ]
        desc = "max(0, invested_capital - write_down_amount) * annual_rate * day_fraction"
    else:
        ast = CustomRuleNode(
            op=CustomRuleOp.MUL,
            left=CustomRuleNode(op=CustomRuleOp.VAR, name="invested_capital"),
            right=CustomRuleNode(
                op=CustomRuleOp.MUL,
                left=CustomRuleNode(op=CustomRuleOp.VAR, name="annual_rate"),
                right=CustomRuleNode(op=CustomRuleOp.VAR, name="day_fraction"),
            ),
        )
        tests = [
            RuleBoundaryTest(
                test_name="standard_invested_basis",
                inputs={
                    "invested_capital": Decimal("1000.00"),
                    "annual_rate": Decimal("0.02"),
                    "day_fraction": Decimal("0.25"),
                },
                expected_output=Decimal("5.00"),
            )
        ]
        desc = "invested_capital * annual_rate * day_fraction"

    rule = CustomRuleDefinition(
        rule_id=f"TPL-{key}",
        description=desc,
        target_field="gross_fee",
        ast=ast,
        boundary_tests=tests,
        approved_by=approved_by,
    )
    results = verify_custom_rule_boundaries(rule)
    return rule, results
