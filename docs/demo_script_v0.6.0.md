# Caliper v0.6.0 — Synced Demo Narration Script (`caliper_v0.6.0_demo.mp4`)

> **On hold. Do not send or publish anything from this file.** The statements below were written before version 0.6.0 was tested against hand-worked answers. Several were wrong:
>
> - The "Citco", "SS&C", "Alter Domus" and "Juniper" files were made up for this project. None came from those firms.
> - Passing tests did not show correct fees. See the known errors in the [README](../README.md).
> - The SEC examples use invented amounts.
> - "Zero hardcoded totals" is not true for a quarter with a rate change.
> - The run checksum does not cover individual lines, and "offline proof" showed a fixed value, not a measurement.

> The text below is kept only as a record of what the published video says.

> **Use:** `caliper_v0.6.0_demo.mp4` ships with crisp built-in lower-third captions so it plays cleanly muted on LinkedIn and GitHub Releases. If you want to record a live voiceover (for example, in StillNote or OBS while playing the video), follow these exact chapter cues.

| Time | Chapter | Visual on Screen | Voiceover Script |
|---|---|---|---|
| **0:00–0:11** | **Overview & Offline Proof** | 4-view Private Fund Fee & Offset Workbench → `100% Local · 0 LLM Math` modal showing live `/api/system/offline-proof` telemetry. | *"Caliper v0.6.0 is a free, MIT-licensed private-fund management-fee and offset workbench. Every calculation runs 100% offline in pure 28-digit Decimal Python—zero cloud calls, zero LLM math."* |
| **0:11–0:28** | **Messy Multi-Tab Citco Intake** | **Notice Intake** → drops `Citco_Northstar_Buyout_IV_Q3_2026.xlsx` → auto-selects `Fee_Allocation_Schedule`, header row 5, `Net Management Fee` (skipping `Commitment Amount`), dash zeros, and ties subtotal. | *"Most fee checkers break on real administrator workbooks. Here I drop a messy multi-tab Citco notice with an offset row-5 header, dash zeros, legal entity names, and footnotes below the total. Caliper skips Commitment Amount, reads the table cleanly, and ties the subtotal to the cent."* |
| **0:28–0:42** | **Official ILPA v2.0 Template** | **Notice Intake** → drops the unmodified official `ILPA-Reporting-Template-Version-2.0.xlsx` from `ilpa.org` → auto-skips `Suggested Guidance`, extracts `LP #5` net fee (`E25`: `$104,900.00`) and offset (`E24`: `$82,600.00`), `Subtotal Tied`. | *"Next, the unmodified official ILPA Reporting Template v2.0 straight from ilpa.org. Caliper skips the guidance tab automatically, reads Section A.1 cell E25 and E24, and verifies the roll-forward with zero warnings."* |
| **0:42–1:00** | **Exception Triage (`$84k` Gross vs `$0` Net)** | **Exception Triage** on `NORTHSTAR-IV` (`CITCO_BUYOUT_IV`) → `Breaks Found` badge, **`USD 84,000.00 gross / USD 0.00 net`**, clicks break row showing deterministic formula proof, exact `Source Cell` reference, and GP Inquiry tab. | *"In Exception Triage, a plus-42-thousand fee overcharge and minus-42-thousand offset shortfall cancel out to zero net—so naive dashboards show zero risk. Caliper surfaces $84,000 gross exposure across six breaks with exact Excel cell citations and diplomatic GP inquiry drafts."* |
| **1:00–1:12** | **NDA Mask, Theme & Audit Ledger** | Toggles `NDA Mask: On` (redacts fund & partner names), switches to Obsidian dark mode, restores Daylight & Mask Off, opens **Funds & Audit Ledger** showing saved fund + SHA-256 verification ledger. | *"Flip on NDA Mask before screen-sharing to redact fund and investor names across every view, and every verification run writes a tamper-evident SHA-256 manifest to the local `.pecheck` ledger."* |
| **1:12–1:26** | **Live-Formula `.xlsx` Workpaper & Scorecard** | Proof card displaying real formulas extracted from `Caliper_v0.6.0_Sample_Citco_Workpaper.xlsx` (`=SUM`, `=ROUND`, `=MIN`, `=MAX`, variance `= 0.00`), `57/57 pytest`, `4/4` wild admin, and `TIED_TO_PENNY` on Citco & official ILPA v2.0. | *"Controllers sign off in Excel, not black-box PDFs. Every line in the exported workpaper is a live formula tying to `0.00` against our Decimal engine. Grab v0.6.0 on GitHub—and if you have one scrubbed admin notice, send it over and I'll return a live-formula tie-out workbook within 24 hours."* |
