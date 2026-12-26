"""
Differential crosscheck for `verify_fee_notice` (Python vs TypeScript).

Run from repo root with:
  $env:PYTHONPATH = "src"
  .\\.venv\\Scripts\\python.exe packages\\engine\\crosscheck\\run_notice_crosscheck.py --cases 5000 --seed 11
"""

from __future__ import annotations

import argparse
import json
import random
import subprocess
import sys
import time
from decimal import Decimal

from pe_control_tower.core.fee_verifier import (
    _cause_hypotheses,
    _compute_partner_fee_and_offset_pool,
    verify_fee_notice,
)
from pe_control_tower.schemas.fee_terms import FeeTermSheet
from pe_control_tower.schemas.verification import ItemCategory, NoticeLineItem

sys.path.insert(0, str(__import__("pathlib").Path(__file__).parent))
from run_crosscheck import generate_case  # noqa: E402


def generate_notice(rng: random.Random, terms: FeeTermSheet) -> list[NoticeLineItem]:
    fees, offsets, _, _, _, _, _ = _compute_partner_fee_and_offset_pool(terms)
    items: list[NoticeLineItem] = []
    idx = 0
    for p in terms.partners:
        if rng.random() < 0.08:
            # Occasionally omit a partner to test MISSING-*
            continue
        pid = p.partner_id
        net = fees.get(pid, Decimal("0.00"))
        off = offsets.get(pid, Decimal("0.00"))
        gross = net + off
        base_fee = gross if terms.fee_line_basis == "GROSS" else net
        delta = Decimal("0.00")
        roll = rng.random()
        if roll < 0.15:
            delta = Decimal(f"{rng.randint(-5, 5) / 100:.2f}")
        elif roll < 0.35:
            delta = Decimal(f"{rng.randint(-25000, 25000) / 100:.2f}")
        reported = max(Decimal("0.00"), base_fee + delta)
        idx += 1
        items.append(
            NoticeLineItem(
                item_id=f"L-{idx}",
                partner_id=pid,
                partner_name=p.partner_name,
                category=ItemCategory.MANAGEMENT_FEE,
                reported_amount=reported,
                description="Quarterly management fee",
            )
        )
        if off > 0 and rng.random() < 0.65:
            off_delta = Decimal("0.00") if rng.random() < 0.6 else Decimal(f"{rng.randint(-5000, 5000) / 100:.2f}")
            off_amt = max(Decimal("0.00"), off + off_delta)
            if rng.random() < 0.3:
                off_amt = -off_amt
            idx += 1
            items.append(
                NoticeLineItem(
                    item_id=f"L-{idx}",
                    partner_id=pid,
                    partner_name=p.partner_name,
                    category=ItemCategory.FEE_OFFSET,
                    reported_amount=off_amt,
                    description="Fee offset credit",
                )
            )
        if rng.random() < 0.12:
            idx += 1
            items.append(
                NoticeLineItem(
                    item_id=f"L-{idx}",
                    partner_id=pid,
                    partner_name=p.partner_name,
                    category=rng.choice([ItemCategory.EQUALIZATION_PRINCIPAL, ItemCategory.EQUALIZATION_INTEREST]),
                    reported_amount=Decimal(f"{rng.randint(1000, 50000000) / 100:.2f}"),
                    description="Late-investor catch-up",
                )
            )
    if rng.random() < 0.08:
        idx += 1
        items.append(
            NoticeLineItem(
                item_id=f"L-{idx}",
                partner_id="LP-UNKNOWN",
                category=ItemCategory.MANAGEMENT_FEE,
                reported_amount=Decimal("10000.00"),
            )
        )
    if not items:
        items.append(
            NoticeLineItem(
                item_id="L-1",
                partner_id=terms.partners[0].partner_id,
                category=ItemCategory.MANAGEMENT_FEE,
                reported_amount=Decimal("0.00"),
            )
        )
    return items


