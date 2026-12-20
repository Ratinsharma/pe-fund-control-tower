"""End-to-end Quarter-End Close pipeline orchestrator & Maker-Checker state manager."""

from __future__ import annotations

import csv
import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

from pe_control_tower.config import Settings, get_settings
from pe_control_tower.core.capital import (
    allocate_capital_event,
    compute_subsequent_close_equalization,
)
from pe_control_tower.core.controls import append_audit_log, run_control_assertions
from pe_control_tower.core.fees import compute_quarterly_management_fees
from pe_control_tower.core.money import ZERO, q_cents, q_rate
from pe_control_tower.core.notice_parser import extract_notice_from_pdf
from pe_control_tower.core.partner_capital import (
    build_partner_capital_accounts,
    build_schedule_of_investments,
)
from pe_control_tower.core.reconciliation import run_three_way_reconciliation
from pe_control_tower.core.waterfall import compute_waterfall_and_hlbv
from pe_control_tower.data.synthetic_fund import (
    build_synthetic_fund_snapshot,
    generate_synthetic_artifacts,
)
from pe_control_tower.models.audit import (
    AuditLogEntry,
    BreakAnalysis,
    JournalEntryLine,
    NumberGroundingResult,
    ProposedAJE,
    SignOffAction,
)
from pe_control_tower.models.events import BankWireRow, CustodianRow, LedgerRow
from pe_control_tower.models.outputs import ClosePackage, ReconBreak
from pe_control_tower.reporting.excel_workpaper import build_excel_workpaper
from pe_control_tower.reporting.ilpa_pdf import generate_ilpa_pdf


def _load_feeds(
    paths: dict[str, Path],
) -> tuple[list[LedgerRow], list[CustodianRow], list[BankWireRow]]:
    with paths["admin_gl"].open("r", encoding="utf-8") as f:
        gl = [LedgerRow.model_validate(r) for r in csv.DictReader(f)]
    with paths["custodian_positions"].open("r", encoding="utf-8") as f:
        cust = [CustodianRow.model_validate(r) for r in csv.DictReader(f)]
    with paths["bank_wires"].open("r", encoding="utf-8") as f:
        bank = [BankWireRow.model_validate(r) for r in csv.DictReader(f)]
    return gl, cust, bank


def _build_deterministic_break_analyses(recon_breaks: list[ReconBreak]) -> list[BreakAnalysis]:
    """Build deterministic break dossiers with balanced AJEs (zero LLM math)."""
    analyses: list[BreakAnalysis] = []
    for brk in recon_breaks:
        if brk.classification in ("MATCHED", "MATCHED_SPLIT", "IMMATERIAL_ROUNDING"):
            continue
        aje: ProposedAJE | None = None
        if brk.classification == "MATERIAL_BREAK":
            amt = brk.abs_variance
            aje = ProposedAJE(
                aje_id=f"AJE-{brk.break_id}",
                description=f"Deterministic adjusting entry for {brk.reference_id}",
                lines=[
                    JournalEntryLine(
                        account="6210 - Broken Deal / Valuation Expense",
                        debit=amt,
                        credit=ZERO,
                        memo=brk.summary,
                    ),
                    JournalEntryLine(
                        account="2100 - Accrued Expenses / Custodian Variance",
                        debit=ZERO,
                        credit=amt,
                        memo=f"Offset for {brk.reference_id}",
                    ),
                ],
                total_debits=amt,
                total_credits=amt,
                is_balanced=True,
            )
        analyses.append(
            BreakAnalysis(
                break_id=brk.break_id,
                root_cause=brk.summary,
                evidence_citations=[f"Ref={brk.reference_id}", f"Counterparty={brk.counterparty_id}"],
                proposed_aje=aje,
                draft_query_email=(
                    f"Subject: Reconciliation Inquiry — {brk.reference_id} ({brk.break_id})\n"
                    f"Please confirm observed amount ${brk.observed_amount:,.2f} vs. expected "
                    f"${brk.expected_amount:,.2f} (variance ${brk.variance:,.2f})."
                ),
                reviewer_checklist=[
                    "Verify source bank wire / custodian statement",
                    "Confirm classification and aging SLA",
                    "Approve or escalate in Maker-Checker queue",
                ],
            )
        )
    return analyses


