# Caliper v0.6.0 — Pilot Outreach Kit, Launch Post & Demo Script

> **On hold. Do not send or publish anything from this file.** The statements below were written before version 0.6.0 was tested against hand-worked answers. Several were wrong:
>
> - The "Citco", "SS&C", "Alter Domus" and "Juniper" files were made up for this project. None came from those firms.
> - Passing tests did not show correct fees. See the known errors in the [README](../README.md).
> - The SEC examples use invented amounts.
> - "Zero hardcoded totals" is not true for a quarter with a rate change.
> - The run checksum does not cover individual lines, and "offline proof" showed a fixed value, not a measurement.

> **Live Release:** `https://github.com/Ratinsharma/pe-fund-control-tower/releases/tag/v0.6.0`  
> **Repository:** `https://github.com/Ratinsharma/pe-fund-control-tower`  
> **Positioning:** Caliper is a free, MIT-licensed, 100% local pure-`Decimal` private fund management-fee & offset verification workbench that outputs a live-formula `.xlsx` audit workpaper. It is **not** a NAV release gate, legal opinion, or administrator replacement.

---

## 1. LinkedIn Launch Post (Pair with `caliper_v0.6.0_demo.mp4` + Release Link)

> **Draft post (on hold — was to attach `caliper_v0.6.0_demo.mp4` from the `v0.6.0` GitHub Release):**
>
> Most private equity fee checkers break the second a real administrator spreadsheet lands in your inbox—cover pages, offset row-5 headers, accounting dash zeros (`-`), legal entity names, and footnotes sitting below the total.
>
> I just shipped **Caliper v0.6.0** (MIT-licensed, 100% offline, pure 28-digit `Decimal` Python—zero LLM math, zero data leaving your machine).
>
> What it does in the 90-second clip below:
> - Parses an invented multi-tab administrator workbook (`Fee_Allocation_Schedule`, header row 5) and a workbook laid out like the **ILPA Reporting Template v2.0**, with cell citations.
> - Surfaces the **$42,000.00** Northstar fee difference, counted once. The offset shortfall is that same money, not a second $42,000.
> - Exports a **live-formula `.xlsx` audit workpaper** (`=SUMPRODUCT`, `=ROUND`, `=MIN`, `=MAX`). Most calculated cells are formulas. The gross fee in a quarter with a rate change is typed in. Also diplomatic GP inquiry drafts and a local MCP server with the tools in `mcp_server.py`.
>
> *(Test results removed. They did not show that the fees are right.)*
>
> **Pilot offer (no SaaS login, no sales pitch):** If you're a fractional PE CFO, fund-finance consultant, GP controller, or LP ops analyst, send **one anonymized fee notice from last quarter** (or run it locally via `pe-fee-check pilot-tieout`) and I'll return a live-formula `.xlsx` tie-out workbook within 24 hours in exchange for 15 minutes of honest feedback.
>
> GitHub Release + sample live-formula Excel workpaper:
> `https://github.com/Ratinsharma/pe-fund-control-tower/releases/tag/v0.6.0`
>
> `#PrivateEquity` `#FundFinance` `#ILPA` `#FundAccounting` `#CFO` `#OpenSource`

---

## 2. Copy-Paste Outreach Messages (10–15 Direct Pilots)

### A. Fractional PE CFOs & Fund-Finance Consultants
> **Subject:** Free offline tie-out for administrator fee notices
>
> Quick offer: I open-sourced **Caliper v0.6.0** (`https://github.com/Ratinsharma/pe-fund-control-tower/releases/tag/v0.6.0` — MIT, 100% offline, pure-`Decimal` Python) to recalculate quarterly management fees, offsets, side-letter discounts, and excused-deal allocations from messy admin `.xlsx`/`.csv`/`.pdf` schedules straight into a **live-formula Excel audit workpaper** (`=ROUND`, `=MIN`, `=MAX`).
>
> If you send **one anonymized fee notice from last quarter** (or run it locally via `pe-fee-check pilot-tieout`), I'll return the live-formula tie-out workbook within 24 hours in exchange for 15 minutes of honest feedback on what broke or felt missing.

### B. LP Operations Analysts (Endowments, Funds-of-Funds, Family Offices)
> **Subject:** Double-checking Q3/Q4 management-fee notices in Excel
>
> I open-sourced **Caliper v0.6.0** (`https://github.com/Ratinsharma/pe-fund-control-tower/releases/tag/v0.6.0` — MIT, runs strictly locally with zero data leaving your machine) to verify single-LP PDF, spreadsheet, and official ILPA v2.0 management-fee notices against LPA terms—catching missed step-downs, offset omissions, and excuse reallocations, and flagging unprovided schedules as explicit ILPA v2.0 disclosure requests.
>
> Happy to run **one scrubbed notice** through it for you within 24 hours (or walk you through running it offline yourself) if you'll share 15 minutes of blunt feedback on the output Excel workpaper.

