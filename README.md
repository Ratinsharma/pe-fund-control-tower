# Caliper — Private Fund Fee & Offset Workbench (`v0.6.0`)

[![CI](https://github.com/Ratinsharma/pe-fund-control-tower/actions/workflows/ci.yml/badge.svg)](https://github.com/Ratinsharma/pe-fund-control-tower/actions/workflows/ci.yml)

**Free, MIT-Licensed, Local-First Private Fund Fee, Cash-Flow & Liquidity Workbench (ILPA v2.0 / AIFMD II / ASC 946)**

> *"Every fee, capital call and distribution checked against your LPA. Every break explained to the cent. The next four quarters of calls forecast. It runs on your machine, and no LLM touches the numbers."*

> **Non-Reliance Oversight Evidence**: Automated mathematical tie-out against user-supplied fee terms. Provided as is under the MIT License without warranty; not an audit, certification, or legal opinion.

![Caliper Audit Dossier](docs/assets/caliper_dossier.png)

## 2026 Financial OS & Dual-Mode Storage (`v0.5.0`)

- **Left-Rail + 3-Pane Split-Screen Workstation**: Persistent `232px` Left Rail (`Operations`, `Portfolio`, `Governance`), single `52px` Breadcrumb Topbar, **Home** 3-second portfolio verdict, **Synchronized 3-Pane Exception Triage** (`J`/`K` navigation, `E` copy GP letter, Shapley split + Source Provenance + Zero-Digit Copilot), **Drop-Anywhere Global Intake**, **`+ New Fund` 3-Way Wizard Drawer**, and **Pure-SVG Takahashi–Alexander Liquidity & Step-Down Charts**.
- **Solo Local vs. Self-Hosted Team VPC**: Runs 100% offline with SQLite (`.pecheck`) for solo users, or deploys inside a firm's own VPC with PostgreSQL (`deploy/docker-compose.team.yml`) for concurrent team Four-Eyes workflows without sharing live SQLite over network drives.

## Organized Around Five User Jobs

1. **Intake (`< 30m` Setup)** — [`notice_parser.py`](src/pe_control_tower/core/notice_parser.py), [`excel_csv_importer.py`](src/pe_control_tower/importers/excel_csv_importer.py), [`lpa_templates.py`](src/pe_control_tower/core/lpa_templates.py), [`term_inferrer.py`](src/pe_control_tower/core/term_inferrer.py), [`lpa_extractor.py`](src/pe_control_tower/agents/lpa_extractor.py):
   - PDF notice extraction with page number, verbatim quote, `value-in-quote` check, and mandatory user confirmation.
   - Multi-tab `.xlsx`/`.xlsm`, `;`/`,`/`\t` `.csv` (US & EU decimals), ILPA v2.0 Reporting & Call/Distribution presets, and subtotal cross-foot gate.
   - **3-Way Fast Setup**: Parameterized ILPA Model LPA templates (`ILPA_2020_WOF`, `ILPA_2020_DBD`, `MID_MARKET_BUYOUT_80_OFFSET`, `VENTURE_STEPDOWN_DECLINING`), **4–8 Notice Term Inference** (with `AMBIGUOUS_MATCH` tie flagging), and optional LPA text drafting with exact substring + value-in-quote checks and advisory warnings.
2. **Verify (Pure `Decimal`)** — [`fees.py`](src/pe_control_tower/core/fees.py), [`fee_verifier.py`](src/pe_control_tower/core/fee_verifier.py), [`capital.py`](src/pe_control_tower/core/capital.py):
   - Management fees, 8 ILPA v2.0 offset sources (incl. deferred transaction-fee interest & org-expense excess), step-downs, security-level write-downs, excused/exempt partners, side-letter rates, day counts (`QUARTERLY_1_4`, `ACT/365`, `ACT/360`, `30/360`), capital calls, recallable distributions, and subsequent-close equalization.
   - Universal `CalculationProof` lineage on every evaluated line item + epistemic `CoverageStatus` (`VERIFIED_FULL`, `DISAGREEMENT`, `PARTIAL`, `NOT_EVALUATED`) and blocking flags (`POLICY_JUDGMENT_REQUIRED`, `AMBIGUOUS_MATCH`, `MISSING_DISCLOSURE`).
3. **Explain (To the Cent)** — [`break_detective.py`](src/pe_control_tower/agents/break_detective.py), [`shapley.py`](src/pe_control_tower/core/shapley.py), [`copilot.py`](src/pe_control_tower/agents/copilot.py):
   - **Exhaustive 175-Combination Break Solver** across 10 LPA error patterns ($\binom{10}{1} + \binom{10}{2} + \binom{10}{3} = 175$), ordered by fewest factors first, flagging `AMBIGUOUS_MATCH` on ties.
   - **Order-Invariant Exact Shapley Attribution** splitting compound breaks to `$0.00` residual with cross-factor interaction isolated on its own row.
   - **Zero-Digit Template & Fact-ID Copilot** + diplomatic LP-to-GP query letters written deterministically by software.
4. **Forecast (Monthly Liquidity Utility)** — [`forecast.py`](src/pe_control_tower/core/forecast.py):
   - Quarterly lifetime management-fee projection (GP revenue schedule & LP lifetime cost drag) off the same `FeeTermSheet`.
   - **Takahashi–Alexander (2002)** pure-`Decimal` cash-flow & NAV pacing with **Low / Base / High** call bands, historical calibration, walk-forward back-test, and **Next-4Q Portfolio Liquidity View**.
5. **Control & Agent Ecosystem** — [`pecheck_store.py`](src/pe_control_tower/core/pecheck_store.py), [`inbox_runner.py`](src/pe_control_tower/automation/inbox_runner.py), [`mcp_server.py`](src/pe_control_tower/mcp_server.py), [`SKILL.md`](skills/caliper-pe-verifier/SKILL.md), [`thousand_fund_benchmark.py`](src/pe_control_tower/benchmarks/thousand_fund_benchmark.py):
   - SQLite `.pecheck` store (`PRAGMA user_version = 3`), **SHA-256 deduplicated Batch Inbox** + quarantine routing, **Four-Eyes Exception Sign-Off** (`preparer != reviewer`), `?anonymize=true` NDA masking, `RunManifest` tamper check, and **Portfolio Roll-Up**.
   - **Workspace-Sandboxed 5-Tool MCP Server** (`CALIPER_WORKSPACE_DIR` traversal-confined) + portable `skills/caliper-pe-verifier/SKILL.md`.
   - **1,000-Fund Synthetic Benchmark**: `100.0%` injected-error detection and `0.0%` false-alarm rate (`0.379 ms/fund`).

## Quickstart Commands

```bash
# Install editable package with dev dependencies
pip install -e ".[dev]" --no-build-isolation --no-deps

# Launch Caliper Five-Job Workbench (http://127.0.0.1:8000)
pe-close serve

# Run 1,000-fund synthetic injected-error & false-alarm benchmark
pe-fee-check benchmark --funds 1000

# Run SEC enforcement fixtures (TZP 2025, Insight 2023, EIC 2022)
pe-fee-check demo-sec

# Forecast lifetime fees & Takahashi-Alexander Next-4Q liquidity
pe-fee-check forecast --case TZP_2025 --cash 15000000

# Run SHA-256 deduplicated batch inbox
pe-fee-check batch --inbox ./workspace/inbox --outbox ./workspace/outbox

# Run 22-case Accounting & Control Eval Scorecard (22/22)
pe-close eval

# Run full pytest suite (49/49 tests)
pytest -v

# Start workspace-sandboxed 5-tool MCP server over stdio
pe-mcp
```

## Public SEC Enforcement Fixtures & Zero-Upload Browser Demo

- **`TZP_2025`** (*TZP Management Associates, LLC*, Aug 2025): Omitted interest on deferred transaction fees (`$120,000.00` variance).
- **`INSIGHT_2023`** (*Insight Venture Management, LLC*, Jun 2023): Portfolio-company level vs. security-level basis (`$75,000.00` variance).
- **`EIC_2022`** (*Energy Innovation Capital*, Sep 2022): Missed post-commitment step-down (`$275,000.00` variance).
- Open [`docs/browser_demo/index.html`](docs/browser_demo/index.html) for the zero-upload Pyodide WebAssembly demo (`USD`/`EUR`/`GBP`).
