# CLAUDE.md — Project Engineering & Verification Guide

## Repository Overview

`pe-fund-control-tower` (**Caliper**, `v0.5.0`) is a free, MIT-licensed, local-first, pure-`Decimal` private fund fee, cash-flow, and liquidity workbench (2026 Left-Rail Financial OS) organized around **Five User Jobs**: Intake, Verify, Explain, Forecast, and Control.

## Non-Negotiable Engineering Rules

1. **Zero `float` in `src/pe_control_tower/core/`**: Every monetary, rate, day-count, fractional bow-factor (`decimal_pow`), Shapley, term-inference, and XIRR calculation uses `decimal.Decimal`. Verified by `tests/test_no_float_and_security.py::test_zero_float_in_core_ast`.
2. **Zero `eval()` / `exec()`**: Custom rules use `core/rule_interpreter.py` (`MAX_DEPTH=12`, closed `CustomRuleOp` enum, mandatory `RuleBoundaryTest`s) or parameterized presets in `core/lpa_templates.py`.
3. **Zero LLM Digits & Strict Epistemic Honesty**:
   - `agents/copilot.py` renders only `{{FACT:...}}` placeholders via deterministic Python.
   - `agents/lpa_extractor.py` verifies both `substring_verified` and `value_in_quote_verified`, and emits advisory warnings (never claimed as an unbreakable firewall).
   - Never use `"all clear"` or `"catch your administrator"` wording; always surface `NOT_EVALUATED` and `AMBIGUOUS_MATCH` explicitly.
4. **Fail-Closed Controls & Security**:
   - `mcp_server.py` confines all file access to `Settings.workspace_sandbox_dir` (`resolve_sandboxed_path`), rejecting `..` traversal and external paths.
   - `core/pecheck_store.py` (`PRAGMA user_version = 3`) stores monetary columns as `TEXT` and enforces `preparer != reviewer` on Four-Eyes `exception_signoffs`.
   - `web/static/app.js` uses zero `innerHTML`; `web/app.py` enforces strict `Content-Security-Policy` + `X-Content-Type-Options: nosniff`.
5. **Test Isolation**: All `pytest` tests must use `tmp_path` and `app.dependency_overrides[get_settings]`.

## Key Commands

- `pytest -v` — Run full test suite (40 tests).
- `pe-fee-check benchmark --funds 1000` — 1,000-fund synthetic injected-error & false-alarm benchmark.
- `pe-fee-check demo-sec` — Execute `TZP_2025`, `INSIGHT_2023`, and `EIC_2022` SEC fixtures.
- `pe-fee-check forecast --case TZP_2025 --cash 15000000` — Lifetime fees & Takahashi–Alexander Next-4Q liquidity forecast.
- `pe-close eval` — Run 22-case Adversarial & Accounting Eval Scorecard.
- `pe-close serve` — Start Caliper workbench at `http://127.0.0.1:8000`.
- `pe-mcp` — Start workspace-sandboxed 5-tool MCP server (`skills/caliper-pe-verifier/SKILL.md`).
