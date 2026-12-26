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

    sec_p = sub.add_parser("demo-sec", help="Run three invented examples based on SEC cases (TZP_2025, INSIGHT_2023, EIC_2022)")
    sec_p.add_argument("--case", default="ALL", help=f"Case ID ({', '.join(SEC_CASE_IDS)}, or ALL)")

    ver_p = sub.add_parser("verify", help="Verify a notice (.xlsx/.csv) against a FeeTermSheet JSON")
    ver_p.add_argument("--terms", required=True, help="Path to FeeTermSheet JSON")
    ver_p.add_argument("--notice", required=True, help="Path to Excel/CSV notice file")
    ver_p.add_argument("--out-dir", default=None, help="Output directory for exception reports")

    exp_p = sub.add_parser("explore", help="Profile an Excel/CSV workbook and propose column mappings")
    exp_p.add_argument("--file", required=True, help="Path to .xlsx or .csv workbook")

    proc_p = sub.add_parser("procurement-pack", help="Write notes on how data is handled (.zip)")
    proc_p.add_argument("--out", default=None, help="Output ZIP path")

    man_p = sub.add_parser("verify-manifest", help="Verify RunManifest SHA-256 integrity against saved JSON")
    man_p.add_argument("--terms", required=True, help="Path to FeeTermSheet JSON")
    man_p.add_argument("--report", required=True, help="Path to FeeVerificationReport JSON")

    fc_p = sub.add_parser("forecast", help="Run lifetime fee & Takahashi-Alexander cash-flow forecast")
    fc_p.add_argument("--case", default="TZP_2025", help="SEC case ID or saved fund_id")
    fc_p.add_argument("--cash", default="15000000.00", help="Available cash buffer for Next-4Q liquidity")

    bm_p = sub.add_parser("benchmark", help="Run 1,000-fund synthetic error-detection & false-alarm benchmark")
    bm_p.add_argument("--funds", type=int, default=1000, help="Number of synthetic funds to evaluate")

    bat_p = sub.add_parser("batch", help="Run SHA-256 deduplicated batch inbox check")
    bat_p.add_argument("--inbox", required=True, help="Path to inbox directory")
    bat_p.add_argument("--outbox", required=True, help="Path to outbox directory")
    bat_p.add_argument("--force", action="store_true", help="Reprocess duplicate SHA-256 files")

    wild_p = sub.add_parser(
        "validate-wild",
        help="Check four invented administrator layouts (USD, EUR, GBP and a single-investor PDF) end to end",
    )
    wild_p.add_argument("--out-dir", default=None, help="Output directory for generated notices and live-formula workpapers")

    tie_p = sub.add_parser(
        "pilot-tieout",
        help="Verify a real admin notice and tie live-formula .xlsx against a controller sign-off sheet",
    )
    tie_p.add_argument("--terms", required=True, help="Path to FeeTermSheet JSON")
    tie_p.add_argument("--notice", required=True, help="Path to admin notice (.xlsx/.csv/.pdf)")
    tie_p.add_argument("--signoff", required=True, help="Path to controller sign-off schedule (.xlsx/.csv)")
    tie_p.add_argument("--out-dir", default=None, help="Output directory for live-formula workpaper")
    tie_p.add_argument("--locale", default=None, help="Optional US or EU decimal locale")
    tie_p.add_argument("--anonymize", action="store_true", help="Mask fund and partner identifiers in exports")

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
        print(f"Data handling notes written to: {out}")
        return 0

    if args.command == "verify-manifest":
        terms_payload = json.loads(Path(args.terms).read_text(encoding="utf-8"))
        report_payload = json.loads(Path(args.report).read_text(encoding="utf-8"))
        res = verify_report_manifest(terms_payload, report_payload)
        if res.get("status") == "OLDER_CHECKSUM":
            print(
                "This report has an older checksum. It does not cover individual lines.",
                file=sys.stderr,
            )
            print(json.dumps(res, indent=2))
            return 3
        print(json.dumps(res, indent=2))
        return 0 if res["intact"] else 2

    if args.command == "forecast":
        from decimal import Decimal
        from pe_control_tower.core.forecast import (
            build_portfolio_liquidity_view,
            forecast_lifetime_fees,
            forecast_takahashi_alexander,
        )
        from pe_control_tower.core.money import ZERO, D, q_cents

        store = PeCheckStore(settings.pecheck_db_path)
        key = args.case.strip()
        if key.upper() in SEC_CASE_IDS:
            terms = get_sec_fixture(key.upper()).term_sheet
        else:
            found = [FeeTermSheet.model_validate(f["term_sheet"]) for f in store.list_funds() if f["fund_id"].upper() == key.upper()]
            if not found:
                raise ValueError(f"Unknown fund or SEC case: {args.case}")
            terms = found[0]
        comm = sum((p.commitment_usd for p in terms.partners), ZERO)
        unf = q_cents(comm * Decimal("0.45"))
        nav = q_cents(comm * Decimal("0.60"))
        fee_fc = forecast_lifetime_fees(terms)
        cf_fc = forecast_takahashi_alexander(terms, starting_unfunded=unf, starting_nav=nav)
        liq = build_portfolio_liquidity_view([cf_fc], available_cash=q_cents(D(args.cash)))
        print(json.dumps({
            "fund_id": terms.fund_id,
            "currency": terms.currency,
            "total_net_fees_remaining": str(fee_fc.total_net_fees),
            "lp_fee_drag_pct": str(fee_fc.lp_fee_drag_pct),
            "next_4q_calls_low": str(cf_fc.next_4q_calls_low),
            "next_4q_calls_base": str(cf_fc.next_4q_calls_base),
            "next_4q_calls_high": str(cf_fc.next_4q_calls_high),
            "next_4q_distributions_base": str(cf_fc.next_4q_distributions_base),
            "liquidity_view": liq,
        }, indent=2))
        return 0

    if args.command == "benchmark":
        from pe_control_tower.benchmarks.thousand_fund_benchmark import run_thousand_fund_benchmark

        res = run_thousand_fund_benchmark(num_funds=args.funds)
        print(json.dumps(res, indent=2))
        return 0 if res["passed_95pct_gate"] else 2

    if args.command == "batch":
        from pe_control_tower.automation.inbox_runner import run_inbox_batch

        inbox = Path(args.inbox)
        files = sorted(
            p for p in inbox.iterdir() if p.is_file() and p.suffix.lower() in (".xlsx", ".xlsm", ".csv", ".pdf")
        )
        store = PeCheckStore(settings.pecheck_db_path)
        res = run_inbox_batch(files, store, Path(args.outbox), force=args.force)
        print(json.dumps(res, indent=2))
        return 0

    if args.command == "validate-wild":
        from pe_control_tower.core.notice_parser import extract_staged_pdf_notice
        from pe_control_tower.fixtures.wild_admin_cases import generate_wild_admin_cases
        from pe_control_tower.schemas.verification import ItemCategory, NoticeLineItem

        out_dir = Path(args.out_dir) if args.out_dir else settings.artifacts_dir / "wild_validation"
        notices_dir = out_dir / "notices"
        reports_dir = out_dir / "workpapers"
        reports_dir.mkdir(parents=True, exist_ok=True)
        cases = generate_wild_admin_cases(notices_dir)

        all_ok = True
        print("=" * 78)
        print("CALIPER v0.6.0 — WILD-FORMAT ADMIN NOTICE VALIDATION")
        print("=" * 78)
        for case, fpath in cases:
            if fpath.suffix.lower() == ".pdf":
                staged = extract_staged_pdf_notice(fpath)
                items = [
                    NoticeLineItem(
                        item_id=row["item_id"],
                        partner_id=row["partner_id"],
                        category=ItemCategory(row["category"]),
                        reported_amount=row["reported_amount"],
                    )
                    for row in staged["staged_items"]
                ]
            else:
                imp = import_notice_file(fpath)
                items = imp.items
            rep = verify_fee_notice(case.term_sheet, items, input_files=[fpath])
            wp_path = reports_dir / f"{case.case_id}_workpaper.xlsx"
            build_fee_exception_excel(rep, wp_path)

            ok = (
                rep.verification_status == case.expected_status
                and rep.disagreement_count == case.expected_disagreements
                and rep.total_material_variance == case.expected_variance
                and rep.total_abs_material_variance == case.expected_abs_variance
            )
            all_ok = all_ok and ok
            tag = "PASS" if ok else "FAIL"
            print(
                f"[{tag}] {case.case_id} ({case.administrator}) | "
                f"status={rep.verification_status.value} | "
                f"breaks={rep.disagreement_count} | "
                f"gross={rep.currency} {rep.total_abs_material_variance:,.2f} | "
                f"net={rep.currency} {rep.total_material_variance:,.2f} | "
                f"workpaper={wp_path}"
            )
        print("=" * 78)
        print(f"Summary: {'ALL 4/4 PASSED' if all_ok else 'FAILURES DETECTED'}")
        return 0 if all_ok else 1

    if args.command == "pilot-tieout":
        from pe_control_tower.core.controller_tieout import reconcile_against_controller_signoff
        from pe_control_tower.core.notice_parser import extract_staged_pdf_notice
        from pe_control_tower.schemas.verification import ItemCategory, NoticeLineItem

        terms = FeeTermSheet.model_validate_json(Path(args.terms).read_text(encoding="utf-8"))
        notice_path = Path(args.notice)
        signoff_path = Path(args.signoff)
        if notice_path.suffix.lower() == ".pdf":
            staged = extract_staged_pdf_notice(notice_path)
            items = [
                NoticeLineItem(
                    item_id=row["item_id"],
                    partner_id=row["partner_id"],
                    category=ItemCategory(row["category"]),
                    reported_amount=row["reported_amount"],
                )
                for row in staged["staged_items"]
            ]
        else:
            imp = import_notice_file(notice_path, locale=args.locale)
            items = imp.items

        rep = verify_fee_notice(terms, items, input_files=[notice_path])
        out_dir = Path(args.out_dir) if args.out_dir else settings.artifacts_dir / "pilot_tieouts"
        wp_path = out_dir / f"{rep.run_id}_workpaper.xlsx"
        pdf_path = out_dir / f"{rep.run_id}_report.pdf"
        build_fee_exception_excel(rep, wp_path, anonymize=args.anonymize)
        build_fee_exception_pdf(rep, pdf_path, anonymize=args.anonymize)

        tieout = reconcile_against_controller_signoff(
            terms, rep, signoff_path, wp_path, locale=args.locale
        )
        print(json.dumps({
            "verification_status": rep.verification_status.value,
            "disagreement_count": rep.disagreement_count,
            "total_material_variance": str(rep.total_material_variance),
            "total_abs_material_variance": str(rep.total_abs_material_variance),
            "material_variance_by_category": {
                k: str(v) for k, v in rep.material_variance_by_category.items()
            },
            "pdf_path": str(pdf_path),
            "tieout": tieout.to_dict(),
        }, indent=2))
        return 0 if tieout.status == "TIED_TO_PENNY" else 2

    return 1


if __name__ == "__main__":
    sys.exit(main())
