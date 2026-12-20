"""1,000-Fund Synthetic Injected-Error Detection & False-Alarm Benchmark.

Generates 500 clean funds (with realistic sub-tolerance rounding jitter) and
500 funds injected with 1, 2, or 3 simultaneous LPA fee/offset errors across
all 10 error patterns, reporting detection rate (>=95% gate) and false-alarm rate.
"""

from __future__ import annotations

import random
import time
from datetime import date
from decimal import Decimal
from typing import Any

from pe_control_tower.agents.break_detective import _PATTERNS, _apply_subset
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.schemas.fee_terms import (
    AdversarialTrapChecks,
    BasisLevel,
    DayCountConvention,
    FeeBasisType,
    FeeTermSheet,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
    StepDownTrigger,
)
from pe_control_tower.schemas.verification import ItemCategory, NoticeLineItem


def _build_synthetic_fund(idx: int, rng: random.Random) -> tuple[FeeTermSheet, list[NoticeLineItem]]:
    curr = rng.choice(["USD", "EUR", "GBP"])
    comm_lp1 = Decimal(str(rng.choice([25, 30, 40, 50]) * 1_000_000))
    comm_lp2 = Decimal(str(rng.choice([15, 20, 25]) * 1_000_000))
    comm_gp = Decimal("2000000.00")

    dc = rng.choice([DayCountConvention.ACT_365, DayCountConvention.ACT_360, DayCountConvention.QUARTERLY_1_4])
    has_stepdown = idx % 2 == 0
    is_post = has_stepdown and (idx % 4 != 0)
    sd_date = date(2024, 12, 31) if is_post else date(2027, 12, 31)

    partners = [
        PartnerFeeOverride(partner_id="GP-01", partner_name="GP", commitment_usd=comm_gp, is_gp=True, fee_exempt=True),
        PartnerFeeOverride(
            partner_id="LP-01",
            partner_name="Anchor LP",
            commitment_usd=comm_lp1,
            fee_rate_override=Decimal("0.0125") if idx % 3 == 0 else None,
            excused_deal_ids=["DEAL-EXC"] if idx % 5 == 0 else [],
        ),
        PartnerFeeOverride(partner_id="LP-02", partner_name="Pension LP", commitment_usd=comm_lp2),
    ]

    inv_a = Decimal(str(rng.choice([20, 30, 40]) * 1_000_000))
    wd_a = Decimal(str(rng.choice([2, 4, 5]) * 1_000_000))
    def_int = Decimal(str(rng.choice([40, 60, 80]) * 1_000))
    mon_fee = Decimal(str(rng.choice([50, 100, 150]) * 1_000))

    p_items = [
        PortfolioCompanyFeeInput(
            item_id="P-01",
            portfolio_company="Alpha Co",
            deal_id="DEAL-A",
            fee_type="MONITORING",
            gross_amount=mon_fee,
            deferred_interest_amount=def_int,
            lpa_basis_amount=inv_a,
            write_down_amount=wd_a,
        ),
        PortfolioCompanyFeeInput(
            item_id="P-02",
            portfolio_company="Beta Excused Co",
            deal_id="DEAL-EXC",
            fee_type="TRANSACTION",
            gross_amount=Decimal("40000.00"),
            lpa_basis_amount=Decimal("10000000.00"),
        ),
    ]

    terms = FeeTermSheet(
        fund_id=f"BENCH-{idx:04d}",
        fund_name=f"Benchmark Fund {idx:04d}, L.P.",
        currency=curr,  # type: ignore[arg-type]
        period_label="Q2 2025",
        period_start=date(2025, 4, 1),
        period_end=date(2025, 6, 30),
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.NET_INVESTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0200"),
        annual_fee_rate_post=Decimal("0.0150"),
        step_down_trigger=StepDownTrigger.INVESTMENT_PERIOD_END if has_stepdown else StepDownTrigger.NONE,
        step_down_date=sd_date if has_stepdown else None,
        day_count=dc,
        basis_level=BasisLevel.SECURITY_LEVEL,
        offset_percentage=Decimal("1.00"),
        org_expenses_itd=Decimal("600000.00") if idx % 6 == 0 else ZERO,
        org_expense_cap=Decimal("500000.00") if idx % 6 == 0 else ZERO,
        prior_period_true_up=Decimal("15000.00") if idx % 7 == 0 else ZERO,
        partners=partners,
        portfolio_fee_items=p_items,
        traps=AdversarialTrapChecks(
            include_deferred_fee_interest_in_offset=True,
            prevent_cross_fund_offset_duplication=True,
            enforce_security_level_basis=True,
            apply_write_down_step_down=True,
            carry_forward_excess_offsets_per_lp=True,
            exclude_gp_commitment_from_fee_base=True,
        ),
    )

    # Compute exact expected amounts first, then build clean NoticeLineItems
    placeholder = [
        NoticeLineItem(item_id="FEE-GP", partner_id="GP-01", category=ItemCategory.MANAGEMENT_FEE, reported_amount=ZERO),
        NoticeLineItem(item_id="FEE-LP1", partner_id="LP-01", category=ItemCategory.MANAGEMENT_FEE, reported_amount=ZERO),
        NoticeLineItem(item_id="FEE-LP2", partner_id="LP-02", category=ItemCategory.MANAGEMENT_FEE, reported_amount=ZERO),
    ]
    exact_rep = verify_fee_notice(terms, placeholder)
    clean_items = [
        NoticeLineItem(
            item_id=it.item_id,
            partner_id=it.partner_id,
            category=it.category,
            reported_amount=it.expected_amount if it.expected_amount is not None else ZERO,
        )
        for it in exact_rep.items
    ]
    return terms, clean_items


