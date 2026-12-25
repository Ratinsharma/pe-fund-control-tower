# Caliper

[![CI](https://github.com/Ratinsharma/pe-fund-control-tower/actions/workflows/ci.yml/badge.svg)](https://github.com/Ratinsharma/pe-fund-control-tower/actions/workflows/ci.yml)

Caliper checks whether a private fund's management fee was calculated the way the fund's own terms say. You enter the terms, drop in the administrator's schedule, and it recalculates each investor's fee and shows where the two differ. It runs on your own computer.

> **Version 0.6.0 gives wrong answers on some ordinary cases and is being rebuilt. Do not rely on it for a real fund.** The errors are listed below, and each one has a test.

## Known errors

| Case | Correct | Version 0.6.0 |
|---|---|---|
| $100m, rate falls from 2% to 1.5% halfway through the quarter, quarterly convention | $437,500.00 | $875,000.00 |
| A period shorter or longer than a quarter, quarterly convention | Proportional | Always one full quarter |
| 30/360, second and third quarters, $100m at 2% | $500,000.00 | $494,444.44 |
| ACT/ACT across a leap-year boundary | Each year by its own length | The first year's length throughout |
| Fee not subject to offset, with $1 of deferred interest | $1 offset | The whole fee is offset |
| Offset left out by the administrator, fee and offset both listed | Full amount | Net difference of $0.00 |
| Capital call larger than the investor's commitment | Rejected | Can be reported as verified |
| `$250,000` or `€250.000,00` in a PDF | 250,000 | 25,000 and 250 |
| Difference of $0.06 on $400,000 | Rounding | Reported as material |

Ten options are also accepted without having any effect, among them the security-level basis, the rounding policy, billing in advance or arrears, and net asset value as the fee basis.

All of these are in [`tests/test_known_defects.py`](tests/test_known_defects.py), with the correct answer worked out by hand. They are marked as expected failures, so a passing test run does **not** mean they are fixed.

## What does work

- Fees on commitments or invested cost using ACT/365 and ACT/360, including a rate change partway through a quarter.
- Whole-quarter fees under the quarterly convention.
- Reading `.xlsx`, `.xlsm` and `.csv` schedules with US or European number formats, with a check that rows add up to the stated total.
- Cents allocated across investors so that the parts always add up to the whole.
- Saying "not evaluated" when information is missing, instead of guessing.
- Exporting an Excel workpaper. Most calculated cells are formulas. The gross fee in a quarter with a rate change is a typed-in value.

## What it does not have

- **No login and no team mode.** Data is kept in a SQLite file on your computer. `deploy/docker-compose.team.yml` describes a PostgreSQL setup that was never built.
- **No proof of two-person approval.** The two names on a sign-off are typed in and only have to differ.
- **No protection against editing.** Each run stores a checksum of its terms and five summary totals. It does not cover individual lines and it is not signed.
- **No automatic carryforward.** Unused offsets are saved, but you must enter them yourself in the next quarter.
- **No AI.** The assistant picks from a few fixed templates.

## Your data

The source contains no network client, and [`tests/test_no_outside_connections.py`](tests/test_no_outside_connections.py) runs a full check with every outside connection refused. The separate browser page in `docs/browser_demo` does download its Python runtime from a public server when you open it.

## Examples

Every fund, investor, administrator and amount in this repository is invented.

Three examples copy the type of error described in public SEC cases. Their amounts are not the firms' own figures. For the real facts, read the SEC's pages:

| Example | Type of error | What the SEC reported |
|---|---|---|
| `TZP_2025` | Interest on deferred transaction fees left out of the offset | [$508,877 in disgorgement and interest, $175,000 penalty](https://www.sec.gov/enforcement-litigation/administrative-proceedings/ia-6908-s) |
| `INSIGHT_2023` | Permanent impairment assessed for the company instead of each security | [$864,958 in disgorgement and interest, $1.5 million penalty](https://www.sec.gov/newsroom/press-releases/2023-112) |
| `EIC_2022` | Fee basis not reduced after investments were written down | [$678,681 returned plus interest, $175,000 penalty](https://www.sec.gov/newsroom/press-releases/2022-154) |

Two scores in the tool look better than they are. The 1,000-fund benchmark plants errors using the same patterns the solver searches for, so its 100% result says little about real files. The 22-case scorecard mostly tests an older demo calculation, not the one the app uses.

## Run it

```bash
pip install -e ".[dev]"

pe-close serve            # open http://127.0.0.1:8000
pytest -v                 # run the tests
pe-fee-check demo-sec     # run the three SEC-style examples
pe-fee-check --help       # other commands
```

## Licence

MIT, provided as is and without warranty. Caliper is not an audit, a certification or a legal opinion.
