[![M8ven Score](https://m8ven.ai/badge/mcp/ratinsharma-pe-fund-control-tower-w6wxwc?v=65ff3ebe53c5071dd0672aec9e3a936c)](https://m8ven.ai/mcp/ratinsharma-pe-fund-control-tower-w6wxwc?s=readme)

# Caliper

[![CI](https://github.com/Ratinsharma/pe-fund-control-tower/actions/workflows/ci.yml/badge.svg)](https://github.com/Ratinsharma/pe-fund-control-tower/actions/workflows/ci.yml)

Caliper checks whether a private fund's management fee was calculated the way the fund's own terms say. You enter the terms, drop in the administrator's schedule, and it recalculates each investor's fee and shows where the two differ. It runs on your own computer.

> **Version number is still 0.6.0.** The 28 recorded fee errors are fixed. Do not rely on it for a real fund until you have checked the terms yourself.

## Known errors

None of the 28 recorded cases are still wrong. Each answer is worked out by hand in [`tests/test_known_defects.py`](tests/test_known_defects.py). These 28 cases are the ones recorded. They are not proof that no other errors exist.

### Not modelled

These settings give "not verified":

- NAV as the fee basis
- Net invested capital separately from invested capital
- Billing in advance
- Whether a whole company is impaired
- Sister funds' books for offsets

The fixes cover period length (quarterly parts, ACT/ACT by year, 30/360 quarters of 90 days), one working line per part of a split quarter, offset interest on an excluded fee, counting a fee and its offset once, side-letter percentage discounts, capital calls that are not checked against the notice's own total, a checksum over the whole report, a few cents of rounding on a large fee, settings that say when they are not modelled, and US and European amounts in a PDF.

## Checked against a real fund

TCW Direct Lending LLC (SEC CIK 1603480) charged 0.375% a quarter (1.5% a year) of aggregate commitments, as if every commitment had been made on the initial closing, 19 September 2014. The quarterly convention on that fund total:

| Year | Caliper | Audited |
|---|---:|---:|
| 2014 | $3,493,259.67 | $3,493,000 |
| 2015 | $35,244,148.44 | $35,244,000 |
| 2016 | $30,202,047.00 | $30,202,000 |

Each Caliper figure is within $500 of the audited amount. The 10-K states the audited amount in thousands.

Fund total only, not each investor. Years 2014 to 2016, before the fee basis changes. No offsets. Caliper does not work out the late-investor catch-up by itself. That amount was the difference between two runs and was entered as a true-up. The fund has no connection with Caliper.

## What does work

- Fees on commitments or invested cost using ACT/365 and ACT/360, including a rate change partway through a quarter.
- Whole-quarter fees under the quarterly convention.
- Reading `.xlsx`, `.xlsm` and `.csv` schedules with US or European number formats, with a check that rows add up to the stated total.
- Cents allocated across investors so that the parts always add up to the whole.
- Saying "not evaluated" when information is missing, instead of guessing.
- Exporting an Excel workpaper. Most calculated cells are formulas. The gross fee in a quarter with a rate change is a typed-in value.

## The browser version

`apps/caliper` is a newer version that runs entirely in the browser. It has its own calculation engine in `packages/engine`, which is compared with the Python one on random cases. It covers one fund and one period at a time.

- You enter the terms, investors, investments, write-downs and portfolio-company income, each with its document and page. If anything needed is missing, it says so and shows no figure.
- It names a cause only when changing that one rule reproduces the billed amount. Otherwise it says "Cause not identified".
- Your work is saved to a file you keep. The file detects accidental and partial edits. It does not detect a file that someone rebuilt from the start.
- It reads `.csv`, `.xlsx` and old `.xls` (Excel 97 to 2003) files.
- It opens fund files from the first version. Every term must then be confirmed again, and earlier decisions and sign-offs do not count.
- You set the difference above which a second person must approve. There is no default, and sign-off waits until it is set.
- Names on decisions and sign-offs are typed. They are not proof of who acted.
- It does not support more than one sale of the same investment, or anything listed under "Not modelled" above.
- Whether a cost includes the share of investors who pay no fee, and which income reduces the fee, depends on your agreement. It asks. It does not decide.

```bash
cd apps/caliper
bun install
bun run dev
```

## What it does not have

- **No login and no team mode.** Data is kept in a SQLite file on your computer. `deploy/docker-compose.team.yml` describes a PostgreSQL setup that was never built.
- **No proof of two-person approval.** The two names on a sign-off are typed in and only have to differ.
- **No signed checksum.** Each run stores a checksum of the whole report except the checksum fields. An older stored report has an older checksum that does not cover individual lines. The checksum is not signed.
- **No automatic carryforward.** Unused offsets are saved, but you must enter them yourself in the next quarter.
- **No AI.** The assistant picks from a few fixed templates.
- **Distribution and call totals are not checked.** Only the split between investors is checked.

## Your data

The source contains no network client, and [`tests/test_no_outside_connections.py`](tests/test_no_outside_connections.py) runs a full check with every outside connection refused. The separate browser page in `docs/browser_demo` does download its Python runtime from a public server when you open it.

## Examples

Apart from the TCW Direct Lending fund totals above, every fund, investor, administrator and amount in this repository is invented.

Three examples copy the type of error described in public SEC cases. Their amounts are not the firms' own figures. For the real facts, read the SEC's pages:

| Example | Type of error | What the SEC reported |
|---|---|---|
| `TZP_2025` | Interest on deferred transaction fees left out of the offset | [$508,877 in disgorgement and interest, $175,000 penalty](https://www.sec.gov/enforcement-litigation/administrative-proceedings/ia-6908-s) |
| `INSIGHT_2023` | Permanent impairment assessed for the company instead of each security | [$864,958 in disgorgement and interest, $1.5 million penalty](https://www.sec.gov/newsroom/press-releases/2023-112) |
| `EIC_2022` | Fee basis not reduced after investments were written down | [$678,681 returned plus interest, $175,000 penalty](https://www.sec.gov/newsroom/press-releases/2022-154) |

Two scores in the tool look better than they are. The synthetic-fund benchmark plants errors using the same patterns the solver searches for, so a perfect score says little about real files. The scorecard mostly tests an older demo calculation, not the one the app uses.

## Run it

```bash
pip install -e ".[dev]"

pe-close serve            # open http://127.0.0.1:8000
pytest -v                 # run the Python tests
bun test packages/engine  # run the browser engine tests, from this folder
pe-fee-check demo-sec     # run the three SEC-style examples
pe-fee-check --help       # other commands
```

## Licence

MIT, provided as is and without warranty. Caliper is not an audit, a certification or a legal opinion.
