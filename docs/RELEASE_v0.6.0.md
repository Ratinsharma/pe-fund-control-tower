# Caliper v0.6.0 — Release Notes

> **Corrected on 24 December 2026.** This version gives wrong fees on some ordinary cases. See the known errors in the [README](../README.md). The passing results under Verification did not detect them. The administrator files were invented for this project, and their names have been changed.

**Caliper · Private Fund Fee & Offset Workbench (`v0.6.0`)**  
MIT-Licensed · Local-First · Pure `Decimal` (Zero `float` in `core/`) · Zero `innerHTML`

## Highlights

- **Focused 4-View Workbench:** Replaced the 7-tab "Control Tower" shell with four verification workflows (`Overview`, `Notice Intake`, `Exception Triage`, `Funds & Audit Ledger`), removing hardcoded Meridian close, toy clause compiler, and uncalibrated liquidity tabs from the UI.
- **Core Accounting & Audit Remediation:**
  - Fixed fund save/load/delete API contract (`POST /api/funds` accepts root or wrapped `term_sheet`) and added **Path 0: Blank Custom Fund**.
  - Added partner **completeness gate** (`INCOMPLETE_MISSING_PARTNERS`, `MISSING_PARTNER_NOTICE`) and plain-English run statuses (`Verified`, `Breaks Found`, `Incomplete — Missing Partners`, `Not Evaluated`).
  - Separated side-letter **`fee_discount_pct`** from flat **`fee_rate_override`**.
  - Added explicit **`excuse_allocation_mode`** (`REDUCE_DEAL_BASIS` default vs. `REALLOCATE_PARTICIPATING`).
  - Added **gross absolute material variance** (`total_abs_material_variance`) and **`material_variance_by_category`** so offsetting breaks never disguise exposure (e.g., `SAMPLE_WIDE_USD`: **`USD 42,000.00 gross / USD 42,000.00 net`**; corrected on 25 December 2026: v0.6.0 itself reports USD 84,000.00 gross / USD 0.00 net, which is wrong).
  - Enforced **currency-safe, latest-run-only rollups**, **content-hash idempotency**, and **immutable sign-offs** (`422` on duplicate override).
  - Fixed HTTP `500` on negative GP commitment, added `GET /api/system/offline-proof` (which returned a fixed value and measured nothing), stripped OS usernames/paths from `GET /api/system/deployment-mode`, fixed honest counterfactuals (`UNCLASSIFIED` when no 175-combo hypothesis matches exactly), and fixed NDA Mask persistence/coverage across inputs, tables, breadcrumbs, and exports.
- **Live-Formula `.xlsx` Audit Workpaper:** `build_fee_exception_excel` writes live formulas (`=SUM`, `=COUNTIF`, `=COUNTA`, `=ROUND`, `=MIN`, `=MAX`) across `1_Executive_Summary`, `2_Item_Exceptions`, and `3_ILPA_v2_Fee_Schedule`, deduplicating `FEE_OFFSET` rows sharing a partner's `MANAGEMENT_FEE` proof and removing leaked internal `SEC_*` tags.
- **Administrator layouts and ILPA v2.0:** Hardened `excel_csv_importer.py` and `fee_verifier.py` for four invented administrator layouts (USD, EUR, GBP and a single-investor PDF) (accounting dash zeros, `Reported Amount`/`Net Management Fee` mapping excluding `Commitment Amount`, footer disclaimer stops, unambiguous legal-name partner resolution), plus reading workbooks laid out like the **ILPA Reporting Template v2.0** and **ILPA Capital Call & Distribution Template v2.0** (auto-skipping guidance tabs, exact cell citations, and internal tie-out gates).
- **Controller Sign-Off Tie-Out Harness & 7-Tool Sandboxed MCP Server:**
  - Added `pe-fee-check validate-wild`, `pe-fee-check pilot-tieout`, turnkey `pilot_workspace/`, and `docs/pilot_runbook.md`.
  - Upgraded `pe-mcp` with `register_fund_terms`, idempotent live-formula export in `verify_fund_notice`, and `tieout_against_controller_sheet`.

## Verification

- `pytest -v`: **57/57 passed** (includes `test_zero_float_in_core_ast`, `test_zero_inner_html_in_frontend_js`, `test_cwe_1236_excel_formula_injection_escaping`, all 10 audit acceptance checks, wild admin suite, ILPA v2.0 template importers, controller tie-out suite, and 7-tool MCP sandbox tests).
- `pe-fee-check validate-wild`: **4/4 passed** (`SAMPLE_WIDE_USD`, `SAMPLE_EU_CSV`, `SAMPLE_GBP_EXCUSED`, `SAMPLE_SINGLE_LP_PDF`).
- `pe-fee-check demo-sec`: **3/3 passed** (`TZP_2025`, `INSIGHT_2023`, `EIC_2022`).
- `pe-close eval`: **22/22 passed (100.0%)**.
