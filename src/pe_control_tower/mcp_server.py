"""Workspace-Sandboxed 5-Tool MCP Server for Caliper (Private Fund Fee & Liquidity)."""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path
from typing import Any

try:
    from mcp.server.mcpserver import MCPServer
except ImportError:
    from mcp.server.fastmcp import FastMCP as MCPServer  # type: ignore[no-redef]

from pe_control_tower.agents.break_detective import investigate_fee_breaks
from pe_control_tower.agents.copilot import select_template_and_facts
from pe_control_tower.automation.inbox_runner import run_inbox_batch
from pe_control_tower.config import get_settings
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.forecast import (
    forecast_lifetime_fees,
    forecast_takahashi_alexander,
)
from pe_control_tower.core.micro_tools import validate_ilpa_v1_to_v2
from pe_control_tower.core.money import ZERO, D, q_cents
from pe_control_tower.core.notice_parser import extract_staged_pdf_notice
from pe_control_tower.core.pecheck_store import PeCheckStore
from pe_control_tower.fixtures.sec_cases import get_sec_fixture, SEC_CASE_IDS
from pe_control_tower.importers.excel_csv_importer import import_notice_file, inspect_raw_workbook
from pe_control_tower.schemas.fee_terms import FeeTermSheet

mcp = MCPServer("caliper-pe-verifier")


