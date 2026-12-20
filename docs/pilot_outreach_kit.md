# Caliper v0.6.0 — Pilot Outreach Kit & 90-Second Demo Script

> **Positioning:** Caliper is a free, MIT-licensed, 100% local pure-`Decimal` private fund management-fee & offset verification workbench that outputs a live-formula `.xlsx` audit workpaper. It is **not** a NAV release gate, legal opinion, or administrator replacement.

---

## 1. Copy-Paste Outreach Messages

### A. Fractional PE CFOs & Fund-Finance Consultants
> **Subject:** Free offline tie-out for Citco / SS&C / Alter Domus fee notices
>
> Quick offer: I built **Caliper** (MIT-licensed, 100% offline, pure-`Decimal` Python) to recalculate quarterly management fees, offsets, side-letter discounts, and excused-deal allocations from messy admin `.xlsx`/`.csv`/`.pdf` schedules straight into a **live-formula Excel audit workpaper** (`=ROUND`, `=MIN`, `=MAX`, zero hardcoded totals).
>
> If you send **one anonymized fee notice from last quarter** (or run it locally via `pe-fee-check pilot-tieout`), I'll return the live-formula tie-out workbook within 24 hours in exchange for 15 minutes of honest feedback on what broke or felt missing.

### B. LP Operations Analysts (Endowments, Funds-of-Funds, Family Offices)
> **Subject:** Double-checking Q3/Q4 management-fee notices in Excel
>
> I open-sourced **Caliper** (`v0.6.0`, MIT, runs strictly locally with zero data leaving your machine) to verify single-LP PDF and spreadsheet management-fee notices against LPA terms—catching missed step-downs, offset omissions, and excuse reallocations, and flagging unprovided schedules as explicit ILPA v2.0 disclosure requests.
>
> Happy to run **one scrubbed notice** through it for you within 24 hours (or walk you through running it offline yourself) if you'll share 15 minutes of blunt feedback on the output Excel workpaper.

### C. GP Fund Controllers (Pre-Release Check)
> **Subject:** Pre-release Excel check for admin management-fee schedules
>
> Before sending quarterly fee notices out to LPs, **Caliper** (`v0.6.0`, MIT, local-first) cross-checks the administrator's multi-tab allocation sheet against your full LP roster, flags missing partners, splits offsetting breaks into **gross vs. net variance** (e.g., `+$42k` fee overcharge / `-$42k` offset shortfall), and generates a live-formula `.xlsx` tie-out sheet for your review binder.
>
> If you have one scrubbed draft schedule and your internal expected-fee sheet, I'll turn around the side-by-side tie-out in 24 hours for 15 minutes of feedback—no sales pitch, no SaaS login required.

---

## 2. 90-Second Demo Clip Script (LinkedIn & GitHub Release)

| Time | On Screen | Voiceover |
|---|---|---|
| **0:00–0:15** | Open messy multi-tab `Citco_Northstar_Buyout_IV_Q3_2026.xlsx` (`Cover_Page` + offset row-5 header, `Commitment Amount`, dash zeros `-`, legal names, footnotes below `Total All Partners`). | *"Most PE fee checkers break the second a real Citco spreadsheet arrives—offset headers, dash zeros, legal entity names, and footnotes below the total. Here is Caliper v0.6.0 handling all of it 100% locally."* |
| **0:15–0:35** | Drag the workbook into **Notice Intake** at `http://127.0.0.1:8000/`. Highlight auto-detected `Fee_Allocation_Schedule`, Header Row `5`, `Net Management Fee` (ignoring `Commitment Amount`), and green `Subtotal Tied`. | *"No `LP-01` synthetic IDs, no upload to the cloud. Caliper skips `Commitment Amount`, reads dash zeros as zero, stops at `Total All Partners`, and ties the subtotal to the cent."* |
| **0:35–0:55** | Switch to **Exception Triage** and run `CITCO_BUYOUT_IV` / `TZP_2025`. Point out plain-English status badge (`Breaks Found`), **gross `$84,000.00` vs. net `$0.00`** exposure, and `Unclassified` / `Exact Match` honesty. | *"When a `+$42,000` fee overcharge and `-$42,000` offset shortfall cancel out, Caliper refuses to show zero exposure—it surfaces `$84,000` gross variance across 6 breaks with zero LLM math."* |
| **0:55–1:15** | Open exported `.xlsx` workpaper → click `3_ILPA_v2_Fee_Schedule` cell `F2`, `I2`, `M2`, `O2` showing `=ROUND(C2*D2*E2,2)`, `=MIN(...)`, `=MAX(...)`, and `=ROUND(M2-N2,2) = 0.00`. | *"Controllers don't sign off on PDFs or black-box dashboards. Every cell in the exported Excel workpaper is a live formula tying straight to `0.00` against our pure-`Decimal` engine."* |
| **1:15–1:30** | Terminal showing `pe-fee-check validate-wild` (**4/4 PASSED**) and `pe-fee-check pilot-tieout` (`TIED_TO_PENNY`, exit `0`). | *"MIT-licensed, 100% offline, and ships with a 7-tool sandboxed MCP server. If you have one scrubbed admin notice, send it over—I'll send back a live-formula tie-out workbook."* |