def _build_deterministic_commentary(pkg: ClosePackage) -> str:
    """Render CFO summary strictly from verified ClosePackage fields."""
    return (
        f"Quarter-End Tie-Out Summary ({pkg.fund_name}, {pkg.quarter_label}):\n"
        f"Total Commitments: ${pkg.total_commitments:,.2f} | "
        f"Fund NAV: ${pkg.fund_nav:,.2f} | Ending Cash: ${pkg.ending_cash:,.2f} | "
        f"Portfolio Fair Value: ${pkg.total_portfolio_fv:,.2f}.\n"
        f"Net Management Fees: ${pkg.total_mgmt_fees_net:,.2f} after "
        f"${pkg.total_monitoring_offset:,.2f} fee offsets.\n"
        f"Performance: DPI {pkg.fund_dpi:.4f}x | RVPI {pkg.fund_rvpi:.4f}x | "
        f"TVPI {pkg.fund_tvpi:.4f}x.\n"
        f"Status: {pkg.close_status} (Non-Reliance Oversight Evidence)."
    )


def _verify_commentary_grounding(text: str, pkg: ClosePackage) -> NumberGroundingResult:
    """Verify every numeric token in commentary against deterministic ClosePackage values."""
    allowed = {
        f"{pkg.total_commitments:,.2f}",
        f"{pkg.fund_nav:,.2f}",
        f"{pkg.ending_cash:,.2f}",
        f"{pkg.total_portfolio_fv:,.2f}",
        f"{pkg.total_mgmt_fees_net:,.2f}",
        f"{pkg.total_monitoring_offset:,.2f}",
        f"{pkg.fund_dpi:.4f}",
        f"{pkg.fund_rvpi:.4f}",
        f"{pkg.fund_tvpi:.4f}",
        "2026",
    }
    claims = re.findall(r"\$?[0-9,]+\.[0-9]+[%x]?", text)
    verified: list[str] = []
    ungrounded: list[str] = []
    for c in claims:
        norm = c.lstrip("$").rstrip("x%")
        if norm in allowed:
            verified.append(c)
        else:
            ungrounded.append(c)
    return NumberGroundingResult(
        passed=len(ungrounded) == 0,
        total_claims_checked=len(claims),
        verified_claims=verified,
        ungrounded_claims=ungrounded,
    )


def verify_text_grounding(text: str, pkg: ClosePackage) -> NumberGroundingResult:
    """Public alias for deterministic anti-hallucination number grounding check."""
    return _verify_commentary_grounding(text, pkg)


