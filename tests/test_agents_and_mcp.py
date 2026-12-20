"""Tests for neuro-symbolic agents (WorkbookExplorer, RuleSynthesizer, Copilot) & 6 MCP tools."""

from __future__ import annotations

from pathlib import Path

from pe_control_tower.agents.copilot import answer_verification_question
from pe_control_tower.agents.rule_synthesizer import synthesize_custom_rule
from pe_control_tower.agents.workbook_explorer import explore_workbook
from pe_control_tower.core.fee_verifier import build_rule_shape_snippet, verify_fee_notice
from pe_control_tower.fixtures.sec_cases import export_sec_fixture_xlsx, get_sec_fixture
from pe_control_tower.mcp_server import (
    explain_break,
    explore_workbook_tool,
    list_coverage,
    list_sec_fixtures_tool,
    synthesize_rule_tool,
    verify_fees,
)


def test_workbook_explorer_and_rule_synthesizer(tmp_path: Path):
    xlsx_path = export_sec_fixture_xlsx("EIC_2022", tmp_path / "eic.xlsx")
    prof = explore_workbook(xlsx_path)
    assert prof.file_type == "XLSX"
    assert prof.confidence == "HIGH"
    assert prof.suggested_mapping["partner_id"] == "partner_id"
    assert prof.suggested_mapping["reported_amount"] == "reported_amount"

    req = build_rule_shape_snippet("Fee is the lesser of $50,000,000 committed capital or 2.0% net invested capital.")
    assert "50,000,000" not in req.clause_text
    assert "<AMOUNT>" in req.clause_text
    rule, results = synthesize_custom_rule(req)
    assert len(results) == 2
    assert all(r["status"] == "PASS" for r in results)

    fx = get_sec_fixture("TZP_2025")
    rep = verify_fee_notice(fx.term_sheet, fx.notice_items)
    ans = answer_verification_question(rep, "Why did it break?")
    assert "120,000.00" in ans


def test_mcp_tools(tmp_path: Path):
    fixtures = list_sec_fixtures_tool()
    assert len(fixtures) == 3

    v = verify_fees(sec_case_id="TZP_2025")
    assert v["disagreement_count"] == 2

    exp = explain_break(sec_case_id="INSIGHT_2023")
    assert any(h["exact_match"] for h in exp["hypotheses"])

    cov = list_coverage(sec_case_id="EIC_2022")
    assert cov["disagreement"] == 2

    xlsx_path = export_sec_fixture_xlsx("TZP_2025", tmp_path / "tzp.xlsx")
    wb_prof = explore_workbook_tool(str(xlsx_path))
    assert wb_prof["confidence"] == "HIGH"

    synth = synthesize_rule_tool("Apply write-down adjustment to invested capital")
    assert len(synth["boundary_test_results"]) == 2
