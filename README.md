[![M8ven Score](https://m8ven.ai/badge/mcp/ratinsharma-pe-fund-control-tower-w6wxwc?v=65ff3ebe53c5071dd0672aec9e3a936c)](https://m8ven.ai/mcp/ratinsharma-pe-fund-control-tower-w6wxwc?s=readme)

# Caliper

[![CI](https://github.com/Ratinsharma/pe-fund-control-tower/actions/workflows/ci.yml/badge.svg)](https://github.com/Ratinsharma/pe-fund-control-tower/actions/workflows/ci.yml)

Caliper recalculates private-fund management fees from the fund's own terms and compares the result against the administrator's bill or SEC filing. When the two differ, it names a cause only when changing that single rule reproduces the billed amount — and separates arithmetic checks from facts only the GP can know.

It is an **open-source, independent project** under the MIT license: **not for sale**, and **not legal, tax, accounting, investment, or audit advice**. The browser app runs locally with zero network requests (`connect-src 'none'`); your documents do not leave your computer. See [`docs/identity-and-claims.md`](docs/identity-and-claims.md) for the full scope and claims policy.

> **Verify terms yourself before relying on any output.** A matching recalculation never proves GP-only facts (undisclosed portfolio-company income, write-downs, side letters, or intra-quarter capital activity) were complete.

---

## Two-Part Overview

### 1. Local-First Browser App (`apps/caliper` + `packages/engine`)

One fund, one period at a time, running entirely in the browser with no backend, login, or telemetry:

- **Exact rational arithmetic:** Pure `BigInt`/rational calculations in `packages/engine` with zero floating-point drift.
- **Billing in arrears and in advance:** Supports both arrears and advance billing, with an explicit step-down period rule (split by days, opening basis for the whole period, or refused when unanswered).
- **Tie-out parity:** The tie-out screen and main fee engine share the same day-split calculation so they cannot disagree on the same fund and period.
- **Exact-cents "Money at risk":** Unchecked lines are tracked and displayed separately from calculated variances, using exact integer cents rather than IEEE floats.
- **Standalone Audit ZIP:** Exports a portable local archive without blocking valid IDs that happen to be substrings of another ID (e.g., `LP-1` and `LP-10`).
- **Rule test cause finder:** Tests single rules and two-mistake pairs using the same candidate patches as the verifier. Several exact fits are reported as ambiguous — all named, none crowned.
- **Zero-network CSV / `.xlsx` / `.xls` import:** Supports ILPA Capital Call & Distribution Template (v2.0) notices within the scope documented in [`docs/identity-and-claims.md`](docs/identity-and-claims.md). Unmodelled transaction types refuse the whole notice instead of silently checking part of it.

### 2. Python MCP Server (`pe-mcp`)

A workspace-sandboxed stdio MCP server (`src/pe_control_tower/mcp_server.py`) exposing **7 tools**, each with explicit MCP `ToolAnnotations` hints:

| Tool | Purpose | `readOnly` | `destructive` | `idempotent` | `openWorld` |
|---|---|---:|---:|---:|---:|
| `inspect_notice_intake` | Profile a PDF/Excel/CSV notice inside the MCP workspace and run ILPA v2 header checks | `true` | `false` | `true` | `false` |
| `register_fund_terms` | Validate and persist a `FeeTermSheet` in the local `.pecheck` store | `false` | `false` | `true` | `false` |
| `verify_fund_notice` | Run pure-`Decimal` verification with content-hash deduplication and optional `.xlsx`/`.pdf` workpaper export | `false` | `false` | `true` | `false` |
| `explain_notice_breaks` | Run the break solver, Shapley variance split, and zero-digit template summary | `true` | `false` | `true` | `false` |
| `forecast_fund_and_liquidity` | Pure-`Decimal` lifetime fee schedule and Takahashi–Alexander cash-flow bands | `true` | `false` | `true` | `false` |
| `portfolio_control_summary` | Run an optional sandboxed inbox batch and return a portfolio rollup | `false` | `false` | `false` | `false` |
| `tieout_against_controller_sheet` | Verify a notice, export a live-formula `.xlsx`, and tie it to a controller sign-off sheet | `false` | `false` | `false` | `false` |

All file paths passed to `pe-mcp` are resolved strictly inside the configured workspace directory; absolute paths and path traversal attempts are rejected.

Install the MCP server locally:

```bash
pip install -e ".[mcp]"
pe-mcp
```

---

## Verified Evidence & Limits

Claims are bounded to what is actually in the repository's tests and fixtures:

- **TCW Direct Lending LLC (SEC CIK 1603480):** 23 recorded periods — 3 annual (2014–2016) plus 20 quarters (2017–2021) — reproduce the filed fund-total fee within each case's stated tolerance (mostly half the $000 filing unit, $500; a few cases carry a slightly wider tolerance, and one filed figure is derived by subtraction). **Limit:** one fund, fund totals only, no per-investor fee, basis inputs come from the filings, and late-investor catch-up is entered as a true-up. This is arithmetic evidence on those filings, not an accuracy score for other funds or terms.
- **Golub Capital BDC & Kennedy Lewis Capital:** Recorded as **near-ties inside stated bands**, never exact ties, because their filed basis components are not fully separable in public filings.
- **Meridian (invented 12-investor fixture):** Hand-worked sample data labelled `SAMPLE` wherever shown. Any sample difference (such as `$138,630.14`) is an invented teaching example, not a representative catch.

### Not modelled (`NOT_MODELLED` / `NOT_EVALUATED`)

Caliper reports `NOT_MODELLED` / `NOT_EVALUATED` instead of guessing on:

- NAV as the fee basis (GP-valued and definition-dependent)
- Net invested capital separately from invested capital
- Whether a whole portfolio company is impaired
- Sister-fund / multi-fund offset allocations
- Carried interest / waterfall
- Multi-currency / FX conversion
- Partnership expenses and bespoke side-letter clauses (e.g. MFN) beyond discount, exemption, and excuse

---

## Quick Start

### Browser app & engine

```bash
# From the repository root
bun install
bun test packages/engine

# Run the browser app, tests, typecheck, and build
cd apps/caliper
bun install
bun run test
bun run typecheck
bun run build
bun run dev
```

### Python guard suite & MCP server

```bash
# Run Python truth-set, tie-out, and cross-check tests
pip install -e ".[dev]"
pytest -q

# Optional: run the stdio MCP server
pip install -e ".[mcp]"
pe-mcp
```

### Engine cross-checks

```bash
python packages/engine/crosscheck/run_crosscheck.py --cases 5000
python packages/engine/crosscheck/run_notice_crosscheck.py --cases 2000
```

---

## Security & Trust

- **Strict CSP (`connect-src 'none'`):** [`apps/caliper/index.html`](apps/caliper/index.html) enforces `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none';` — no outbound network requests, analytics, or third-party fonts.
- **Sandboxed MCP filesystem access:** `resolve_sandboxed_path` blocks absolute paths and directory escapes outside the MCP workspace root.
- **Input & export hardening:** Spreadsheet/CSV imports enforce size and DoS caps, and CSV exports escape formula-injection prefixes.
- **Dependency audits:** Dependencies are checked with `bun audit` and `pip-audit` (no known CVEs reported at the time of writing; re-run locally or in CI after updating dependencies).
- **No logins or cryptographic approvals yet:** Reviewer names and recorded approvals are typed strings on the local machine. They are not authentication, and two typed names are not two-person approval.
- **Sample-data integrity:** Apart from the public SEC-filed TCW, Golub, and Kennedy Lewis figures in the truth set, every fund, investor, administrator, and amount in this repository is invented.

---

## License

MIT — provided as is, without warranty. Caliper is not an audit, a certification, or a legal opinion.
