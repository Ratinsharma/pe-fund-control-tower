"""Security, Zero-Float AST, Fail-Closed Manifest, CWE-1236, and CSP Tests."""

from __future__ import annotations

import ast
from decimal import Decimal
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from pe_control_tower.config import Settings, get_settings
from pe_control_tower.core.manifest import sha256_file
from pe_control_tower.core.rule_interpreter import (
    MAX_DEPTH,
    RuleInterpreterError,
    eval_rule_node,
)
from pe_control_tower.fixtures.sec_cases import get_sec_fixture
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.reporting.excel_workpaper import safe_excel_text
from pe_control_tower.reporting.exception_report import build_fee_exception_excel
from pe_control_tower.schemas.fee_terms import CustomRuleNode, CustomRuleOp
from pe_control_tower.web.app import app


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


def test_cwe_1236_excel_formula_injection_escaping(tmp_path: Path):
    for dangerous in ("=CMD|'/C calc'!A0", "+1+1", "-2+3", "@SUM(A1:A2)", "\tcmd", "\rcmd"):
        escaped = safe_excel_text(dangerous)
        assert escaped.startswith("'"), f"Expected leading quote for {dangerous!r}"

    # Verify exception report escapes malicious source_ref strings
    fx = get_sec_fixture("TZP_2025")
    bad_ref = fx.notice_items[0].source_ref.model_copy(update={"file_name": '=HYPERLINK("http://evil","click")'})
    poisoned_items = [
        fx.notice_items[0].model_copy(update={"source_ref": bad_ref}),
        *fx.notice_items[1:],
    ]
    rep = verify_fee_notice(fx.term_sheet, poisoned_items)
    out_xlsx = tmp_path / "cwe1236.xlsx"
    build_fee_exception_excel(rep, out_xlsx)

    wb = openpyxl.load_workbook(out_xlsx, data_only=False)
    ws = wb["2_Item_Exceptions"]
    cell_val = ws["L2"].value
    assert isinstance(cell_val, str)
    assert cell_val.startswith("'=HYPERLINK")


def test_zero_inner_html_in_frontend_js():
    js_path = Path("src/pe_control_tower/web/static/app.js")
    js_text = js_path.read_text(encoding="utf-8")
    assert ".innerHTML" not in js_text
    assert "outerHTML" not in js_text


def test_csp_and_nosniff_headers(tmp_path: Path):
    test_cfg = Settings(
        data_dir=tmp_path / "data",
        artifacts_dir=tmp_path / "artifacts",
        pecheck_db_path=tmp_path / "artifacts" / "fund_state.pecheck",
    )
    app.dependency_overrides[get_settings] = lambda: test_cfg
    try:
        client = TestClient(app)
        res = client.get("/api/health")
        assert res.status_code == 200
        assert "default-src 'self'" in res.headers.get("Content-Security-Policy", "")
        assert res.headers.get("X-Content-Type-Options") == "nosniff"
    finally:
        app.dependency_overrides.clear()
