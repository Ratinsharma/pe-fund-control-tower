"""Pure tree-walking Decimal AST interpreter for custom LPA fee rules.

Zero `eval()`, zero `exec()`, zero `compile()`, zero attribute access, zero loops.
Bounded recursion (`MAX_DEPTH = 12`) and mandatory boundary-test verification.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Mapping

from pe_control_tower.core.money import D, ZERO, q_cents
from pe_control_tower.schemas.fee_terms import (
    CustomRuleDefinition,
    CustomRuleNode,
    CustomRuleOp,
)

MAX_DEPTH = 12


class RuleInterpreterError(ValueError):
    """Raised when a custom rule AST violates safety bounds or fails boundary tests."""


def eval_rule_node(
    node: CustomRuleNode,
    variables: Mapping[str, Decimal],
    *,
    depth: int = 0,
) -> Decimal:
    """Evaluate a closed CustomRuleNode AST strictly in Decimal."""
    if depth > MAX_DEPTH:
        raise RuleInterpreterError(f"Custom rule AST depth exceeded MAX_DEPTH={MAX_DEPTH}")

    op = node.op
    if op == CustomRuleOp.LITERAL:
        if node.value is None:
            raise RuleInterpreterError("LITERAL node requires a Decimal value")
        return D(node.value)

    if op == CustomRuleOp.VAR:
        if not node.name or node.name not in variables:
            raise RuleInterpreterError(f"Unknown or missing variable in rule AST: {node.name!r}")
        return D(variables[node.name])

    if op in (CustomRuleOp.ADD, CustomRuleOp.SUB, CustomRuleOp.MUL, CustomRuleOp.DIV, CustomRuleOp.MIN, CustomRuleOp.MAX):
        if node.left is None or node.right is None:
            raise RuleInterpreterError(f"Binary op {op.value} requires left and right children")
        lv = eval_rule_node(node.left, variables, depth=depth + 1)
        rv = eval_rule_node(node.right, variables, depth=depth + 1)
        if op == CustomRuleOp.ADD:
            return lv + rv
        if op == CustomRuleOp.SUB:
            return lv - rv
        if op == CustomRuleOp.MUL:
            return lv * rv
        if op == CustomRuleOp.DIV:
            if rv == ZERO:
                raise RuleInterpreterError("Division by zero in custom rule AST")
            return lv / rv
        if op == CustomRuleOp.MIN:
            return min(lv, rv)
        return max(lv, rv)

    if op == CustomRuleOp.IF_ELSE:
        if (
            node.cond_left is None
            or node.cond_right is None
            or node.cond_op is None
            or node.then_node is None
            or node.else_node is None
        ):
            raise RuleInterpreterError("IF_ELSE node requires cond_left, cond_op, cond_right, then_node, else_node")
        cl = eval_rule_node(node.cond_left, variables, depth=depth + 1)
        cr = eval_rule_node(node.cond_right, variables, depth=depth + 1)
        cond_map = {
            "gt": cl > cr,
            "gte": cl >= cr,
            "lt": cl < cr,
            "lte": cl <= cr,
            "eq": cl == cr,
        }
        if node.cond_op not in cond_map:
            raise RuleInterpreterError(f"Unsupported cond_op: {node.cond_op!r}")
        branch = node.then_node if cond_map[node.cond_op] else node.else_node
        return eval_rule_node(branch, variables, depth=depth + 1)

    raise RuleInterpreterError(f"Unsupported AST op: {op!r}")


def verify_custom_rule_boundaries(rule: CustomRuleDefinition) -> list[dict[str, str]]:
    """Run all mandatory boundary tests on a CustomRuleDefinition before activation."""
    if not rule.boundary_tests:
        raise RuleInterpreterError(f"Rule {rule.rule_id} has no boundary tests")

    results: list[dict[str, str]] = []
    for test in rule.boundary_tests:
        actual = q_cents(eval_rule_node(rule.ast, test.inputs))
        expected = q_cents(D(test.expected_output))
        if actual != expected:
            raise RuleInterpreterError(
                f"Rule {rule.rule_id} failed boundary test {test.test_name!r}: "
                f"expected {expected}, got {actual}"
            )
        results.append(
            {
                "test_name": test.test_name,
                "expected": str(expected),
                "actual": str(actual),
                "status": "PASS",
            }
        )
    return results
