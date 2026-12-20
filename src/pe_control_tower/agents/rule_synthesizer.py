"""Agent 2: Zero-Numbers Rule Synthesizer (compiles clause shape into closed AST + boundary tests)."""

from __future__ import annotations

from decimal import Decimal

from pe_control_tower.core.rule_interpreter import verify_custom_rule_boundaries
from pe_control_tower.schemas.fee_terms import (
    CustomRuleDefinition,
    CustomRuleNode,
    CustomRuleOp,
    RuleBoundaryTest,
)
from pe_control_tower.schemas.verification import RuleShapeRequest


def synthesize_custom_rule(
    request: RuleShapeRequest,
    *,
    rule_id: str = "RULE-CUSTOM-01",
) -> tuple[CustomRuleDefinition, list[dict[str, str]]]:
    """Compile a zero-numbers RuleShapeRequest into a closed AST and run boundary tests.

    Never accepts or emits raw dollar figures; operates strictly on variable names
    and verifies every rule against mandatory boundary tests before returning.
    """
    text = request.clause_text.lower()

    # Pattern 1: Capped / min-based fee basis or step-down floor
    if "lesser of" in text or "capped at" in text or "minimum of" in text:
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
                test_name="committed_lower_than_invested",
                inputs={
                    "committed_capital": Decimal("1000.00"),
                    "net_invested_capital": Decimal("1500.00"),
                    "annual_rate": Decimal("0.02"),
                    "day_fraction": Decimal("0.25"),
                },
                expected_output=Decimal("5.00"),
            ),
            RuleBoundaryTest(
                test_name="invested_lower_than_committed",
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
    # Pattern 2: Write-down adjusted invested capital basis
    elif "write-down" in text or "writedown" in text or "impairment" in text:
        ast = CustomRuleNode(
            op=CustomRuleOp.MUL,
            left=CustomRuleNode(
                op=CustomRuleOp.MAX,
                left=CustomRuleNode(op=CustomRuleOp.LITERAL, value=Decimal("0.00")),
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
        # Standard invested_capital * annual_rate * day_fraction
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
                test_name="standard_quarter",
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
        rule_id=rule_id,
        description=desc,
        target_field="gross_fee",
        ast=ast,
        boundary_tests=tests,
    )
    test_results = verify_custom_rule_boundaries(rule)
    return rule, test_results
