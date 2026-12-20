"""Tests for Intake/Explain/Forecast/Control & 5 workspace-sandboxed MCP tools."""

from __future__ import annotations

from pathlib import Path

import pytest

from pe_control_tower.agents.copilot import answer_verification_question
from pe_control_tower.agents.workbook_explorer import explore_workbook
from pe_control_tower.core.fee_verifier import build_rule_shape_snippet, verify_fee_notice
from pe_control_tower.core.lpa_templates import build_clause_preset
from pe_control_tower.fixtures.sec_cases import export_sec_fixture_xlsx, get_sec_fixture
from pe_control_tower.mcp_server import (
    explain_notice_breaks,
    forecast_fund_and_liquidity,
    inspect_notice_intake,
    portfolio_control_summary,
    resolve_sandboxed_path,
    verify_fund_notice,
)


def test_workbook_explorer_and_clause_presets(tmp_path: Path):
    xlsx_path = export_sec_fixture_xlsx("EIC_2022", tmp_path / "eic.xlsx")
    prof = explore_workbook(xlsx_path)
    assert prof.file_type == "XLSX"
    assert prof.confidence == "HIGH"
    assert prof.suggested_mapping["partner_id"] == "partner_id"

    req = build_rule_shape_snippet("Fee is the lesser of $50,000,000 committed capital or 2.0% net invested capital.")
    assert "50,000,000" not in req.clause_text
    assert "<AMOUNT>" in req.clause_text
    rule, results = build_clause_preset("LESSER_OF_COMMITTED_INVESTED")
    assert len(results) == 2
    assert all(r["status"] == "PASS" for r in results)

    fx = get_sec_fixture("TZP_2025")
    rep = verify_fee_notice(fx.term_sheet, fx.notice_items)
    ans = answer_verification_question(rep, "Why did it break?")
    assert "120,000.00" in ans


def test_mcp_five_tools_and_workspace_sandbox(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    ws = tmp_path / "workspace"
    ws.mkdir()
    monkeypatch.setenv("CALIPER_WORKSPACE_DIR", str(ws))

    # Path traversal & outside absolute path rejected
    with pytest.raises(PermissionError):
        resolve_sandboxed_path("../outside.xlsx", ws)
    with pytest.raises(PermissionError):
        resolve_sandboxed_path(str(tmp_path / "outside.xlsx"), ws)

    export_sec_fixture_xlsx("TZP_2025", ws / "tzp.xlsx")
    prof = inspect_notice_intake("tzp.xlsx")
    assert prof["file_name"] == "tzp.xlsx"
    assert "ilpa_v2_check" in prof

    v = verify_fund_notice("TZP_2025")
    assert v["disagreement_count"] == 2

    exp = explain_notice_breaks("INSIGHT_2023")
    assert exp["zero_digit_template_verified"] is True
    assert any(h["exact_match"] for h in exp["hypotheses"])

    fc = forecast_fund_and_liquidity("EIC_2022")
    assert float(fc["next_4q_calls_high"]) >= float(fc["next_4q_calls_base"])

    ctrl = portfolio_control_summary(available_cash="10000000.00")
    assert "portfolio_rollup" in ctrl
