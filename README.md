# PE Fund Control Tower (`v0.2.0`)

**Self-Serve, Local-First, Neuro-Symbolic Agentic Private Fund Fee, Offset & Quarter-End Close Verification Platform (ILPA v2.0 / AIFMD II / ASC 946)**

> **Non-Reliance Oversight Evidence**: Automated mathematical tie-out against user-supplied fee terms. Not an audit, certification, or legal opinion.

## Core Architecture & Hard Invariants

1. **Zero `float` in Accounting Core (`src/pe_control_tower/core/`)**: Pure `decimal.Decimal` arithmetic (`decimal_pow`, `day_count_fraction`, `largest_remainder_allocate`, pure-Decimal bisection `compute_xirr`), enforced by AST CI tests (`tests/test_no_float_and_security.py`).
2. **Zero `eval()` / `exec()`**: Custom LPA rules compile into a closed AST and run in a bounded (`MAX_DEPTH=12`) tree-walking Decimal interpreter (`core/rule_interpreter.py`) with mandatory boundary tests.
3. **Zero LLM Math & Local-First Privacy**: `LLM_PROVIDER` defaults to `"none"`. All monetary verification runs locally; zero client data leaves the machine.
4. **Epistemic Honesty & Fail-Closed Controls**: Emits `CoverageStatus` (`VERIFIED_FULL`, `DISAGREEMENT`, `PARTIAL`, `NOT_EVALUATED`), separates `ROUNDING_CONVENTION_DELTA` from `MATERIAL_DISAGREEMENT`, and flags `POLICY_JUDGMENT_REQUIRED` / `AMBIGUOUS_MATCH` / `MISSING_DISCLOSURE` without guessing.
5. **Security Hygiene**: `CWE-1236` Excel formula-injection escaping (`safe_excel_text`), native `Decimal` Excel writes, zero `innerHTML` in `app.js`, strict `Content-Security-Policy` + `X-Content-Type-Options: nosniff` headers, and `TEXT`-only Decimal storage in SQLite `.pecheck` state.

## Quickstart Commands

```bash
# Install editable package with dev dependencies
pip install -e ".[dev]" --no-build-isolation --no-deps

# Run all SEC enforcement fixtures (TZP 2025, Insight 2023, EIC 2022)
pe-fee-check demo-sec

# Verify a custom Excel/CSV notice against a FeeTermSheet JSON
pe-fee-check verify --terms path/to/terms.json --notice path/to/notice.xlsx

# Profile an arbitrary Excel/CSV workbook
pe-fee-check explore --file path/to/notice.xlsx

# Generate Procurement-in-a-Box security ZIP
pe-fee-check procurement-pack

# Run Q3 2026 Meridian Buyout Fund IV close, Excel workpaper, and ILPA PDFs
pe-close run-close

# Run the 22-case Adversarial & Accounting Eval Scorecard
pe-close eval

# Launch local Web UI (http://127.0.0.1:8000)
pe-close serve

# Run read-only MCP server over stdio
pe-mcp

# Run full pytest suite
pytest -v
```

## Public SEC Enforcement Fixtures

- **`TZP_2025`** (*TZP Management Associates, LLC*, Aug 2025): Omitted interest on deferred transaction fees from fee offsets & cross-fund offset duplication (`$120,000.00` material variance caught in synthetic fixture).
- **`INSIGHT_2023`** (*Insight Venture Management, LLC*, Jun 2023): Portfolio-company level fee basis instead of security-level basis after write-downs (`$75,000.00` material variance caught in synthetic fixture).
- **`EIC_2022`** (*Energy Innovation Capital*, Sep 2022): Missed post-commitment fee step-down & write-down adjustment (`$275,000.00` material variance caught in synthetic fixture).

## Zero-Upload Browser Demo

Open `docs/browser_demo/index.html` in any modern browser to run pure Python `decimal.Decimal` recalculations locally via Pyodide WebAssembly with zero server upload.
