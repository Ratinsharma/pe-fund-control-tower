[![M8ven Score](https://m8ven.ai/badge/mcp/ratinsharma-pe-fund-control-tower-w6wxwc?v=65ff3ebe53c5071dd0672aec9e3a936c)](https://m8ven.ai/mcp/ratinsharma-pe-fund-control-tower-w6wxwc?s=readme)

# Caliper

[![CI](https://github.com/Ratinsharma/pe-fund-control-tower/actions/workflows/ci.yml/badge.svg)](https://github.com/Ratinsharma/pe-fund-control-tower/actions/workflows/ci.yml)

Caliper checks whether a private fund's management fee was calculated the way the fund's own terms say. You enter the terms, drop in the administrator's schedule, and it recalculates each investor's fee and shows where the two differ. It runs entirely in your browser; documents do not leave your computer.

Caliper is a personal portfolio project, not for sale, and not legal, tax, accounting, investment or audit advice. See [`docs/identity-and-claims.md`](docs/identity-and-claims.md) for what it does and does not claim.

> **Do not rely on it for a real fund until you have checked the terms yourself.** Known wrong-verdict defects are being fixed in steps; a matching recalculation never proves GP-only facts (undisclosed income, write-downs, side letters) were complete.

## Not modelled — no verdict

These settings report `NOT_MODELLED` / `NOT_EVALUATED` instead of a figure:

- NAV as the fee basis (removed until the core is right; NAV is GP-valued and definition-dependent)
- Billing in advance
- Net invested capital separately from invested capital
- Whether a whole company is impaired
- Sister funds' books for offsets, carried interest/waterfall, partnership expenses, multi-currency/FX

## Checked against a real fund — stated plainly

TCW Direct Lending LLC (SEC CIK 1603480) is recorded in the Python truth set (`src/pe_control_tower/fixtures/truth_set.py`, `tests/test_truth_set.py`): 23 recorded periods — 3 annual (2014–2016) plus 20 quarters (2017–2021) — reproduce the filed fund-total fee within each case's stated tolerance (mostly half the $000 filing unit, $500; a few cases carry a slightly wider stated tolerance, and one filed figure is derived by subtraction). That is one fund, fund totals only, no per-investor fee, with basis inputs taken from the filings and a late-investor catch-up entered as a true-up rather than worked out by Caliper. It is evidence the arithmetic reproduces those filings, not a 23/23 accuracy score and not proof for other funds or terms.

Golub Capital BDC and Kennedy Lewis Capital cases in the same truth set are near-ties inside stated bands, never exact ties, because their filed basis components are not fully separable.

## The browser app

`apps/caliper` is the app. Its calculation engine is `packages/engine`. It covers one fund and one period at a time.

- You enter the terms, investors, investments, write-downs and portfolio-company income, each with its document and page. If anything needed is missing, it says so and shows no figure.
- It names a cause only when changing that one rule reproduces the billed amount (the rule test uses the same candidate patches as the verifier). Otherwise it says the cause is not identified; several exact fits are all named, none crowned.
- Your work is saved to a file you keep. The file detects accidental and partial edits. It does not detect a file that someone rebuilt from the start.
- It reads `.csv`, `.xlsx` and old `.xls` (Excel 97 to 2003) files, and ILPA capital-call notices within the scope stated in the claims doc.
- Names on decisions and sign-offs are typed. They are not proof of who acted, and two typed names are not two-person approval.
- There is no login, no team mode, no server and no AI assistant. Sample data is invented and labelled SAMPLE wherever shown.

```bash
cd apps/caliper
bun install
bun run dev
```

## The Python code is a cross-check guard, not an app

The old Python web app, agents, forecast, waterfall, MCP server and benchmark were removed. What remains under `src/pe_control_tower/` is the Python fee engine plus hand-worked truth-set/tie-out fixtures, kept only to cross-check the TypeScript engine on random cases and to guard it against the recorded filed-fee cases. There is no Python CLI to run.

## Run the tests

```bash
bun test packages/engine                       # browser engine tests, from repo root
cd apps/caliper && bun install && bun run test && bun run typecheck && bun run build
pip install -e ".[dev]" && pytest -v           # Python guard: truth set, tie-out, known defects
python packages/engine/crosscheck/run_crosscheck.py --cases 5000
python packages/engine/crosscheck/run_notice_crosscheck.py --cases 2000
```

Apart from the TCW/Golub/Kennedy Lewis filed figures in the truth set, every fund, investor, administrator and amount in this repository is invented.

## Licence

MIT, provided as is and without warranty. Caliper is not an audit, a certification or a legal opinion.
