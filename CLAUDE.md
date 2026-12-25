# CLAUDE.md — Project Engineering & Verification Guide

## Repository Overview

`pe-fund-control-tower` (**Caliper**, `v0.6.0`) checks private fund management fees and offsets against the fund's own terms. It is MIT-licensed, runs on one person's computer and has four views: Overview, Notice Intake, Exception Triage, and Funds & Audit Ledger.

**It is being rebuilt.** Version 0.6.0 gives wrong fees on ordinary cases. Each known error has a strict expected-failure test in `tests/test_known_defects.py`. When you fix one, remove its `defect` mark in the same change. Never take an expected value from the engine: work it out by hand and show the working in the test.

## Non-Negotiable Engineering Rules

1. **Zero `float` in `src/pe_control_tower/core/`**: Every monetary, rate, day-count, fractional bow-factor (`decimal_pow`), Shapley, term-inference, and XIRR calculation uses `decimal.Decimal`. Verified by `tests/test_no_float_and_security.py::test_zero_float_in_core_ast`.
2. **Zero `eval()` / `exec()`**: Custom rules use `core/rule_interpreter.py` (`MAX_DEPTH=12`, closed `CustomRuleOp` enum, mandatory `RuleBoundaryTest`s) or parameterized presets in `core/lpa_templates.py`.
3. **Zero LLM Digits & Strict Epistemic Honesty**:
   - `agents/copilot.py` renders only `{{FACT:...}}` placeholders via deterministic Python.
   - `agents/lpa_extractor.py` verifies both `substring_verified` and `value_in_quote_verified`, and emits advisory warnings (never claimed as an unbreakable firewall).
   - Never use `"all clear"` or `"catch your administrator"` wording; always surface `NOT_EVALUATED` and `AMBIGUOUS_MATCH` explicitly.
4. **Fail-Closed Controls & Security**:
   - `mcp_server.py` confines all file access to `Settings.workspace_sandbox_dir` (`resolve_sandboxed_path`), rejecting `..` traversal and external paths.
   - `core/pecheck_store.py` (`PRAGMA user_version = 3`) stores monetary columns as `TEXT` and requires two different typed names on `exception_signoffs`. There is no login, so never call this two-person approval.
   - `tests/test_no_outside_connections.py` fails if the app connects to another computer. Do not replace it with a fixed value in the interface.
   - `web/static/app.js` uses zero `innerHTML`; `web/app.py` enforces strict `Content-Security-Policy` + `X-Content-Type-Options: nosniff`.
5. **Test Isolation**: All `pytest` tests must use `tmp_path` and `app.dependency_overrides[get_settings]`.

## Key Commands

- `pytest -v` — Run the full test suite. Expected failures are open defects.
- `pe-fee-check benchmark --funds 1000` — Plants errors using the solver's own patterns, so a 100% result is not evidence of accuracy.
- `pe-fee-check demo-sec` — Run three invented examples based on SEC cases.
- `pe-fee-check forecast --case TZP_2025 --cash 15000000` — Lifetime fees & Takahashi–Alexander Next-4Q liquidity forecast.
- `pe-close eval` — Run the 22-case scorecard. It mostly tests the older demo calculation, not `core/fee_verifier.py`.
- `pe-close serve` — Start Caliper workbench at `http://127.0.0.1:8000`.
- `pe-mcp` — Start workspace-sandboxed 7-tool MCP server (`skills/caliper-pe-verifier/SKILL.md`).
