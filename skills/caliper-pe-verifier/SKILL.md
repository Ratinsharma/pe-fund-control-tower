---
name: caliper-pe-verifier
description: Pure-Decimal private fund fee, offset, capital-call, recallable distribution, equalization, Shapley break explanation, and Takahashi-Alexander liquidity verification via Caliper CLI and workspace-sandboxed MCP tools.
---

# Caliper — Private Fund Fee & Cash-Flow Verification Skill

Use Caliper whenever an LP analyst, treasury team, GP CFO, fund accountant, or auditor needs **deterministic, zero-float** verification, explanation, or cash-flow forecasting against a Limited Partnership Agreement (`FeeTermSheet`).

**Known errors:** version 0.6.0 gives wrong fees for quarters with a rate change, part periods and half-years under the quarterly convention, for second and third quarters under 30/360, and in other cases listed in `tests/test_known_defects.py`. Tell the user before reporting any result, and never present one as final.

## Non-Negotiable Rules

1. **Never compute fund math in LLM tokens**: Always delegate arithmetic to Caliper CLI (`pe-fee-check`) or the 7 workspace-sandboxed MCP tools (`pe-mcp`).
2. **Respect Epistemic Honesty**: Surface `NOT_EVALUATED`, `AMBIGUOUS_MATCH`, and `POLICY_JUDGMENT_REQUIRED` verbatim. Never summarize a partial or unverified run as "all clear".
3. **Workspace Sandbox**: MCP file tools only accept relative paths inside `CALIPER_WORKSPACE_DIR` (rejecting `..` traversal and external absolute paths).
4. **Non-Reliance Framing**: Caliper outputs are automated mathematical tie-outs (MIT License, as is) — never legal opinions, certifications, or statutory audits.

## Available MCP Tools (7-Tool Workspace-Sandboxed Server)

1. `inspect_notice_intake(relative_path)` — Profile PDF/Excel/CSV notices, check ILPA v2.0 headers & subtotals, and return page/cell quotes.
2. `register_fund_terms(term_sheet)` — Validate and persist a `FeeTermSheet` (rates, discounts, excuse mode, legal partner names) in the local `.pecheck` store.
3. `verify_fund_notice(fund_id_or_sec_case, relative_notice_path=None, sheet_name=None, header_row=None, locale=None, column_mapping=None, export_workpaper=True, anonymize=False)` — Run idempotent pure-Decimal verification with unambiguous legal-name partner resolution and emit a live-formula `.xlsx` workpaper + `.pdf` report inside `outbox/`.
4. `tieout_against_controller_sheet(fund_id_or_sec_case, relative_notice_path, relative_signoff_path, locale=None, anonymize=False)` — Pilot acceptance tool: verify a notice, check live Excel formulas, and reconcile expected values penny-for-penny against a controller's sign-off sheet.
5. `explain_notice_breaks(run_id_or_sec_case, question)` — Run the 175-combination break solver with exact order-invariant Shapley attribution, separate interaction line, and zero-digit Fact-ID rendering (`UNCLASSIFIED` when no exact match exists).
6. `forecast_fund_and_liquidity(fund_id_or_sec_case, starting_unfunded=None, starting_nav=None)` — Project quarterly lifetime fees and Takahashi–Alexander Low/Base/High Next-4Q cash-flow bands.
7. `portfolio_control_summary(inbox_subfolder=None, available_cash="0.00")` — Execute SHA-256 deduplicated batch inbox routing and return the currency-safe portfolio rollup.

## Quick CLI Commands

```bash
pe-fee-check validate-wild
pe-fee-check pilot-tieout --terms pilot_workspace/terms/fund.json --notice pilot_workspace/inbox/notice.xlsx --signoff pilot_workspace/controller_signoff/signoff.csv
pe-fee-check demo-sec
pe-fee-check verify --terms terms.json --notice notice.xlsx
pe-fee-check forecast --case TZP_2025 --cash 15000000
pe-fee-check batch --inbox ./workspace/inbox --outbox ./workspace/outbox
pe-fee-check benchmark --funds 1000
```
