# Caliper v0.6.0 — Synced Demo Narration Script (`caliper_v0.6.0_demo.mp4`)

> **On hold. Do not send or publish anything from this file.** The statements below were written before version 0.6.0 was tested against hand-worked answers. Several were wrong:
>
> - The "Citco", "SS&C", "Alter Domus" and "Juniper" files were made up for this project. None came from those firms.
> - Passing tests did not show correct fees. See the known errors in the [README](../README.md).
> - The SEC examples use invented amounts.
> - "Zero hardcoded totals" is not true for a quarter with a rate change.
> - The run checksum does not cover individual lines, and "offline proof" showed a fixed value, not a measurement.

> The chapter text below does not repeat test counts, and it does not describe checks the program does not do.

> **Use:** `caliper_v0.6.0_demo.mp4` ships with crisp built-in lower-third captions so it plays cleanly muted on LinkedIn and GitHub Releases. If you want to record a live voiceover (for example, in StillNote or OBS while playing the video), follow these exact chapter cues.

| Time | Chapter | Visual on Screen | Voiceover Script |
|---|---|---|---|
| **0:00–0:11** | **Overview** | 4-view Private Fund Fee & Offset Workbench. The offline-proof screen reports where data is kept. It measures no network traffic. | *"Caliper v0.6.0 is a free, MIT-licensed private-fund management-fee and offset workbench. The fee calculation runs on this computer in Decimal arithmetic, with no LLM in the arithmetic."* |
| **0:11–0:28** | **Messy Multi-Tab Citco Intake** | **Notice Intake** → drops `Citco_Northstar_Buyout_IV_Q3_2026.xlsx` → auto-selects `Fee_Allocation_Schedule`, header row 5, `Net Management Fee` (skipping `Commitment Amount`), dash zeros, and ties subtotal. | *"Most fee checkers break on real administrator workbooks. Here I drop a messy multi-tab Citco notice with an offset row-5 header, dash zeros, legal entity names, and footnotes below the total. Caliper skips Commitment Amount, reads the table cleanly, and ties the subtotal to the cent."* |
| **0:28–0:42** | **ILPA v2.0 layout** | **Notice Intake** → a workbook laid out like the ILPA Reporting Template v2.0 → skips `Suggested Guidance`, reads `LP #5` net fee (`E25`: `$104,900.00`) and offset (`E24`: `$82,600.00`), and checks that the net fee equals the gross fee minus the offset. | *"Next, a workbook laid out like the ILPA Reporting Template v2.0. Caliper skips the guidance tab, reads cells E25 and E24, and checks that the net fee equals the gross fee minus the offset."* |
| **0:42–1:00** | **Exception Triage (`$42,000.00`, counted once)** | **Exception Triage** on `NORTHSTAR-IV` (`CITCO_BUYOUT_IV`) → `Breaks Found` badge, **`USD 42,000.00`, counted once**, clicks break row showing deterministic formula proof, exact `Source Cell` reference, and GP Inquiry tab. | *"In Exception Triage, the fee overcharge and the offset shortfall are the same $42,000.00, counted once. Caliper shows that amount across the breaks with exact Excel cell citations and diplomatic GP inquiry drafts."* |
| **1:00–1:12** | **NDA Mask, Theme & Audit Ledger** | Toggles `NDA Mask: On` (redacts fund & partner names), switches to Obsidian dark mode, restores Daylight & Mask Off, opens **Funds & Audit Ledger** showing the saved fund and the SHA-256 checksum. | *"Flip on NDA Mask before screen-sharing to redact fund and investor names across every view. Each run stores a SHA-256 checksum of the report. The checksum is not signed, and an older checksum does not cover individual lines."* |
| **1:12–1:26** | **Live-Formula `.xlsx` Workpaper** | The exported workpaper uses `=SUMPRODUCT`, `=ROUND`, `=MIN`, and `=MAX`. Most calculated cells are formulas. The gross fee in a quarter with a rate change is a typed-in value. | *"Controllers sign off in Excel, not black-box PDFs. Most calculated cells in the export are formulas. The gross fee in a quarter with a rate change is typed in. The row variance is reported minus expected, with the same sign used in the total."* |