def run_quarter_end_close(settings: Settings | None = None) -> ClosePackage:
    """Execute the complete Q3 2026 close pipeline with zero plugs and zero float."""
    cfg = settings or get_settings()
    cfg.ensure_dirs()
    run_id = f"RUN-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6]}"

    snapshot, events = build_synthetic_fund_snapshot()
    artifact_paths = generate_synthetic_artifacts(cfg.data_dir, snapshot, events)
    gl_rows, cust_rows, bank_rows = _load_feeds(artifact_paths)

    # 1. Deterministic PDF Notice Extraction & Cross-Foot Gate
    extracted_notices = [
        extract_notice_from_pdf(artifact_paths["call_pdf"]),
        extract_notice_from_pdf(artifact_paths["dist_pdf"]),
        extract_notice_from_pdf(artifact_paths["side_letter_pdf"]),
        extract_notice_from_pdf(artifact_paths["trap_pdf"]),
    ]

    # 2. Deterministic Capital Allocations & Subsequent-Close Equalization
    call_event, dist_event = events[0], events[1]
    call_allocs = allocate_capital_event(snapshot, call_event)
    dist_allocs = allocate_capital_event(snapshot, dist_event)
    late_lp = next(p for p in snapshot.partners if p.close_round == 2)
    equalization = compute_subsequent_close_equalization(snapshot, late_lp)

    # 3. Deterministic Management Fees & 100% Monitoring Fee Offsets
    fee_lines = compute_quarterly_management_fees(snapshot)
    total_net_fees = q_cents(sum((f.net_fee_charged for f in fee_lines), ZERO))
    total_offset = q_cents(sum((f.monitoring_fee_offset for f in fee_lines), ZERO))

    # 4. Schedule of Investments, Cash Roll-Forward (Zero Plug), & Fund NAV
    soi_rows = build_schedule_of_investments(snapshot)
    total_portfolio_fv = q_cents(sum((r.usd_fair_value for r in soi_rows), ZERO))

    total_cost_delta = sum(
        (inv.usd_cost_basis - inv.prior_usd_cost_basis for inv in snapshot.investments), ZERO
    )
    total_realized_gain = sum((inv.realized_gain_qtd for inv in snapshot.investments), ZERO)
    total_unrealized_chg = sum(
        (
            (inv.usd_fair_value - inv.usd_cost_basis)
            - (inv.prior_usd_fair_value - inv.prior_usd_cost_basis)
            for inv in snapshot.investments
        ),
        ZERO,
    )
    # Cash Roll-Forward: Beginning Cash + Call - Dist - NetFees - FundExp + InterestIncome + RealizedGain - CostDelta
    ending_cash = q_cents(
        snapshot.beginning_cash
        + call_event.total_amount
        - dist_event.total_amount
        - total_net_fees
        - snapshot.fund_expenses_qtd
        + snapshot.interest_income_qtd
        + total_realized_gain
        - total_cost_delta
    )
    snapshot.ending_cash_gl = ending_cash
    fund_nav = q_cents(ending_cash + total_portfolio_fv - snapshot.liabilities_gl)

    # 5. 4-Tier European Waterfall & HLBV Accrued Carry
    itd_lp_contrib = q_cents(
        sum((p.prior_contributions for p in snapshot.partners if p.partner_type == "LP"), ZERO)
        + sum((a.allocated_amount for a in call_allocs if a.partner_id != "GP-01"), ZERO)
    )
    itd_gp_contrib = q_cents(
        sum((p.prior_contributions for p in snapshot.partners if p.partner_type == "GP"), ZERO)
        + sum((a.allocated_amount for a in call_allocs if a.partner_id == "GP-01"), ZERO)
    )
    itd_lp_dist = q_cents(
        sum((p.prior_distributions for p in snapshot.partners if p.partner_type == "LP"), ZERO)
        + sum((a.allocated_amount for a in dist_allocs if a.partner_id != "GP-01"), ZERO)
    )
    itd_gp_dist = q_cents(
        sum((p.prior_distributions for p in snapshot.partners if p.partner_type == "GP"), ZERO)
        + sum((a.allocated_amount for a in dist_allocs if a.partner_id == "GP-01"), ZERO)
    )

    waterfall = compute_waterfall_and_hlbv(
        snapshot=snapshot,
        itd_lp_contributions=itd_lp_contrib,
        itd_gp_contributions=itd_gp_contrib,
        itd_lp_distributions=itd_lp_dist,
        itd_gp_distributions=itd_gp_dist,
        current_nav=fund_nav,
    )

    # 6. ASC 946 Partner Capital Roll-Forward
    recallable_qtd = sum((inv.recallable_distribution_qtd for inv in snapshot.investments), ZERO)
    partner_accounts = build_partner_capital_accounts(
        snapshot=snapshot,
        call_allocs=call_allocs,
        dist_allocs=dist_allocs,
        fee_lines=fee_lines,
        waterfall=waterfall,
        recallable_total_qtd=recallable_qtd,
    )

    total_commitments = q_cents(sum((a.commitment for a in partner_accounts), ZERO))
    total_unfunded = q_cents(sum((a.unfunded_commitment for a in partner_accounts), ZERO))
    total_itd_contrib = q_cents(sum((a.itd_contributions for a in partner_accounts), ZERO))
    total_itd_dist = q_cents(sum((a.itd_distributions for a in partner_accounts), ZERO))
    fund_dpi = q_rate(total_itd_dist / total_itd_contrib) if total_itd_contrib > ZERO else ZERO
    fund_rvpi = q_rate(fund_nav / total_itd_contrib) if total_itd_contrib > ZERO else ZERO
    fund_tvpi = q_rate(fund_dpi + fund_rvpi)
    fund_net_xirr = partner_accounts[1].net_xirr

    # 7. 3-Way Reconciliation & Deterministic Break Dossiers
    recon_breaks = run_three_way_reconciliation(
        snapshot=snapshot,
        ledger_rows=gl_rows,
        custodian_rows=cust_rows,
        bank_rows=bank_rows,
        materiality_threshold=cfg.materiality_threshold,
        sla_breach_days=cfg.sla_breach_days,
    )
    break_analyses = _build_deterministic_break_analyses(recon_breaks)

    # 8. Build ClosePackage -> Deterministic Summary -> Controls
    dummy_grounding = NumberGroundingResult(passed=True, total_claims_checked=0)
    pkg = ClosePackage(
        run_id=run_id,
        fund_name=snapshot.lpa.fund_name,
        as_of_date=snapshot.as_of_date,
        quarter_label=snapshot.quarter_label,
        close_status="PENDING_REVIEW",
        llm_provider_used="deterministic",
        total_commitments=total_commitments,
        total_unfunded=total_unfunded,
        fund_nav=fund_nav,
        ending_cash=ending_cash,
        total_portfolio_fv=total_portfolio_fv,
        total_mgmt_fees_net=total_net_fees,
        total_monitoring_offset=total_offset,
        fund_dpi=fund_dpi,
        fund_rvpi=fund_rvpi,
        fund_tvpi=fund_tvpi,
        fund_net_xirr=fund_net_xirr,
        extracted_notices=extracted_notices,
        call_allocations=call_allocs,
        distribution_allocations=dist_allocs,
        equalization=equalization,
        fee_schedule=fee_lines,
        waterfall=waterfall,
        soi_rows=soi_rows,
        partner_capital_accounts=partner_accounts,
        recon_breaks=recon_breaks,
        break_analyses=break_analyses,
        controls=[],
        cfo_commentary="",
        grounding_report=dummy_grounding,
    )

    commentary = _build_deterministic_commentary(pkg)
    grounding_report = _verify_commentary_grounding(commentary, pkg)
    pkg.cfo_commentary = commentary
    pkg.grounding_report = grounding_report

    controls, close_status = run_control_assertions(
        call_total_expected=call_event.total_amount,
        call_allocs=call_allocs,
        dist_total_expected=dist_event.total_amount,
        dist_allocs=dist_allocs,
        fund_nav=fund_nav,
        partner_accounts=partner_accounts,
        waterfall=waterfall,
        fee_lines=fee_lines,
        extracted_notices=extracted_notices,
        recon_breaks=recon_breaks,
        grounding_report=grounding_report,
    )
    pkg.controls = controls
    pkg.close_status = close_status  # type: ignore[assignment]

    # 9. Generate Formula-Live Excel Workpaper & ILPA PDFs
    wp_path = cfg.artifacts_dir / "Meridian_Fund_IV_Q3_2026_Close_Workpaper.xlsx"
    build_excel_workpaper(pkg, wp_path)
    pkg.workpaper_path = str(wp_path)

    ilpa_paths: dict[str, str] = {}
    for acc in pkg.partner_capital_accounts:
        pdf_p = cfg.artifacts_dir / "ilpa_statements" / f"ILPA_PCAP_{acc.partner_id}_Q3_2026.pdf"
        generate_ilpa_pdf(pkg, acc, pdf_p)
        ilpa_paths[acc.partner_id] = str(pdf_p)
    pkg.ilpa_pdf_paths = ilpa_paths

    # 10. Persist close_state.json and append SHA-256 audit log
    state_path = cfg.artifacts_dir / "close_state.json"
    state_path.write_text(pkg.model_dump_json(indent=2), encoding="utf-8")

    append_audit_log(
        log_path=cfg.artifacts_dir / "audit_log.jsonl",
        run_id=run_id,
        event_type="QUARTER_END_CLOSE_RUN",
        actor="pe-control-tower-pipeline",
        details=f"Executed {snapshot.quarter_label} close; status={pkg.close_status}; NAV=${pkg.fund_nav:,.2f}",
        artifact_paths={
            "admin_gl": artifact_paths["admin_gl"],
            "custodian_positions": artifact_paths["custodian_positions"],
            "bank_wires": artifact_paths["bank_wires"],
            "workpaper_xlsx": wp_path,
        },
    )
    return pkg


