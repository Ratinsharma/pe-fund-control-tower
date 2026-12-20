# CLAUDE.md — Project Engineering & Verification Guide

## Repository Overview

`pe-fund-control-tower` (`v0.2.0`) is a local-first, pure-`Decimal` private fund fee, offset, capital-call, and ASC 946 quarter-end close verification platform.

## Non-Negotiable Engineering Rules

1. **Zero `float` in `src/pe_control_tower/core/`**: Every monetary, rate, day-count, power, and XIRR calculation uses `decimal.Decimal`. Verified by `tests/test_no_float_and_security.py::test_zero_float_in_core_ast`.
2. **Zero `eval()` / `exec()`**: Custom LPA rules use `core/rule_interpreter.py` (`MAX_DEPTH=12`, closed `CustomRuleOp` enum, mandatory `RuleBoundaryTest`s).
3. **Fail-Closed Controls**:
   - `core/manifest.py::sha256_file` raises `FileNotFoundError` / `ValueError` on missing or empty files (never returns `"MISSING"`).
   - `core/controls.py` quarantines corrupted trap notices in `CTRL-07B` and keeps `ESCALATED` breaks unresolved in `CTRL-09`.
   - `pipeline.py` computes `ending_cash` via deterministic cash roll-forward (zero `$12M` cash plug).
4. **Security**:
   - `reporting/excel_workpaper.py` & `reporting/exception_report.py` escape leading `=`, `+`, `-`, `@`, `\t`, `\r` via `safe_excel_text` (`CWE-1236`) and write native `Decimal` values.
   - `web/static/app.js` uses zero `innerHTML`.
   - `web/app.py` enforces `Content-Security-Policy` + `X-Content-Type-Options: nosniff` and injects `Settings` via `Depends(get_settings)`.
   - `core/pecheck_store.py` stores all monetary columns in SQLite strictly as `TEXT`.
5. **Test Isolation**: All `pytest` tests must use `tmp_path` and `app.dependency_overrides[get_settings]` so `artifacts/` is never mutated by test runs.

## Key Commands

- `pytest -v` — Run full test suite (AST security, SEC fixtures, Hypothesis properties, Stage B store/API, 22 evals).
- `pe-fee-check demo-sec` — Execute `TZP_2025`, `INSIGHT_2023`, and `EIC_2022` SEC fixtures & generate Excel/PDF exception reports.
- `pe-close run-close` — Run Q3 2026 close pipeline (`Meridian Buyout Fund IV, L.P.`).
- `pe-close eval` — Run 22-case Adversarial & Accounting Eval Scorecard.
- `pe-mcp` — Start read-only MCP server (`verify_fees`, `explain_break`, `list_coverage`, `explore_workbook_tool`, `synthesize_rule_tool`, `list_sec_fixtures_tool`).
