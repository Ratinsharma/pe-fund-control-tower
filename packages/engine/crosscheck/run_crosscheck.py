"""
Differential fuzzer: compares Python `_compute_partner_fee_and_offset_pool`
against `bun packages/engine/crosscheck-cli.ts` on N random valid FeeTermSheet cases.

Run from repo root with:
  $env:PYTHONPATH = "src"
  .\\.venv\\Scripts\\python.exe packages\\engine\\crosscheck\\run_crosscheck.py --cases 100000
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import random
import subprocess
import sys
import time
from decimal import Decimal

from pe_control_tower.core.fee_verifier import _compute_partner_fee_and_offset_pool
from pe_control_tower.schemas.fee_terms import (
    AdversarialTrapChecks,
    BasisLevel,
    DayCountConvention,
    ExcuseAllocationMode,
    FeeBasisType,
    FeeTermSheet,
    OffsetDuplicationRule,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
    RoundingPolicy,
    StepDownTrigger,
)

FEE_TYPES = [
    "TRANSACTION",
    "MONITORING",
    "DEFERRED_INTEREST",
    "DIRECTORS_FEE",
    "BREAKUP_FEE",
    "ORG_EXPENSE_EXCESS",
    "PLACEMENT_AGENT_FEE",
    "OTHER",
]
EVENT_TYPES = [None, "ACQUISITION", "REALIZATION", "WRITEDOWN"]
BASES = [FeeBasisType.COMMITTED_CAPITAL, FeeBasisType.INVESTED_CAPITAL]
DAY_COUNTS = list(DayCountConvention)
ROUNDING = list(RoundingPolicy)
EXCUSE_MODES = list(ExcuseAllocationMode)
TRIGGERS = [
    StepDownTrigger.NONE,
    StepDownTrigger.INVESTMENT_PERIOD_END,
    StepDownTrigger.COMMITMENT_EXPIRY_DATE,
    StepDownTrigger.SUCCESSOR_FUND_CLOSE,
]


def _dec_str(rng: random.Random, lo: int, hi: int, cents: bool = True) -> str:
    whole = rng.randint(lo, hi)
    if not cents:
        return str(whole)
    return f"{whole}.{rng.randint(0, 99):02d}"


def _rate_str(rng: random.Random, lo_bps: int, hi_bps: int) -> str:
    bps = rng.randint(lo_bps, hi_bps)
    return f"{Decimal(bps) / Decimal(10000):.4f}"


def generate_case(rng: random.Random, idx: int) -> FeeTermSheet:
    start_year = rng.randint(2014, 2027)
    start_month = rng.randint(1, 12)
    start_day = rng.randint(1, 28)
    period_start = dt.date(start_year, start_month, start_day)
    span_days = rng.choice([0, 11, 30, 59, 89, 90, 91, 180, 364, rng.randint(1, 400)])
    period_end = period_start + dt.timedelta(days=span_days)

    trigger = rng.choice(TRIGGERS)
    step_down_date = None
    if trigger != StepDownTrigger.NONE:
        offset = rng.randint(-60, span_days + 60)
        step_down_date = period_start + dt.timedelta(days=offset)

    n_partners = rng.randint(1, 6)
    partners: list[PartnerFeeOverride] = []
    deal_ids = [f"D-{d}" for d in range(rng.randint(0, 4))]

    for p_idx in range(n_partners):
        excused = [d for d in deal_ids if rng.random() < 0.2]
        use_override = rng.random() < 0.2
        partners.append(
            PartnerFeeOverride(
                partner_id=f"LP-{p_idx + 1:02d}",
                partner_name=f"Partner {p_idx + 1}",
                commitment_usd=Decimal(_dec_str(rng, 0, 200_000_000, cents=rng.random() < 0.3)),
                is_gp=(p_idx == n_partners - 1 and rng.random() < 0.25),
                fee_exempt=(rng.random() < 0.1),
                fee_discount_pct=Decimal(_rate_str(rng, 0, 5000)) if rng.random() < 0.4 else Decimal("0.00"),
                fee_rate_override=Decimal(_rate_str(rng, 0, 300)) if use_override else None,
                excused_deal_ids=excused,
                prior_offset_carryforward=Decimal(_dec_str(rng, 0, 500_000)) if rng.random() < 0.35 else Decimal("0.00"),
            )
        )

    items: list[PortfolioCompanyFeeInput] = []
    for d_idx, deal_id in enumerate(deal_ids):
        ev = rng.choice(EVENT_TYPES)
        eff_date = None
        if ev is not None:
            eff_date = period_start + dt.timedelta(days=rng.randint(-45, span_days + 45))
        acquired = None
        if ev in ("REALIZATION", "WRITEDOWN") and rng.random() < 0.5:
            acquired = eff_date - dt.timedelta(days=rng.randint(0, span_days))
        items.append(
            PortfolioCompanyFeeInput(
                item_id=f"I-{d_idx + 1}",
                portfolio_company=f"Co-{d_idx + 1}",
                deal_id=deal_id,
                security_id=f"SEC-{d_idx + 1}" if rng.random() < 0.5 else "",
                fee_type=rng.choice(FEE_TYPES),
                gross_amount=Decimal(_dec_str(rng, 0, 1_500_000)) if rng.random() < 0.7 else Decimal("0.00"),
                fund_ownership_share=Decimal(_rate_str(rng, 1000, 10000)) if rng.random() < 0.5 else Decimal("1.0"),
                deferred_interest_amount=Decimal(_dec_str(rng, 0, 50_000)) if rng.random() < 0.3 else Decimal("0.00"),
                affiliated_fund_count=rng.randint(1, 3),
                write_down_amount=Decimal(_dec_str(rng, 0, 25_000_000)) if rng.random() < 0.35 else Decimal("0.00"),
                lpa_basis_amount=Decimal(_dec_str(rng, 0, 80_000_000)) if rng.random() < 0.8 else Decimal("0.00"),
                effective_date=eff_date,
                event_type=ev,
                acquired_date=acquired,
            )
        )

    org_cap = Decimal(_dec_str(rng, 0, 2_000_000)) if rng.random() < 0.3 else Decimal("0.00")
    org_itd = Decimal(_dec_str(rng, 0, 3_000_000)) if org_cap > 0 else Decimal("0.00")
    true_up_val = Decimal(_dec_str(rng, 0, 200_000)) if rng.random() < 0.35 else Decimal("0.00")
    if rng.random() < 0.35:
        true_up_val = -true_up_val

    return FeeTermSheet(
        fund_id=f"FUZZ-{idx}",
        fund_name=f"Fuzz Fund {idx}",
        period_label=f"P-{idx}",
        period_start=period_start,
        period_end=period_end,
        fee_basis_pre_step_down=rng.choice(BASES),
        fee_basis_post_step_down=rng.choice(BASES),
        annual_fee_rate_pre=Decimal(_rate_str(rng, 0, 300)),
        annual_fee_rate_post=Decimal(_rate_str(rng, 0, 300)),
        step_down_trigger=trigger,
        step_down_date=step_down_date,
        day_count=rng.choice(DAY_COUNTS),
        basis_level=rng.choice(list(BasisLevel)),
        excuse_allocation_mode=rng.choice(EXCUSE_MODES),
        offset_percentage=Decimal(_rate_str(rng, 0, 10000)),
        offset_duplication_rule=rng.choice(list(OffsetDuplicationRule)),
        rounding_policy=rng.choice(ROUNDING),
        prior_period_true_up=true_up_val,
        fee_waiver_amount=Decimal(_dec_str(rng, 0, 250_000)) if rng.random() < 0.3 else Decimal("0.00"),
        org_expenses_itd=org_itd,
        org_expense_cap=org_cap,
        partners=partners,
        portfolio_fee_items=items,
        traps=AdversarialTrapChecks(
            include_deferred_fee_interest_in_offset=rng.random() < 0.85,
            prevent_cross_fund_offset_duplication=True,
            enforce_security_level_basis=rng.random() < 0.5,
            apply_write_down_step_down=rng.random() < 0.8,
            carry_forward_excess_offsets_per_lp=rng.random() < 0.85,
            exclude_gp_commitment_from_fee_base=rng.random() < 0.85,
        ),
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cases", type=int, default=100000)
    parser.add_argument("--batch", type=int, default=5000)
    parser.add_argument("--seed", type=int, default=20261226)
    args = parser.parse_args()

    rng = random.Random(args.seed)
    t0 = time.perf_counter()
    compared = 0
    mismatches: list[dict] = []
    ts_errors = 0

    while compared < args.cases:
        count = min(args.batch, args.cases - compared)
        batch_terms = [generate_case(rng, compared + i) for i in range(count)]
        py_results = [_compute_partner_fee_and_offset_pool(t) for t in batch_terms]

        payload = "\n".join(
            json.dumps({"terms": json.loads(t.model_dump_json()), "notice": []})
            for t in batch_terms
        ) + "\n"

        proc = subprocess.run(
            ["bun", "packages/engine/crosscheck-cli.ts"],
            input=payload,
            text=True,
            capture_output=True,
            check=True,
        )
        out_lines = [ln for ln in proc.stdout.splitlines() if ln.strip()]
        if len(out_lines) != count:
            raise RuntimeError(f"Expected {count} output lines, got {len(out_lines)}")

        for i, line in enumerate(out_lines):
            ts_row = json.loads(line)
            if not ts_row.get("ok"):
                ts_errors += 1
                if len(mismatches) < 20:
                    mismatches.append(
                        {"case": compared + i, "error": ts_row.get("error"), "terms": json.loads(batch_terms[i].model_dump_json())}
                    )
                continue

            exp_fees, exp_offsets, _, proofs, _, _, _ = py_results[i]
            ts_partners = {p["partner_id"]: p for p in ts_row["partners"]}
            for partner in batch_terms[i].partners:
                pid = partner.partner_id
                tp = ts_partners.get(pid)
                if tp is None:
                    mismatches.append({"case": compared + i, "partner": pid, "issue": "missing_in_ts"})
                    continue
                proof = proofs[pid]
                checks = [
                    ("gross_fee", f"{proof.gross_fee:.2f}", tp["gross_fee"]),
                    ("current_offset_share", f"{proof.current_offset_share:.2f}", tp["current_offset_share"]),
                    ("applied_offset", f"{exp_offsets[pid]:.2f}", tp["applied_offset"]),
                    ("carryforward_out", f"{proof.carryforward_out:.2f}", tp["carryforward_out"]),
                    ("waiver_applied", f"{proof.fee_waiver_applied:.2f}", tp["waiver_applied"]),
                    ("true_up_adjustment", f"{proof.true_up_adjustment:.2f}", tp["true_up_adjustment"]),
                    ("net_fee", f"{exp_fees[pid]:.2f}", tp["net_fee"]),
                ]
                diffs = {k: {"py": py_v, "ts": ts_v} for k, py_v, ts_v in checks if py_v != ts_v}
                if diffs:
                    mismatches.append(
                        {
                            "case": compared + i,
                            "partner": pid,
                            "diffs": diffs,
                            "terms": json.loads(batch_terms[i].model_dump_json()),
                        }
                    )

        compared += count
        elapsed = time.perf_counter() - t0
        print(
            f"batch done: {compared}/{args.cases} cases | mismatches={len(mismatches)} | ts_errors={ts_errors} | {elapsed:.1f}s",
            flush=True,
        )

    summary = {
        "cases": compared,
        "mismatches": len(mismatches),
        "ts_errors": ts_errors,
        "elapsed_s": round(time.perf_counter() - t0, 2),
        "sample_mismatches": mismatches[:10],
    }
    print(json.dumps(summary, indent=2))
    return 0 if not mismatches and ts_errors == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