def load_close_state(settings: Settings | None = None) -> ClosePackage:
    cfg = settings or get_settings()
    state_path = cfg.artifacts_dir / "close_state.json"
    if not state_path.exists():
        return run_quarter_end_close(cfg)
    return ClosePackage.model_validate_json(state_path.read_text(encoding="utf-8"))


def apply_break_signoff(
    break_id: str,
    signoff: SignOffAction,
    settings: Settings | None = None,
    *,
    persist: bool = True,
) -> ClosePackage:
    """Apply or preview Maker-Checker sign-off to a recon break and re-evaluate close gate."""
    cfg = settings or get_settings()
    pkg = load_close_state(cfg)
    target = next((b for b in pkg.recon_breaks if b.break_id == break_id), None)
    if target is None:
        raise KeyError(f"Break {break_id} not found")

    # Four-Eyes Segregation (Maker != Checker) on material break approvals
    if (
        signoff.action == "APPROVE_AJE"
        and target.classification == "MATERIAL_BREAK"
        and signoff.reviewer.strip().lower() == signoff.preparer.strip().lower()
    ):
        raise ValueError(
            f"Four-eyes segregation violation: reviewer ({signoff.reviewer}) cannot equal preparer ({signoff.preparer})."
        )

    status_map = {
        "APPROVE_AJE": "AJE_APPROVED",
        "MARK_TIMING_CLEARED": "TIMING_CLEARED",
        "ESCALATE": "ESCALATED",
        "RESET": "OPEN",
    }
    target.signoff_status = status_map[signoff.action]  # type: ignore[assignment]
    target.reviewer = signoff.reviewer if signoff.action != "RESET" else None
    target.reviewer_note = signoff.note if signoff.action != "RESET" else None
    target.reviewed_at = datetime.now(timezone.utc).isoformat() if signoff.action != "RESET" else None

    open_material = [
        b for b in pkg.recon_breaks
        if b.classification == "MATERIAL_BREAK" and b.signoff_status in ("OPEN", "ESCALATED")
    ]
    open_timing = [
        b for b in pkg.recon_breaks
        if b.classification == "TIMING" and b.signoff_status in ("OPEN", "ESCALATED")
    ]
    gate_ok = len(open_material) == 0 and len(open_timing) == 0

    for c in pkg.controls:
        if c.control_id == "CTRL-09":
            c.passed = gate_ok
            c.actual = f"{len(open_material)} material, {len(open_timing)} timing unresolved"
            c.variance = str(len(open_material) + len(open_timing))

    hard_fail = any(c.category != "RECON_GATE" and not c.passed for c in pkg.controls)
    if hard_fail:
        pkg.close_status = "BLOCKED_HARD_FAILURE"
    elif gate_ok:
        pkg.close_status = "VERIFIED_TIE_OUT"
    else:
        pkg.close_status = "PENDING_REVIEW"

    if persist:
        state_path = cfg.artifacts_dir / "close_state.json"
        state_path.write_text(pkg.model_dump_json(indent=2), encoding="utf-8")

        append_audit_log(
            log_path=cfg.artifacts_dir / "audit_log.jsonl",
            run_id=pkg.run_id,
            event_type=f"SIGNOFF_{signoff.action}",
            actor=signoff.reviewer,
            details=f"{break_id} -> {target.signoff_status} (close_status={pkg.close_status}). Note: {signoff.note}",
            artifact_paths={"close_state": state_path},
        )
    return pkg


def load_audit_log(settings: Settings | None = None) -> list[AuditLogEntry]:
    cfg = settings or get_settings()
    log_path = cfg.artifacts_dir / "audit_log.jsonl"
    if not log_path.exists():
        return []
    entries = []
    for line in log_path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            entries.append(AuditLogEntry.model_validate_json(line))
    return list(reversed(entries))
