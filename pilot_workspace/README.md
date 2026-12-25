# Caliper Pilot Drop Workspace

> **Not ready for real notices.** Version 0.6.0 gives wrong fees on some ordinary cases. See the known errors in the [README](../README.md).

Drop 3–5 anonymized administrator notices and the controller's matching expected-fee sign-off sheet here to execute the real-world acceptance tie-out.

## Directory Layout

- `terms/` — Confirmed fund `FeeTermSheet` JSON files (copy `template_fund_terms.json`).
- `inbox/` — Raw anonymized admin notices (`.xlsx`, `.csv`, or `.pdf`).
- `controller_signoff/` — Controller's expected-fee sign-off schedules (`.xlsx` or `.csv`, copy `template_controller_signoff.csv`).
- `outbox/` — Generated live-formula `.xlsx` workpapers and `.pdf` exception reports.

## Run Acceptance Tie-Out

```bash
pe-fee-check pilot-tieout \
  --terms pilot_workspace/terms/my_fund.json \
  --notice pilot_workspace/inbox/my_admin_notice.xlsx \
  --signoff pilot_workspace/controller_signoff/my_signoff.csv \
  --out-dir pilot_workspace/outbox
```

Exit code `0` means `TIED_TO_PENNY` (every row in the controller's sign-off sheet matched Caliper's `Decimal` output and every live Excel formula in `3_ILPA_v2_Fee_Schedule` verified to `0.00`). Exit code `2` reports exact per-partner differences.

For NDA-safe external sharing, add `--anonymize`. For EU semicolon CSVs, add `--locale EU`.
