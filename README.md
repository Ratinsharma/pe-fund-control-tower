# Caliper — PE Fund Control Tower (`v0.3.0`)

[![CI](https://github.com/Ratinsharma/pe-fund-control-tower/actions/workflows/ci.yml/badge.svg)](https://github.com/Ratinsharma/pe-fund-control-tower/actions/workflows/ci.yml)

**Self-Serve, Local-First, Neuro-Symbolic Private Fund Fee, Offset & Quarter-End Close Verification Workbench (ILPA v2.0 / AIFMD II / ASC 946)**

> **Non-Reliance Oversight Evidence**: Automated mathematical tie-out against user-supplied fee terms. Not an audit, certification, or legal opinion.

![Caliper Audit Dossier](docs/assets/caliper_dossier.png)

## What Caliper v0.3.0 Does

1. **Universal Notice Ingestion & HITL Column Mapper (`importers/`, `agents/workbook_explorer.py`)**: Reads multi-tab `.xlsx` / `.xlsm`, `;` / `,` / `\t` `.csv`, EU (`1.250.000,50`) & US (`1,250,000.50`) number locales, wide offset schedules (`Transaction`, `Monitoring`, `Advisory`, `Director`, `Broken_Deal`, `Deferred_Interest`, `Placement`, `Org_Excess`), and `.pdf` notices with explicit human column mapping before math runs.
2. **Pure-Decimal PE Fee & Offset Engine (`core/fees.py`, `core/fee_verifier.py`)**:
   - Post-step-down fee basis with **excused-partner deal exclusion**, **security-level write-downs**, and **daily-weighted mid-quarter deal adjustments**.
   - Full **ILPA v2.0** 8-category offset pooling, **organizational expense cap excess** auto-offset, **prior-period true-ups**, **GP fee waivers**, per-partner carryforward rollovers, and **multi-currency (`USD`, `EUR`, `GBP`)**.
   - **Click-to-Prove Lineage (`CalculationProof`)** tracing every number to source file, cell/page, LPA clause, and step-by-step Decimal arithmetic — plus live **Day-Count Convention What-If** (`QUARTERLY_1_4`, `ACT/365`, `ACT/360`, `30/360`).
3. **Diplomatic GP Inquiries & `LP_ONLY` Disclosure Requests**: Generates neutral, relationship-safe GP/Administrator inquiry letters (zero internal regulatory codes) and identifies `LP_ONLY` missing disclosures (e.g., deferred transaction fee interest, security-level cost basis).
4. **Institutional Controls & Persistence (`core/pecheck_store.py`, `core/manifest.py`, `pipeline.py`)**:
   - SQLite `.pecheck` store (`PRAGMA user_version = 2`) with Fund Library CRUD, automatic Quarter-over-Quarter (QoQ) fee & carryforward bridge, and JSON workspace export/import.
   - **Tamper-Evident Manifests** (`verify_report_manifest` / `pe-fee-check verify-manifest`) and **Four-Eyes Segregation** (`reviewer != preparer`) on material break AJE approvals.
   - **NDA Anonymization (`?anonymize=true` / `NDA Mask`)** redacting fund, LPA, and partner identifiers across UI, Excel, and PDF exports.

## Core Architecture & Hard Invariants

1. **Zero `float` in Accounting Core (`src/pe_control_tower/core/`)**: Pure `decimal.Decimal` arithmetic (`decimal_pow`, `day_count_fraction`, `largest_remainder_allocate`, pure-Decimal bisection `compute_xirr`), enforced by AST CI tests (`tests/test_no_float_and_security.py`).
2. **Zero `eval()` / `exec()`**: Custom LPA rules compile into a closed AST and run in a bounded (`MAX_DEPTH=12`) tree-walking Decimal interpreter (`core/rule_interpreter.py`) with mandatory boundary tests.
3. **Zero LLM Math & Local-First Privacy**: `LLM_PROVIDER` defaults to `"none"`. All monetary verification runs locally; zero client data leaves the machine.
4. **Epistemic Honesty & Fail-Closed Controls**: Emits `CoverageStatus` (`VERIFIED_FULL`, `DISAGREEMENT`, `PARTIAL`, `NOT_EVALUATED`), separates `ROUNDING_CONVENTION_DELTA` from `MATERIAL_DISAGREEMENT`, and flags `POLICY_JUDGMENT_REQUIRED` / `AMBIGUOUS_MATCH` / `MISSING_DISCLOSURE` without guessing.
5. **Security Hygiene**: `CWE-1236` Excel formula-injection escaping (`safe_excel_text`), native `Decimal` Excel writes, zero `innerHTML` in `app.js`, strict `Content-Security-Policy` (`script-src 'self'; font-src 'self'; object-src 'none'`) + `X-Content-Type-Options: nosniff` headers, and `TEXT`-only Decimal storage in SQLite `.pecheck` state.

## Quickstart Commands

```bash
# Install editable package with dev dependencies
pip install -e ".[dev]" --no-build-isolation --no-deps

# Launch Caliper Web Workbench (http://127.0.0.1:8000)
pe-close serve

# Run all SEC enforcement fixtures (TZP 2025, Insight 2023, EIC 2022)
pe-fee-check demo-sec

# Verify a custom Excel/CSV notice against a FeeTermSheet JSON
pe-fee-check verify --terms path/to/terms.json --notice path/to/notice.xlsx

# Verify manifest SHA-256 integrity for a stored run or JSON report
pe-fee-check verify-manifest --run-id FEE-... --report path/to/report.json

# Profile an arbitrary Excel/CSV workbook
pe-fee-check explore --file path/to/notice.xlsx

# Generate Procurement-in-a-Box security ZIP
pe-fee-check procurement-pack

# Run Q3 2026 Meridian Buyout Fund IV close, Excel workpaper, and ILPA PDFs
pe-close run-close

# Run the 22-case Adversarial & Accounting Eval Scorecard (22/22)
pe-close eval

# Run read-only MCP server over stdio
pe-mcp

# Run full pytest suite (32/32 tests)
pytest -v
```

## Public SEC Enforcement Fixtures

- **`TZP_2025`** (*TZP Management Associates, LLC*, Aug 2025): Omitted interest on deferred transaction fees from fee offsets & cross-fund offset duplication (`$120,000.00` material variance caught in synthetic fixture).
- **`INSIGHT_2023`** (*Insight Venture Management, LLC*, Jun 2023): Portfolio-company level fee basis instead of security-level basis after write-downs (`$75,000.00` material variance caught in synthetic fixture).
- **`EIC_2022`** (*Energy Innovation Capital*, Sep 2022): Missed post-commitment fee step-down & write-down adjustment (`$275,000.00` material variance caught in synthetic fixture).

## Zero-Upload Browser Demo

Open [`docs/browser_demo/index.html`](docs/browser_demo/index.html) in any modern browser to run pure Python `decimal.Decimal` recalculations locally via Pyodide WebAssembly with `USD`/`EUR`/`GBP` currency switching and zero server upload.