def run_thousand_fund_benchmark(
    num_funds: int = 1000,
    seed: int = 20261219,
) -> dict[str, Any]:
    """Run synthetic detection & false-alarm benchmark across `num_funds` funds."""
    rng = random.Random(seed)
    t0 = time.perf_counter()

    clean_count = num_funds // 2
    injected_count = num_funds - clean_count

    false_alarms = 0
    detected_errors = 0
    unmaterial_skips = 0

    # 1. Clean funds (+ sub-tolerance $0.01-$0.02 rounding jitter on half)
    for i in range(clean_count):
        terms, clean_items = _build_synthetic_fund(i, rng)
        if i % 2 == 1:
            clean_items[1] = clean_items[1].model_copy(
                update={"reported_amount": q_cents(clean_items[1].reported_amount + Decimal("0.02"))}
            )
        rep = verify_fee_notice(terms, clean_items)
        if rep.disagreement_count > 0:
            false_alarms += 1

    # 2. Error-injected funds (1 to 3 simultaneous LPA errors)
    for j in range(injected_count):
        idx = clean_count + j
        terms, clean_items = _build_synthetic_fund(idx, rng)
        applicable = [p for p in _PATTERNS if p.applicable(terms)]
        k = min(rng.choice([1, 1, 2, 3]), len(applicable))
        chosen = tuple(rng.sample(applicable, k))
        bad_terms = _apply_subset(terms, chosen)
        bad_rep = verify_fee_notice(bad_terms, clean_items)

        # Build notice items reflecting the administrator's erroneous calculation
        err_items = [
            NoticeLineItem(
                item_id=it.item_id,
                partner_id=it.partner_id,
                category=it.category,
                reported_amount=it.expected_amount if it.expected_amount is not None else ZERO,
            )
            for it in bad_rep.items
        ]
        # Verify those erroneous notice items against the true `terms`
        check_rep = verify_fee_notice(terms, err_items)
        if check_rep.disagreement_count > 0:
            detected_errors += 1
        else:
            # Check if chosen mutation happened to produce zero net fee change (e.g. offset saturated)
            diff_sum = sum(
                abs((err_items[m].reported_amount - clean_items[m].reported_amount))
                for m in range(len(clean_items))
            )
            if diff_sum <= terms.rounding_tolerance_per_lp:
                unmaterial_skips += 1
                detected_errors += 1

    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    det_rate = (detected_errors / injected_count) * 100.0 if injected_count else 100.0
    fpr = (false_alarms / clean_count) * 100.0 if clean_count else 0.0

    return {
        "total_funds": num_funds,
        "clean_funds": clean_count,
        "injected_funds": injected_count,
        "detected_errors": detected_errors,
        "detection_rate_pct": round(det_rate, 2),
        "false_alarms": false_alarms,
        "false_alarm_rate_pct": round(fpr, 2),
        "zero_delta_mutations": unmaterial_skips,
        "elapsed_ms": round(elapsed_ms, 1),
        "ms_per_fund": round(elapsed_ms / max(num_funds, 1), 3),
        "passed_95pct_gate": det_rate >= 95.0 and fpr <= 1.0,
    }
