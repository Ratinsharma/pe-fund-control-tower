"""CLI entry points (`pe-close` and `pe-fee-check`) for PE Fund Control Tower."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from pe_control_tower.agents.break_detective import investigate_fee_breaks
from pe_control_tower.agents.workbook_explorer import explore_workbook
from pe_control_tower.config import get_settings
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.manifest import verify_report_manifest
from pe_control_tower.core.pecheck_store import PeCheckStore
from pe_control_tower.fixtures.sec_cases import SEC_CASE_IDS, get_sec_fixture, list_sec_fixtures
from pe_control_tower.importers.excel_csv_importer import import_notice_file
from pe_control_tower.pipeline import run_quarter_end_close
from pe_control_tower.procurement.bundle import build_procurement_zip
from pe_control_tower.reporting.exception_report import (
    build_fee_exception_excel,
    build_fee_exception_pdf,
)
from pe_control_tower.schemas.fee_terms import FeeTermSheet


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="pe-close",
        description="PE Fund Control Tower — Quarter-End Close, Waterfall & Recon CLI",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("run-close", help="Run full Q3 2026 close, Excel workpaper, ILPA PDFs & audit log")
    sub.add_parser("eval", help="Run the 22-case Adversarial & Accounting Eval Scorecard")

    serve_p = sub.add_parser("serve", help="Launch FastAPI Control Tower Web UI")
    serve_p.add_argument("--host", default="127.0.0.1")
    serve_p.add_argument("--port", type=int, default=8000)

    args = parser.parse_args(argv)
    settings = get_settings()

    if args.command == "run-close":
        pkg = run_quarter_end_close(settings)
        passed = sum(1 for c in pkg.controls if c.passed)
        print(f"[{pkg.run_id}] {pkg.fund_name} ({pkg.quarter_label})")
        print(f"  Close Status : {pkg.close_status}")
        print(f"  Fund NAV     : ${pkg.fund_nav:,.2f}")
        print(f"  Portfolio FV : ${pkg.total_portfolio_fv:,.2f}")
        print(f"  Ending Cash  : ${pkg.ending_cash:,.2f}")
        print(f"  HLBV Carry   : ${pkg.waterfall.hlbv_accrued_carry_itd:,.2f}")
        print(f"  Controls     : {passed}/{len(pkg.controls)} passed")
        print(f"  Workpaper    : {pkg.workpaper_path}")
        print(f"  ILPA PDFs    : {len(pkg.ilpa_pdf_paths)} statements generated")
        return 0

    if args.command == "eval":
        from pe_control_tower.eval_runner import print_eval_scorecard, run_all_evals

        report = run_all_evals(settings)
        print_eval_scorecard(report)
        return 0 if report["failed"] == 0 else 1

    if args.command == "serve":
        import uvicorn

        uvicorn.run("pe_control_tower.web.app:app", host=args.host, port=args.port, reload=False)
        return 0

    return 1


def fee_check_main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="pe-fee-check",
        description="Self-Serve Pure-Decimal Private Fund Fee, Offset & Capital-Call Verifier",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    sec_p = sub.add_parser("demo-sec", help="Run SEC enforcement fixtures (TZP_2025, INSIGHT_2023, EIC_2022)")
    sec_p.add_argument("--case", default="ALL", help=f"Case ID ({', '.join(SEC_CASE_IDS)}, or ALL)")

    ver_p = sub.add_parser("verify", help="Verify a notice (.xlsx/.csv) against a FeeTermSheet JSON")
    ver_p.add_argument("--terms", required=True, help="Path to FeeTermSheet JSON")
    ver_p.add_argument("--notice", required=True, help="Path to Excel/CSV notice file")
    ver_p.add_argument("--out-dir", default=None, help="Output directory for exception reports")

    exp_p = sub.add_parser("explore", help="Profile an Excel/CSV workbook and propose column mappings")
    exp_p.add_argument("--file", required=True, help="Path to .xlsx or .csv workbook")

    proc_p = sub.add_parser("procurement-pack", help="Generate Procurement-in-a-Box security ZIP")
    proc_p.add_argument("--out", default=None, help="Output ZIP path")

    man_p = sub.add_parser("verify-manifest", help="Verify RunManifest SHA-256 integrity against saved JSON")
    man_p.add_argument("--terms", required=True, help="Path to FeeTermSheet JSON")
    man_p.add_argument("--report", required=True, help="Path to FeeVerificationReport JSON")

    args = parser.parse_args(argv)
    settings = get_settings()
    settings.ensure_dirs()

    if args.command == "demo-sec":
        targets = (
            list_sec_fixtures()
            if args.case.strip().upper() == "ALL"
            else [get_sec_fixture(args.case)]
        )
        store = PeCheckStore(settings.pecheck_db_path)
        for fx in targets:
            rep = verify_fee_notice(fx.term_sheet, fx.notice_items)
            hyps = investigate_fee_breaks(fx.term_sheet, fx.notice_items, rep)
            store.save_report(rep)
            xlsx_p = settings.artifacts_dir / "exception_reports" / f"{fx.case_id}_exception_report.xlsx"
            pdf_p = settings.artifacts_dir / "exception_reports" / f"{fx.case_id}_exception_report.pdf"
            build_fee_exception_excel(rep, xlsx_p)
            build_fee_exception_pdf(rep, pdf_p)
            exact_causes = [h.title for h in hyps if h.exact_match]
            print(f"[{fx.case_id}] {fx.title} ({fx.sec_order_ref})")
            print(f"  Items Checked : {rep.items_checked} | Disagreements: {rep.disagreement_count}")
            print(f"  Material Var  : ${rep.total_material_variance:,.2f}")
            print(f"  Root Cause(s) : {', '.join(exact_causes) if exact_causes else 'None'}")
            print(f"  Manifest SHA  : {rep.manifest_sha256}")
            print(f"  Reports       : {xlsx_p} | {pdf_p}")
        return 0

    if args.command == "verify":
        terms = FeeTermSheet.model_validate_json(Path(args.terms).read_text(encoding="utf-8"))
        notice_path = Path(args.notice)
        imp = import_notice_file(notice_path)
        rep = verify_fee_notice(terms, imp.items, input_files=[notice_path])
        out_dir = Path(args.out_dir) if args.out_dir else settings.artifacts_dir / "exception_reports"
        xlsx_p = out_dir / f"{rep.run_id}_exception_report.xlsx"
        pdf_p = out_dir / f"{rep.run_id}_exception_report.pdf"
        build_fee_exception_excel(rep, xlsx_p)
        build_fee_exception_pdf(rep, pdf_p)
        print(json.dumps(rep.model_dump(mode="json"), indent=2))
        return 0

    if args.command == "explore":
        prof = explore_workbook(Path(args.file))
        print(json.dumps({
            "file_name": prof.file_name,
            "detected_format": prof.detected_format,
            "sheet_names": prof.sheet_names,
            "row_count": prof.row_count,
            "suggested_mapping": prof.suggested_mapping,
            "confidence": prof.confidence,
        }, indent=2))
        return 0

    if args.command == "procurement-pack":
        out = Path(args.out) if args.out else settings.artifacts_dir / "procurement_in_a_box.zip"
        build_procurement_zip(out)
        print(f"Procurement-in-a-Box ZIP written to: {out}")
        return 0

    if args.command == "verify-manifest":
        terms_payload = json.loads(Path(args.terms).read_text(encoding="utf-8"))
        report_payload = json.loads(Path(args.report).read_text(encoding="utf-8"))
        res = verify_report_manifest(terms_payload, report_payload)
        print(json.dumps(res, indent=2))
        return 0 if res["intact"] else 2

    return 1


if __name__ == "__main__":
    sys.exit(main())
