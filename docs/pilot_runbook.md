# Caliper v0.6.0 — Pilot Deployment Runbook

> **Do not run a pilot with this version.** It gives wrong fees on some ordinary cases. See the known errors in the [README](../README.md).

> **Non-Reliance Oversight Evidence:** Caliper performs deterministic, pure-`Decimal` mathematical tie-outs against user-supplied LPA terms and administrator notices. Outputs are MIT-licensed worksheets for human review—not statutory audits, legal opinions, or NAV release gates.

## 1. Choose the Right Workflow

- **GP Controller / Fund Admin Oversight (Primary):** Run pre-release administrator `.xlsx`/`.csv` allocation schedules against the full fund partner roster (supports arbitrary legal entity names, multi-tab offset headers, US/EU locales, accounting dash zeros `-`/`€ -`/`£ -`, side-letter `fee_discount_pct`, and `REDUCE_DEAL_BASIS` vs. `REALLOCATE_PARTICIPATING` excuse modes).
- **LP Single-Investor Verification:** Run single-LP PDF notices (no peer LP data required) in `LP_ONLY` mode to verify gross fee, confirmed offsets, and generate ILPA v2.0 disclosure requests for unprovided schedules.

## 2. Dry-Run Protocol (First Fund, First Quarter)

1. Confirm LPA terms directly with the controller or counsel (`annual_fee_rate_pre/post`, `step_down_date`, `day_count`, `fee_discount_pct`, `excuse_allocation_mode`, `offset_percentage`).
2. Save terms locally via **Funds & Audit Ledger → Save Active Fund** (or MCP `register_fund_terms`).
3. Drop the raw admin notice into **Notice Intake** (or call MCP `inspect_notice_intake` + `verify_fund_notice`).
4. Review the **Verification Status** banner (`Verified`, `Breaks Found`, `Incomplete — Missing Partners`, or `Not Evaluated`) and any sub-cent rounding warnings.
5. Export the **Live-Formula `.xlsx` Workpaper** (`1_Executive_Summary`, `2_Item_Exceptions`, `3_ILPA_v2_Fee_Schedule`) — most calculated cells are Excel formulas (`=ROUND`, `=MIN`, `=MAX`, `=SUM`, `=COUNTIF`). The gross fee in a quarter with a rate change is a typed-in value. Run `pe-fee-check pilot-tieout` (or MCP `tieout_against_controller_sheet`) against the controller's sign-off sheet in `pilot_workspace/` to confirm `TIED_TO_PENNY`.

## 3. Agent & MCP Integration (Workspace-Sandboxed)

Configure Claude Desktop, Codex, or an internal agent to launch `pe-mcp` with `CALIPER_WORKSPACE_DIR` pointing at a dedicated drop folder:

```json
{
  "mcpServers": {
    "caliper-pe-verifier": {
      "command": "pe-mcp",
      "env": {
        "CALIPER_WORKSPACE_DIR": "/path/to/isolated/caliper_workspace"
      }
    }
  }
}
```

Available tools (all file paths confined to `CALIPER_WORKSPACE_DIR`):
1. `inspect_notice_intake` — profile `.xlsx`/`.csv`/`.pdf`, check subtotals & ILPA v2.0 headers.
2. `register_fund_terms` — validate and store a `FeeTermSheet` in `.pecheck`.
3. `verify_fund_notice` — idempotent verification + live-formula `.xlsx` and `.pdf` export to `outbox/` (`anonymize=True` supported for NDA masking).
4. `tieout_against_controller_sheet` — pilot acceptance tie-out checking live Excel formulas and matching expected fees penny-for-penny against a controller sign-off schedule.
5. `explain_notice_breaks` — 175-combo counterfactual solver + Shapley attribution (`UNCLASSIFIED` when no exact match exists).
6. `forecast_fund_and_liquidity` — lifetime fee & Takahashi–Alexander pacing projections.
7. `portfolio_control_summary` — SHA-256 deduplicated batch inbox routing & currency-safe rollups.

## 4. Where it runs

- **One person, one computer:** data is kept in a local SQLite file (`.pecheck`). The tests fail if the app connects to another computer. **Never place a live `.pecheck` file on OneDrive, Dropbox, or a shared SMB drive.**
- **No team mode:** there is no login and no PostgreSQL support. `deploy/docker-compose.team.yml` was never finished.

## 5. Self-Check Commands

```bash
pe-fee-check validate-wild   # Check four invented administrator layouts
pe-fee-check pilot-tieout --terms pilot_workspace/terms/fund.json --notice pilot_workspace/inbox/notice.xlsx --signoff pilot_workspace/controller_signoff/signoff.csv
pe-fee-check demo-sec        # Run three invented examples based on SEC cases
pe-close eval                # Run 22/22 Accounting & Control Eval Scorecard
pytest -v                    # Run full regression suite
```
