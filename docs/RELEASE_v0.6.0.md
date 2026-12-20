# Caliper v0.6.0 — Release Notes

**Caliper · Private Fund Fee & Offset Workbench (`v0.6.0`)**  
MIT-Licensed · Local-First · Pure `Decimal` (Zero `float` in `core/`) · Zero `innerHTML`

## Highlights

- **Focused 4-View Workbench:** Replaced the 7-tab "Control Tower" shell with four verification workflows (`Overview`, `Notice Intake`, `Exception Triage`, `Funds & Audit Ledger`), removing hardcoded Meridian close, toy clause compiler, and uncalibrated liquidity tabs from the UI.
- **Core Accounting & Audit Remediation:**
  - Fixed fund save/load/delete API contract (`POST /api/funds` accepts root or wrapped `term_sheet`) and added **Path 0: Blank Custom Fund**.
  - Added partner **completeness gate** (`INCOMPLETE_MISSING_PARTNERS`, `MISSING_PARTNER_NOTICE`) and plain-English run statuses (`Verified`, `Breaks Found`, `Incomplete — Missing Partners`, `Not Evaluated`).
  - Separated side-letter **`fee_discount_pct`** from flat **`fee_rate_override`**.
  - Added explicit **`excuse_allocation_mode`** (`REDUCE_DEAL_BASIS` default vs. `REALLOCATE_PARTICIPATING`).
  - Added **gross absolute material variance** (`total_abs_material_variance`) and **`material_variance_by_category`** so offsetting breaks never disguise exposure (e.g., `CITCO_BUYOUT_IV`: **`USD 84,000.00 gross / USD 0.00 net`**).
  - Enforced **currency-safe, latest-run-only rollups**, **content-hash idempotency**, and **immutable sign-offs** (`422` on duplicate override).
  - Fixed HTTP `500` on negative GP commitment, added `GET /api/system/offline-proof`, stripped OS usernames/paths from `GET /api/system/deployment-mode`, fixed honest counterfactuals (`UNCLASSIFIED` when no 175-combo hypothesis matches exactly), and fixed NDA Mask persistence/coverage across inputs, tables, breadcrumbs, and exports.
- **Live-Formula `.xlsx` Audit Workpaper:** `build_fee_exception_excel` writes live formulas (`=SUM`, `=COUNTIF`, `=COUNTA`, `=ROUND`, `=MIN`, `=MAX`) across `1_Executive_Summary`, `2_Item_Exceptions`, and `3_ILPA_v2_Fee_Schedule`, deduplicating `FEE_OFFSET` rows sharing a partner's `MANAGEMENT_FEE` proof and removing leaked internal `SEC_*` tags.
- **Wild Administrator & Official ILPA v2.0 Validation:** Hardened `excel_csv_importer.py` and `fee_verifier.py` for real Citco, SS&C EU, Alter Domus GBP, and Juniper single-LP PDF layouts (accounting dash zeros, `Reported Amount`/`Net Management Fee` mapping excluding `Commitment Amount`, footer disclaimer stops, unambiguous legal-name partner resolution), plus native ingestion of official **ILPA Reporting Template v2.0** and **ILPA Capital Call & Distribution Template v2.0** workbooks (auto-skipping guidance tabs, exact cell citations, and internal tie-out gates).
- **Controller Sign-Off Tie-Out Harness & 7-Tool Sandboxed MCP Server:**
  - Added `pe-fee-check validate-wild`, `pe-fee-check pilot-tieout`, turnkey `pilot_workspace/`, and `docs/pilot_runbook.md`.
  - Upgraded `pe-mcp` with `register_fund_terms`, idempotent live-formula export in `verify_fund_notice`, and `tieout_against_controller_sheet`.

## Verification

- `pytest -v`: **57/57 passed** (includes `test_zero_float_in_core_ast`, `test_zero_inner_html_in_frontend_js`, `test_cwe_1236_excel_formula_injection_escaping`, all 10 audit acceptance checks, wild admin suite, ILPA v2.0 template importers, controller tie-out suite, and 7-tool MCP sandbox tests).
- `pe-fee-check validate-wild`: **4/4 passed** (`CITCO_BUYOUT_IV`, `SSC_EUROPA_EU`, `ALTER_DOMUS_GBP_EXCUSED`, `JUNIPER_SINGLE_LP_PDF`).
- `pe-fee-check demo-sec`: **3/3 passed** (`TZP_2025`, `INSIGHT_2023`, `EIC_2022`).
- `pe-close eval`: **22/22 passed (100.0%)**.
