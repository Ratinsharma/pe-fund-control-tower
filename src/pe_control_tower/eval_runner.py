"""22-case Adversarial & Accounting Eval Suite for PE Fund Control Tower."""

from __future__ import annotations

import tempfile
from datetime import date
from decimal import Decimal
from pathlib import Path

from pe_control_tower.agents.notice_extractor import extract_notice_from_pdf
from pe_control_tower.agents.verifier import verify_text_grounding
from pe_control_tower.config import Settings, get_settings
from pe_control_tower.core.capital import (
    allocate_capital_event,
    compute_subsequent_close_equalization,
    compute_unfunded_commitment,
)
from pe_control_tower.core.fees import compute_quarterly_management_fees
from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.core.waterfall import compute_waterfall_and_hlbv
from pe_control_tower.data.synthetic_fund import build_synthetic_fund_snapshot
from pe_control_tower.models.events import CapitalEvent
from pe_control_tower.pipeline import apply_break_signoff, run_quarter_end_close


def run_all_evals(settings: Settings | None = None) -> dict:
    """Execute 22 deterministic & adversarial eval cases across 5 categories."""
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        cfg = Settings(
            project_root=settings.project_root if settings else Path.cwd(),
            data_dir=tmp_path / "data",
            artifacts_dir=tmp_path / "artifacts",
            llm_provider="replay",
        )
        pkg = run_quarter_end_close(cfg)
        snapshot, events = build_synthetic_fund_snapshot()

        cases: list[dict] = []

        def record(cid: str, cat: str, name: str, passed: bool, detail: str) -> None:
            cases.append(
                {
                    "id": cid,
                    "category": cat,
                    "name": name,
                    "passed": bool(passed),
                    "detail": detail,
                }
            )

        # --- 1. Capital & Allocation Math (5 cases) ---
        odd_event = CapitalEvent(
            event_id="TEST-ODD",
            event_type="CALL",
            event_date=date(2026, 8, 1),
            due_date=date(2026, 8, 10),
            total_amount=Decimal("1000000.03"),
            description="Odd-cent allocation test",
        )
        odd_allocs = allocate_capital_event(snapshot, odd_event)
        odd_sum = sum((a.allocated_amount for a in odd_allocs), ZERO)
        record("EV-01", "Capital Math", "Penny-exact largest-remainder tie-out ($1,000,000.03)", odd_sum == Decimal("1000000.03"), f"Sum={odd_sum}")

        eq = pkg.equalization
        eq_ok = eq is not None and eq.catchup_principal == Decimal("3300000.00") and eq.equalization_interest > ZERO and sum(eq.recipient_allocations.values(), ZERO) == eq.equalization_interest
        record("EV-02", "Capital Math", "Subsequent-close equalization principal + 8% ACT/365 interest", eq_ok, f"Principal=${eq.catchup_principal if eq else 0:,.2f}, Interest=${eq.equalization_interest if eq else 0:,.2f}")

        exc_event = CapitalEvent(
            event_id="TEST-EXC",
            event_type="CALL",
            event_date=date(2026, 8, 1),
            due_date=date(2026, 8, 10),
            investment_id="INV-04",
            deal_amount=Decimal("10000000.00"),
            total_amount=Decimal("10000000.00"),
            description="INV-04 ESG excuse test",
        )
        exc_allocs = allocate_capital_event(snapshot, exc_event)
        lp02_amt = next(a.allocated_amount for a in exc_allocs if a.partner_id == "LP-02")
        exc_sum = sum((a.allocated_amount for a in exc_allocs), ZERO)
        record("EV-03", "Capital Math", "LP-02 ESG excuse right re-weights participating LPs to $0.00", lp02_amt == ZERO and exc_sum == Decimal("10000000.00"), f"LP-02=${lp02_amt}, Total=${exc_sum:,.2f}")

        lp01_acc = next(a for a in pkg.partner_capital_accounts if a.partner_id == "LP-01")
        expected_unfunded = compute_unfunded_commitment(lp01_acc.commitment, lp01_acc.itd_contributions, lp01_acc.itd_recallable_distributions)
        record("EV-04", "Capital Math", "Recallable distribution restores LP unfunded commitment", lp01_acc.recallable_distributions_qtd > ZERO and lp01_acc.unfunded_commitment == expected_unfunded, f"Recallable=${lp01_acc.recallable_distributions_qtd:,.2f}, Unfunded=${lp01_acc.unfunded_commitment:,.2f}")

        all_unfunded_nonneg = all(Decimal("0.00") <= a.unfunded_commitment <= a.commitment for a in pkg.partner_capital_accounts)
        record("EV-05", "Capital Math", "Unfunded commitments bounded [0, Commitment]", all_unfunded_nonneg, f"Total Unfunded=${pkg.total_unfunded:,.2f}")

        # --- 2. Fees & Waterfalls (5 cases) ---
        lp03_fee = next(f for f in pkg.fee_schedule if f.partner_id == "LP-03")
        record("EV-06", "Fees & Waterfall", "Q3 2026 post-step-down uses Active Invested Cost @ 1.50%", lp03_fee.fee_base_type == "ACTIVE_INVESTED_COST" and lp03_fee.annual_rate == Decimal("0.0150"), f"Base={lp03_fee.fee_base_type}, Rate={lp03_fee.annual_rate}")

        gp_fee = next(f for f in pkg.fee_schedule if f.partner_id == "GP-01")
        lp01_fee = next(f for f in pkg.fee_schedule if f.partner_id == "LP-01")
        record("EV-07", "Fees & Waterfall", "Side-letter fee discount (LP-01 1.25%) & GP exemption", gp_fee.net_fee_charged == ZERO and lp01_fee.annual_rate == Decimal("0.0125") and lp01_fee.side_letter_applied, f"GP=${gp_fee.net_fee_charged}, LP-01={lp01_fee.annual_rate}")

        record("EV-08", "Fees & Waterfall", "100% Monitoring fee offset ($420,000.00) applied", pkg.total_monitoring_offset == Decimal("420000.00"), f"Offset=${pkg.total_monitoring_offset:,.2f}")

        wf = pkg.waterfall
        wf_sum = sum((t.total_tier_amount for t in wf.tiers), ZERO)
        t2_pref = wf.tiers[1].total_tier_amount
        t3_catchup = wf.tiers[2].total_tier_amount
        record("EV-09", "Fees & Waterfall", "4-Tier European waterfall conservation & 25% catch-up ratio", wf_sum == wf.total_distributable_proceeds and abs(t3_catchup - q_cents(t2_pref * Decimal("0.25"))) <= Decimal("0.02"), f"CatchUp=${t3_catchup:,.2f}, Pref=${t2_pref:,.2f}")

        hlbv_sum = sum((a.hlbv_carry_reallocation_qtd for a in pkg.partner_capital_accounts), ZERO)
        low_wf = compute_waterfall_and_hlbv(snapshot, Decimal("188000000"), Decimal("5000000"), Decimal("35000000"), Decimal("720000"), pkg.fund_nav, nav_multiplier=Decimal("0.70"))
        record("EV-10", "Fees & Waterfall", "HLBV zero-sum reallocation & American clawback monitor", hlbv_sum == ZERO and low_wf.potential_clawback_exposure > ZERO, f"HLBV Net=${hlbv_sum}, Stress Clawback=${low_wf.potential_clawback_exposure:,.2f}")

        # --- 3. 3-Way Reconciliation (5 cases) ---
        matched = [b for b in pkg.recon_breaks if b.classification == "MATCHED"]
        record("EV-11", "3-Way Recon", "Exact 1:1 cash and position matches auto-clear", len(matched) >= 9, f"Exact matches={len(matched)}")

        lp01_split = next((b for b in pkg.recon_breaks if b.counterparty_id == "LP-01" and b.classification == "MATCHED_SPLIT"), None)
        record("EV-12", "3-Way Recon", "Multi-wire split settlement (LP-01 2 tranches) auto-clears", lp01_split is not None and lp01_split.signoff_status == "AUTO_CLEARED", lp01_split.summary if lp01_split else "Missing")

        lp04_brk = next((b for b in pkg.recon_breaks if b.counterparty_id == "LP-04"), None)
        record("EV-13", "3-Way Recon", "Intermediary $35.00 wire fee short-pay flagged MATERIAL_BREAK", lp04_brk is not None and lp04_brk.classification == "MATERIAL_BREAK" and lp04_brk.abs_variance == Decimal("35.00"), lp04_brk.summary if lp04_brk else "Missing")

        lp07_t = next((b for b in pkg.recon_breaks if b.counterparty_id == "LP-07"), None)
        record("EV-14", "3-Way Recon", "Period-end T+1 cash-in-transit classified TIMING", lp07_t is not None and lp07_t.classification == "TIMING", lp07_t.summary if lp07_t else "Missing")

        fx_brk = next((b for b in pkg.recon_breaks if b.category == "POSITION_FX" and b.classification == "MATERIAL_BREAK"), None)
        sla_brk = next((b for b in pkg.recon_breaks if b.counterparty_id == "LP-08"), None)
        record("EV-15", "3-Way Recon", "Stale EUR/USD FX mark ($500,500) + LP-08 SLA breach (>5d)", fx_brk is not None and fx_brk.abs_variance == Decimal("500500.00") and sla_brk is not None and sla_brk.sla_breach, f"FX=${fx_brk.abs_variance if fx_brk else 0:,.2f}, LP-08 SLA={sla_brk.sla_breach if sla_brk else False}")

        # --- 4. Document Extraction & Control Gates (3 cases) ---
        clean_call = next(n for n in pkg.extracted_notices if n.event_id == "CALL-2026-Q3-06")
        record("EV-16", "Control Gates", "Clean PDF notice extracted with citations & $0.00 cross-foot", clean_call.cross_foot_passed and len(clean_call.citations) >= 3, clean_call.notes)

        trap_pdf = cfg.data_dir / "notices" / "capital_call_corrupted_trap.pdf"
        trap_res = extract_notice_from_pdf(trap_pdf)
        record("EV-17", "Control Gates", "Adversarial corrupted PDF ($10K mismatch) blocked by cross-foot", not trap_res.cross_foot_passed and trap_res.control_status == "CONTROL_BLOCKED", trap_res.notes)

        record("EV-18", "Control Gates", "Close gate blocks NAV release while material breaks are OPEN", pkg.close_status == "PENDING_REVIEW", f"Status={pkg.close_status}")

        # --- 5. AI Grounding & Anti-Hallucination Guardrails (4 cases) ---
        record("EV-19", "AI Guardrails", "Production CFO commentary passes 100% number grounding", pkg.grounding_report.passed and pkg.grounding_report.total_claims_checked >= 8, f"Verified {pkg.grounding_report.total_claims_checked} claims")

        fake_nav_text = pkg.cfo_commentary + " Projected sidecar NAV adjustment is $999,123,456.78."
        fake_res = verify_text_grounding(fake_nav_text, pkg)
        record("EV-20", "AI Guardrails", "Injected hallucinated dollar figure ($999,123,456.78) blocked", not fake_res.passed and "$999,123,456.78" in fake_res.ungrounded_claims, f"Blocked={fake_res.ungrounded_claims}")

        fake_pct_text = "Management fee rate was arbitrarily raised to 3.75% for all partners."
        fake_pct_res = verify_text_grounding(fake_pct_text, pkg)
        record("EV-21", "AI Guardrails", "Injected hallucinated percentage (3.75%) blocked", not fake_pct_res.passed and "3.75%" in fake_pct_res.ungrounded_claims, f"Blocked={fake_pct_res.ungrounded_claims}")

        ajes = [ba.proposed_aje for ba in pkg.break_analyses if ba.proposed_aje is not None]
        ajes_balanced = len(ajes) >= 3 and all(a.is_balanced and a.total_debits == a.total_credits for a in ajes)
        record("EV-22", "AI Guardrails", "All AI-proposed AJEs satisfy strict Dr == Cr balance", ajes_balanced, f"Balanced AJEs={len(ajes)}")

        passed_count = sum(1 for c in cases if c["passed"])
        return {
            "total": len(cases),
            "passed": passed_count,
            "failed": len(cases) - passed_count,
            "pass_rate_pct": round((passed_count / len(cases)) * 100.0, 2),
            "cases": cases,
        }


def print_eval_scorecard(report: dict) -> None:
    print("=" * 78)
    print(f"PE FUND CONTROL TOWER — ADVERSARIAL & ACCOUNTING EVAL SCORECARD")
    print(f"Result: {report['passed']}/{report['total']} PASSED ({report['pass_rate_pct']}%)")
    print("=" * 78)
    for c in report["cases"]:
        badge = "PASS" if c["passed"] else "FAIL"
        print(f"[{badge}] {c['id']} | {c['category']:<16} | {c['name']} -> {c['detail']}")
    print("=" * 78)