def resolve_sandboxed_path(relative_path: str, workspace_root: Path | None = None) -> Path:
    """Resolve `relative_path` strictly inside `workspace_root`; reject escapes."""
    root = (workspace_root or get_settings().workspace_sandbox_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    raw = Path(relative_path)
    if raw.is_absolute():
        raise PermissionError(f"Absolute paths are forbidden outside MCP workspace: {relative_path}")
    candidate = (root / raw).resolve()
    if not candidate.is_relative_to(root):
        raise PermissionError(f"Path traversal outside MCP workspace rejected: {relative_path}")
    return candidate


def _resolve_terms(fund_id_or_sec_case: str, store: PeCheckStore) -> tuple[FeeTermSheet, list[Any] | None]:
    key = fund_id_or_sec_case.strip()
    if key.upper() in SEC_CASE_IDS:
        fx = get_sec_fixture(key.upper())
        return fx.term_sheet, fx.notice_items
    for f in store.list_funds():
        if f["fund_id"].upper() == key.upper():
            return FeeTermSheet.model_validate(f["term_sheet"]), None
    raise ValueError(f"Unknown fund_id or SEC fixture: {fund_id_or_sec_case}")


@mcp.tool()
def inspect_notice_intake(relative_path: str) -> dict[str, Any]:
    """Job 1 (Intake): Profile a PDF/Excel/CSV notice strictly inside the MCP workspace folder."""
    target = resolve_sandboxed_path(relative_path)
    if not target.exists():
        raise FileNotFoundError(f"File not found inside workspace: {relative_path}")
    if target.suffix.lower() == ".pdf":
        return extract_staged_pdf_notice(target)
    prof = inspect_raw_workbook(target)
    ilpa_check = validate_ilpa_v1_to_v2(prof.get("headers", []))
    return {**prof, "ilpa_v2_check": ilpa_check}


@mcp.tool()
def verify_fund_notice(
    fund_id_or_sec_case: str,
    relative_notice_path: str | None = None,
) -> dict[str, Any]:
    """Job 2 (Verify): Run pure-Decimal fee, offset, call & equalization verification."""
    settings = get_settings()
    store = PeCheckStore(settings.pecheck_db_path)
    terms, default_items = _resolve_terms(fund_id_or_sec_case, store)

    input_files: list[Path] = []
    if relative_notice_path:
        target = resolve_sandboxed_path(relative_notice_path)
        imp = import_notice_file(target)
        items = imp.items
        input_files.append(target)
    elif default_items is not None:
        items = default_items
    else:
        raise ValueError("Provide relative_notice_path when verifying a saved fund.")

    report = verify_fee_notice(terms, items, input_files=input_files)
    store.save_fund(terms)
    store.save_report(report, term_sheet=terms)
    return report.model_dump(mode="json")


@mcp.tool()
def explain_notice_breaks(
    run_id_or_sec_case: str,
    question: str = "Why did it break?",
) -> dict[str, Any]:
    """Job 3 (Explain): Run 175-combo break solver, Shapley split, and zero-digit summary."""
    settings = get_settings()
    store = PeCheckStore(settings.pecheck_db_path)

    key = run_id_or_sec_case.strip()
    if key.upper() in SEC_CASE_IDS:
        fx = get_sec_fixture(key.upper())
        terms = fx.term_sheet
        items = fx.notice_items
        report = verify_fee_notice(terms, items)
    else:
        rec = store.get_report_record(key)
        if not rec or not rec[1]:
            raise ValueError(f"Stored run with term sheet not found: {run_id_or_sec_case}")
        report, ts_dict = rec
        terms = FeeTermSheet.model_validate(ts_dict)
        from pe_control_tower.schemas.verification import NoticeLineItem

        items = [
            NoticeLineItem(
                item_id=it.item_id,
                partner_id=it.partner_id,
                category=it.category,
                reported_amount=it.reported_amount,
                source_ref=it.source_ref,
            )
            for it in report.items
        ]

    hyps = investigate_fee_breaks(terms, items, report)
    tpl = select_template_and_facts(report, question, hypotheses=hyps)
    return {
        "run_id": report.run_id,
        "template_id": tpl.template_id,
        "zero_digit_template_verified": tpl.zero_digit_template_verified,
        "answer": tpl.rendered_answer,
        "hypotheses": [
            {
                "hypothesis_id": h.hypothesis_id,
                "title": h.title,
                "factor_count": h.factor_count,
                "exact_match": h.exact_match,
                "ambiguous_tie": h.ambiguous_tie,
                "explained_variance": str(h.explained_variance),
                "evidence": h.evidence,
                "shapley": (
                    {
                        "shares": {k: str(v) for k, v in h.shapley.shapley_shares.items()},
                        "standalone": {k: str(v) for k, v in h.shapley.standalone_effects.items()},
                        "interaction_effect": str(h.shapley.interaction_effect),
                        "residual": str(h.shapley.residual),
                    }
                    if h.shapley
                    else None
                ),
            }
            for h in hyps
        ],
    }


@mcp.tool()
def forecast_fund_and_liquidity(
    fund_id_or_sec_case: str,
    starting_unfunded: str | None = None,
    starting_nav: str | None = None,
) -> dict[str, Any]:
    """Job 4 (Forecast): Pure-Decimal lifetime fee schedule & Takahashi-Alexander cash-flow bands."""
    settings = get_settings()
    store = PeCheckStore(settings.pecheck_db_path)
    terms, _ = _resolve_terms(fund_id_or_sec_case, store)

    comm = sum((p.commitment_usd for p in terms.partners), ZERO)
    unf = q_cents(D(starting_unfunded)) if starting_unfunded else q_cents(comm * Decimal("0.45"))
    nav = q_cents(D(starting_nav)) if starting_nav else q_cents(comm * Decimal("0.60"))

    fee_fc = forecast_lifetime_fees(terms)
    cf_fc = forecast_takahashi_alexander(terms, starting_unfunded=unf, starting_nav=nav)
    return {
        "fund_id": terms.fund_id,
        "currency": terms.currency,
        "total_net_fees_remaining": str(fee_fc.total_net_fees),
        "lp_fee_drag_pct": str(fee_fc.lp_fee_drag_pct),
        "next_4q_calls_low": str(cf_fc.next_4q_calls_low),
        "next_4q_calls_base": str(cf_fc.next_4q_calls_base),
        "next_4q_calls_high": str(cf_fc.next_4q_calls_high),
        "next_4q_distributions_base": str(cf_fc.next_4q_distributions_base),
        "assumptions": cf_fc.assumptions,
    }


@mcp.tool()
def portfolio_control_summary(
    inbox_subfolder: str | None = None,
    available_cash: str = "0.00",
) -> dict[str, Any]:
    """Job 5 (Control): Run workspace-sandboxed batch inbox (optional) & return portfolio rollup."""
    settings = get_settings()
    store = PeCheckStore(settings.pecheck_db_path)
    batch_res: dict[str, Any] | None = None
    if inbox_subfolder:
        inbox_dir = resolve_sandboxed_path(inbox_subfolder)
        if inbox_dir.is_dir():
            files = sorted(
                p for p in inbox_dir.iterdir() if p.is_file() and p.suffix.lower() in (".xlsx", ".xlsm", ".csv", ".pdf")
            )
            outbox = resolve_sandboxed_path("outbox")
            batch_res = run_inbox_batch(files, store, outbox)

    rollup = store.get_portfolio_rollup(available_cash=q_cents(D(available_cash)))
    return {"batch_result": batch_res, "portfolio_rollup": rollup}


def main() -> None:
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
