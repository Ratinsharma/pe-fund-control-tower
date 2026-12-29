"""Zero-float AST, rule-interpreter and fail-closed manifest tests."""

from __future__ import annotations

import ast
from decimal import Decimal
from pathlib import Path

import pytest

from pe_control_tower.core.manifest import sha256_file
from pe_control_tower.core.rule_interpreter import (
    MAX_DEPTH,
    RuleInterpreterError,
    eval_rule_node,
)
from pe_control_tower.schemas.fee_terms import CustomRuleNode, CustomRuleOp


def test_zero_float_in_core_ast():
    """AST scan: zero float literals and zero float() calls in src/pe_control_tower/core/."""
    core_dir = Path("src/pe_control_tower/core")
    violations: list[str] = []
    for py_file in sorted(core_dir.glob("*.py")):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Constant) and isinstance(node.value, float):
                violations.append(f"{py_file.name}:{node.lineno} float literal {node.value!r}")
            elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "float":
                violations.append(f"{py_file.name}:{node.lineno} float() call")
    assert violations == [], f"Float violations found in core/: {violations}"


def test_no_eval_or_exec_in_rule_interpreter_and_depth_bound():
    src = Path("src/pe_control_tower/core/rule_interpreter.py").read_text(encoding="utf-8")
    tree = ast.parse(src)
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            assert node.func.id not in ("eval", "exec", "compile")

    # Build AST deeper than MAX_DEPTH=12 -> must fail closed
    node = CustomRuleNode(op=CustomRuleOp.LITERAL, value=Decimal("1.00"))
    for _ in range(MAX_DEPTH + 2):
        node = CustomRuleNode(
            op=CustomRuleOp.ADD,
            left=node,
            right=CustomRuleNode(op=CustomRuleOp.LITERAL, value=Decimal("0.00")),
        )
    with pytest.raises(RuleInterpreterError, match="MAX_DEPTH"):
        eval_rule_node(node, {})


def test_manifest_sha256_fails_closed(tmp_path: Path):
    with pytest.raises(FileNotFoundError):
        sha256_file(tmp_path / "does_not_exist.csv")

    empty = tmp_path / "empty.csv"
    empty.write_bytes(b"")
    with pytest.raises(ValueError, match="empty"):
        sha256_file(empty)