def break_one_rule(
    rng: random.Random, terms: FeeTermSheet, notice: list[NoticeLineItem]
) -> list[NoticeLineItem]:
    """Rebill the notice as if one rule had been broken, so named causes are compared too."""
    code, fees, offsets = rng.choice(_cause_hypotheses(terms))
    del code
    out: list[NoticeLineItem] = []
    for item in notice:
        pid = item.partner_id
        if pid not in fees:
            out.append(item)
            continue
        if item.category == ItemCategory.FEE_OFFSET:
            amount = offsets[pid]
        elif terms.fee_line_basis == "GROSS":
            amount = fees[pid] + offsets[pid]
        else:
            amount = fees[pid]
        out.append(item.model_copy(update={"reported_amount": amount}))
    return out


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cases", type=int, default=5000)
    parser.add_argument("--seed", type=int, default=11)
    parser.add_argument(
        "--broken-share", type=float, default=0.25, help="share of bills made by breaking one rule"
    )
    parser.add_argument("--batch", type=int, default=5000)
    args = parser.parse_args()

    rng = random.Random(args.seed)
    # Separate stream, so the cases for a given seed stay the same as before.
    break_rng = random.Random(args.seed + 1_000_003)
    t0 = time.perf_counter()
    compared = 0
    mismatches = []
    bills_with_named_cause = 0

    while compared < args.cases:
        count = min(args.batch, args.cases - compared)
        cases: list[tuple[FeeTermSheet, list[NoticeLineItem]]] = []
        for i in range(count):
            t = generate_case(rng, compared + i)
            basis = rng.choice([None, "NET", "GROSS"])
            t = t.model_copy(update={"fee_line_basis": basis})
            notice = generate_notice(rng, t)
            if break_rng.random() < args.broken_share:
                notice = break_one_rule(break_rng, t, notice)
            cases.append((t, notice))

        py_reports = [verify_fee_notice(t, n) for t, n in cases]
        payload = "\n".join(
            json.dumps(
                {
                    "terms": json.loads(t.model_dump_json()),
                    "notice": [json.loads(x.model_dump_json()) for x in n],
                }
            )
            for t, n in cases
        ) + "\n"

        proc = subprocess.run(
            ["bun", "packages/engine/crosscheck-cli.ts"],
            input=payload,
            text=True,
            capture_output=True,
            check=True,
        )
        out_lines = [ln for ln in proc.stdout.splitlines() if ln.strip()]
        assert len(out_lines) == count

        for i, line in enumerate(out_lines):
            row = json.loads(line)
            ts_rep = row["notice_report"]
            py_rep = py_reports[i]
            if any(it.cause_code for it in py_rep.items):
                bills_with_named_cause += 1
            checks = [
                ("verification_status", py_rep.verification_status.value, ts_rep["verification_status"]),
                ("missing_partner_ids", py_rep.missing_partner_ids, ts_rep["missing_partner_ids"]),
                ("items_checked", py_rep.items_checked, ts_rep["items_checked"]),
                ("verified_full_count", py_rep.verified_full_count, ts_rep["verified_full_count"]),
                ("rounding_delta_count", py_rep.rounding_delta_count, ts_rep["rounding_delta_count"]),
                ("disagreement_count", py_rep.disagreement_count, ts_rep["disagreement_count"]),
                ("partial_count", py_rep.partial_count, ts_rep["partial_count"]),
                ("not_evaluated_count", py_rep.not_evaluated_count, ts_rep["not_evaluated_count"]),
                ("total_reported", f"{py_rep.total_reported:.2f}", ts_rep["total_reported"]),
                ("total_expected", f"{py_rep.total_expected:.2f}", ts_rep["total_expected"]),
                ("total_material_variance", f"{py_rep.total_material_variance:.2f}", ts_rep["total_material_variance"]),
                ("total_abs_material_variance", f"{py_rep.total_abs_material_variance:.2f}", ts_rep["total_abs_material_variance"]),
                ("total_rounding_delta", f"{py_rep.total_rounding_delta:.2f}", ts_rep["total_rounding_delta"]),
                (
                    "cause_codes",
                    [it.cause_code for it in py_rep.items],
                    [it["cause_code"] for it in ts_rep["items"]],
                ),
            ]
            diffs = {k: {"py": pv, "ts": tv} for k, pv, tv in checks if pv != tv}
            if diffs:
                mismatches.append({"case": compared + i, "diffs": diffs})

        compared += count
        print(
            f"batch done: {compared}/{args.cases} cases | mismatches={len(mismatches)} | {time.perf_counter() - t0:.1f}s",
            flush=True,
        )

    summary = {
        "cases": args.cases,
        "mismatches": len(mismatches),
        "bills_with_a_named_cause": bills_with_named_cause,
        "elapsed_s": round(time.perf_counter() - t0, 2),
        "sample_mismatches": mismatches[:10],
    }
    print(json.dumps(summary, indent=2))
    return 0 if not mismatches else 1


if __name__ == "__main__":
    sys.exit(main())