### C. GP Fund Controllers (Pre-Release Check)
> **Subject:** Pre-release Excel check for admin management-fee schedules
>
> Before sending quarterly fee notices out to LPs, **Caliper v0.6.0** (`https://github.com/Ratinsharma/pe-fund-control-tower/releases/tag/v0.6.0` — MIT, local-first) cross-checks the administrator's multi-tab allocation sheet against your full LP roster, flags missing partners, counts a fee-and-offset break once (Northstar is **$42,000.00**), and generates a live-formula `.xlsx` tie-out sheet for your review binder.
>
> If you have one scrubbed draft schedule and your internal expected-fee sheet, I'll turn around the side-by-side tie-out in 24 hours for 15 minutes of feedback—no sales pitch, no SaaS login required.

---

## 3. LinkedIn Boolean Search Strings (Copy & Paste in People Search)

1. **Fractional PE CFOs & Fund-Finance Consultants:**
   ```text
   ("Fractional CFO" OR "Outsourced CFO" OR "Fund Finance Consultant" OR "Advisory") AND ("Private Equity" OR "Private Credit" OR "Alternative Assets") AND ("Citco" OR "SS&C" OR "Alter Domus" OR "ILPA" OR "Fund Administration")
   ```
2. **GP Fund Controllers / Heads of Fund Accounting:**
   ```text
   ("Fund Controller" OR "VP Fund Accounting" OR "Head of Fund Finance" OR "VP Finance") AND ("Private Equity" OR "Growth Equity" OR "Buyout") AND ("Management Fee" OR "LP Reporting" OR "Capital Calls" OR "ILPA")
   ```
3. **LP Operations Analysts (FoF / Endowment / Family Office):**
   ```text
   ("LP Operations" OR "Investment Operations" OR "Operational Due Diligence" OR "Portfolio Monitoring") AND ("Fund of Funds" OR "Endowment" OR "Family Office" OR "Private Markets") AND ("ILPA" OR "Fee Validation" OR "Capital Call")
   ```

---

## 4. Starter Directory — Public PE Outsourced CFO & Fund-Finance Advisory Firms

*(Source: public company descriptions; no private contact emails/phones stored. Search LinkedIn for the relevant role title + firm name below.)*

| Firm | Focus & Geography | Why Good Pilot Partner |
|---|---|---|
| **HFCOO** (`hfcoo.ie`) | Fractional CFO/COO & ops infrastructure for cross-border alternative funds (Dublin / UK / Lux / Cayman) | Works directly across multiple GPs & admins without incumbent software lock-in |
| **IQ-EQ** (`iqeq.com`) | External CFO services, fund admin & ManCo accounting (US, UK, Europe, Channel Islands) | Dedicated outsourced CFO desk auditing multi-admin notices |
| **PKF O'Connor Davies** (`pkfod.com`) | PE audit, tax, and outsourced middle-office / fund accounting (US) | Deep LP/GP fee & offset audit pressure |
| **PKF Littlejohn** (`pkf-l.com`) | PE audit & IPEV/statutory reporting (UK) | Independent audit tie-out validation |
| **AAB** (`aab.uk`) | PE audit transition & virtual finance teams (UK / Europe) | Mid-market GP virtual finance teams juggling spreadsheets |
| **Gerald Edelman** (`geraldedelman.com`) | Mid-market PE advisory & fund compliance (UK) | Smaller PE houses reviewing admin fee drafts manually |
| **Ocorian / Aztec Group** | Alternative asset fund accounting & depositary (UK / Europe / US) | High-volume multi-tab ILPA & European fee schedules |
| **Finatal** (`finatal.com`) | Interim PE CFO & fund-finance placement (UK / Europe) | Network of fractional/interim PE CFOs across active funds |
| **Alter Domus** (`alterdomus.com`) | Co-sourcing & PE/debt/secondaries administration (Global) | Compare real co-sourced fee workpaper conventions |

---

## 5. 15-Prospect Outreach Tracker

| # | Name / Handle | Role & Firm | Segment | Channel | Notice Received? | Tie-Out Returned? | Feedback Call Notes |
|---|---|---|---|---|---|---|---|
| 1 | | | Fractional CFO | LinkedIn / Email | No | No | |
| 2 | | | Fractional CFO | LinkedIn / Email | No | No | |
| 3 | | | Fractional CFO | LinkedIn / Email | No | No | |
| 4 | | | Fractional CFO | LinkedIn / Email | No | No | |
| 5 | | | Fractional CFO | LinkedIn / Email | No | No | |
| 6 | | | LP Ops Analyst | LinkedIn / Email | No | No | |
| 7 | | | LP Ops Analyst | LinkedIn / Email | No | No | |
| 8 | | | LP Ops Analyst | LinkedIn / Email | No | No | |
| 9 | | | LP Ops Analyst | LinkedIn / Email | No | No | |
| 10 | | | LP Ops Analyst | LinkedIn / Email | No | No | |
| 11 | | | GP Controller | LinkedIn / Email | No | No | |
| 12 | | | GP Controller | LinkedIn / Email | No | No | |
| 13 | | | GP Controller | LinkedIn / Email | No | No | |
| 14 | | | GP Controller | LinkedIn / Email | No | No | |
| 15 | | | GP Controller | LinkedIn / Email | No | No | |

---

## 6. Synced 90-Second Demo Script

See [demo_script_v0.6.0.md](demo_script_v0.6.0.md) for the exact chapter-by-chapter narration script matched to `caliper_v0.6.0_demo.mp4` (built-in captions included; optional voiceover via StillNote/OBS).
