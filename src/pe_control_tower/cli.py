"""CLI entry point for PE Fund Control Tower."""

from __future__ import annotations

import argparse
import sys

from pe_control_tower.config import get_settings
from pe_control_tower.pipeline import run_quarter_end_close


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
        print(f"  Controls     : {passed}/{len(pkg.controls)} passed (Maker-Checker gate active)")
        print(f"  Workpaper    : {pkg.workpaper_path}")
        print(f"  ILPA PDFs    : {len(pkg.ilpa_pdf_paths)} statements generated")
        return 0

    if args.command == "eval":
        from pe_control_tower.eval_runner import run_all_evals, print_eval_scorecard

        report = run_all_evals(settings)
        print_eval_scorecard(report)
        return 0 if report["failed"] == 0 else 1

    if args.command == "serve":
        import uvicorn

        uvicorn.run("pe_control_tower.web.app:app", host=args.host, port=args.port, reload=False)
        return 0

    return 1


if __name__ == "__main__":
    sys.exit(main())
