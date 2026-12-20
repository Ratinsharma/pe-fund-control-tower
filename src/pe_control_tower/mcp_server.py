"""Read-only MCP Server exposing deterministic fee verification & agent tools."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

try:
    from mcp.server.mcpserver import MCPServer
except ImportError:
    from mcp.server.fastmcp import FastMCP as MCPServer  # type: ignore[no-redef]

from pe_control_tower.agents.break_detective import investigate_fee_breaks
from pe_control_tower.agents.copilot import answer_verification_question
from pe_control_tower.agents.rule_synthesizer import synthesize_custom_rule
from pe_control_tower.agents.workbook_explorer import explore_workbook
from pe_control_tower.core.fee_verifier import build_rule_shape_snippet, verify_fee_notice
from pe_control_tower.fixtures.sec_cases import get_sec_fixture, list_sec_fixtures
from pe_control_tower.schemas.fee_terms import FeeTermSheet
from pe_control_tower.schemas.verification import NoticeLineItem

mcp = MCPServer("pe-fund-control-tower")


@mcp.tool()
def list_sec_fixtures_tool() -> list[dict[str, str]]:
    """List built-in SEC enforcement test fixtures (TZP 2025, Insight 2023, EIC 2022)."""
    return [
        {
            "case_id": fx.case_id,
            "title": fx.title,
            "sec_order_ref": fx.sec_order_ref,
            "order_date": fx.order_date,
            "returned_to_lps_usd": fx.returned_to_lps_usd,
            "penalty_usd": fx.penalty_usd,
            "error_summary": fx.error_summary,
        }
        for fx in list_sec_fixtures()
    ]


@mcp.tool()
def verify_fees(
    term_sheet_json: str | None = None,
    notice_items_json: str | None = None,
    sec_case_id: str | None = None,
) -> dict[str, Any]:
    """Run deterministic Decimal fee verification on a FeeTermSheet + NoticeLineItems or SEC fixture."""
    if sec_case_id:
        fx = get_sec_fixture(sec_case_id)
        report = verify_fee_notice(fx.term_sheet, fx.notice_items)
        return report.model_dump(mode="json")

    if not term_sheet_json or not notice_items_json:
        raise ValueError("Provide either sec_case_id OR both term_sheet_json and notice_items_json")

    terms = FeeTermSheet.model_validate_json(term_sheet_json)
    raw_items = json.loads(notice_items_json)
    items = [NoticeLineItem.model_validate(r) for r in raw_items]
    report = verify_fee_notice(terms, items)
    return report.model_dump(mode="json")


@mcp.tool()
def explain_break(sec_case_id: str, question: str = "Why did it break?") -> dict[str, Any]:
    """Run Counterfactual Break Detective and Copilot Q&A over a verified report."""
    fx = get_sec_fixture(sec_case_id)
    report = verify_fee_notice(fx.term_sheet, fx.notice_items)
    hypotheses = investigate_fee_breaks(fx.term_sheet, fx.notice_items, report)
    answer = answer_verification_question(report, question)
    return {
        "run_id": report.run_id,
        "answer": answer,
        "hypotheses": [
            {
                "hypothesis_id": h.hypothesis_id,
                "title": h.title,
                "explained_variance": str(h.explained_variance),
                "exact_match": h.exact_match,
                "evidence": h.evidence,
            }
            for h in hypotheses
        ],
    }


@mcp.tool()
def list_coverage(sec_case_id: str) -> dict[str, Any]:
    """Return epistemic CoverageStatus counts and blocking flags for a verification run."""
    fx = get_sec_fixture(sec_case_id)
    report = verify_fee_notice(fx.term_sheet, fx.notice_items)
    return {
        "run_id": report.run_id,
        "items_checked": report.items_checked,
        "verified_full": report.verified_full_count,
        "rounding_delta": report.rounding_delta_count,
        "disagreement": report.disagreement_count,
        "partial": report.partial_count,
        "not_evaluated": report.not_evaluated_count,
        "blocking_flags": report.blocking_flag_count,
        "amendment_status": report.amendment_status.value,
        "non_reliance_notice": report.non_reliance_notice,
    }


@mcp.tool()
def explore_workbook_tool(file_path: str, sheet_name: str | None = None) -> dict[str, Any]:
    """Profile an Excel/CSV workbook and propose column mappings without LLM math."""
    prof = explore_workbook(Path(file_path), sheet_name=sheet_name)
    return {
        "file_name": prof.file_name,
        "file_type": prof.file_type,
        "sheet_names": prof.sheet_names,
        "primary_sheet": prof.primary_sheet,
        "detected_format": prof.detected_format,
        "headers": prof.headers,
        "row_count": prof.row_count,
        "suggested_mapping": prof.suggested_mapping,
        "confidence": prof.confidence,
    }


@mcp.tool()
def synthesize_rule_tool(clause_text: str, target_field: str = "gross_fee") -> dict[str, Any]:
    """Compile a zero-numbers clause snippet into a closed AST + verified boundary tests."""
    req = build_rule_shape_snippet(clause_text, target_field=target_field)
    rule, test_results = synthesize_custom_rule(req)
    return {
        "sanitized_clause": req.clause_text,
        "rule": rule.model_dump(mode="json"),
        "boundary_test_results": test_results,
    }


def main() -> None:
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
