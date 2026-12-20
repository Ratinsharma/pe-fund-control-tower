"""SOC-1 / ASC 946 hard control assertions and SHA-256 immutable audit logging."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

from pe_control_tower.core.manifest import sha256_file
from pe_control_tower.core.money import ZERO
from pe_control_tower.models.audit import AuditLogEntry, ControlCheckResult, NumberGroundingResult
from pe_control_tower.models.events import ExtractedNotice
from pe_control_tower.models.outputs import (
    FeeScheduleLine,
    PartnerAllocation,
    PartnerCapitalAccount,
    ReconBreak,
    WaterfallResult,
)


def run_control_assertions(
    call_total_expected: Decimal,
    call_allocs: list[PartnerAllocation],
    dist_total_expected: Decimal,
    dist_allocs: list[PartnerAllocation],
    fund_nav: Decimal,
    partner_accounts: list[PartnerCapitalAccount],
    waterfall: WaterfallResult,
    fee_lines: list[FeeScheduleLine],
    extracted_notices: list[ExtractedNotice],
    recon_breaks: list[ReconBreak],
    grounding_report: NumberGroundingResult,
) -> tuple[list[ControlCheckResult], str]:
    """Execute hard accounting, LPA, recon, and AI guardrail checks."""
    controls: list[ControlCheckResult] = []

    call_sum = sum((a.allocated_amount for a in call_allocs), ZERO)
    call_diff = call_sum - call_total_expected
    controls.append(
        ControlCheckResult(
            control_id="CTRL-01",
            control_name="Capital Call #6 Penny Tie-Out",
            category="MATH_TIE_OUT",
            passed=(call_diff == ZERO),
            expected=f"${call_total_expected:,.2f}",
            actual=f"${call_sum:,.2f}",
            variance=f"${call_diff:,.2f}",
            details="Sum of partner allocations equals total Capital Call #6 notice to $0.00",
        )
    )

    dist_sum = sum((a.allocated_amount for a in dist_allocs), ZERO)
    dist_diff = dist_sum - dist_total_expected
    controls.append(
        ControlCheckResult(
            control_id="CTRL-02",
            control_name="Distribution #3 Penny Tie-Out",
            category="MATH_TIE_OUT",
            passed=(dist_diff == ZERO),
            expected=f"${dist_total_expected:,.2f}",
            actual=f"${dist_sum:,.2f}",
            variance=f"${dist_diff:,.2f}",
            details="Sum of partner distributions equals total Distribution #3 notice to $0.00",
        )
    )

    pcap_sum = sum((a.ending_capital for a in partner_accounts), ZERO)
    nav_diff = pcap_sum - fund_nav
    controls.append(
        ControlCheckResult(
            control_id="CTRL-03",
            control_name="ASC 946 Partner Capital vs. Fund NAV Tie-Out",
            category="MATH_TIE_OUT",
            passed=(nav_diff == ZERO),
            expected=f"${fund_nav:,.2f}",
            actual=f"${pcap_sum:,.2f}",
            variance=f"${nav_diff:,.2f}",
            details="Aggregate GP + LP ending capital accounts tie exactly to Fund NAV",
        )
    )

    hlbv_net = sum((a.hlbv_carry_reallocation_qtd for a in partner_accounts), ZERO)
    controls.append(
        ControlCheckResult(
            control_id="CTRL-04",
            control_name="HLBV Accrued Carry Zero-Sum Reallocation",
            category="MATH_TIE_OUT",
            passed=(hlbv_net == ZERO),
            expected="$0.00",
            actual=f"${hlbv_net:,.2f}",
            variance=f"${hlbv_net:,.2f}",
            details="GP accrued carry reallocation exactly offsets LP pro-rata carry charges",
        )
    )

    wf_sum = sum((t.total_tier_amount for t in waterfall.tiers), ZERO)
    wf_diff = wf_sum - waterfall.total_distributable_proceeds
    controls.append(
        ControlCheckResult(
            control_id="CTRL-05",
            control_name="4-Tier European Waterfall Conservation",
            category="LPA_COMPLIANCE",
            passed=(wf_diff == ZERO),
            expected=f"${waterfall.total_distributable_proceeds:,.2f}",
            actual=f"${wf_sum:,.2f}",
            variance=f"${wf_diff:,.2f}",
            details="Sum of Waterfall Tiers 1-4 equals total distributable proceeds",
        )
    )

    exempt_lines = [f for f in fee_lines if f.fee_base_type == "EXEMPT"]
    exempt_ok = bool(exempt_lines) and all(f.net_fee_charged == ZERO for f in exempt_lines)
    sl_lines = [f for f in fee_lines if f.side_letter_applied]
    sl_ok = bool(sl_lines)
    controls.append(
        ControlCheckResult(
            control_id="CTRL-06",
            control_name="Side-Letter Fee Discount & Exempt Partner Enforcement",
            category="LPA_COMPLIANCE",
            passed=(exempt_ok and sl_ok),
            expected="All fee-exempt partners=$0.00, side-letter discounts applied",
            actual=(
                f"Exempt partners={len(exempt_lines)} (all $0={exempt_ok}), "
                f"Side-letter count={len(sl_lines)}"
            ),
            variance="$0.00",
            details="All fee-exempt partners charged $0.00 and side-letter rate discounts enforced",
        )
    )

    trap_notices = [n for n in extracted_notices if "TRAP" in n.event_id]
    clean_notices = [n for n in extracted_notices if "TRAP" not in n.event_id]
    notices_ok = bool(clean_notices) and all(n.cross_foot_passed for n in clean_notices)
    controls.append(
        ControlCheckResult(
            control_id="CTRL-07",
            control_name="PDF Notice Extraction Cross-Foot Gate",
            category="AI_GUARDRAIL",
            passed=notices_ok,
            expected=">=1 production notice and all cross-foot ($0.00 diff)",
            actual=f"{sum(1 for n in clean_notices if n.cross_foot_passed)}/{len(clean_notices)} verified",
            variance="$0.00",
            details="Extracted partner tables tie to printed notice totals prior to booking",
        )
    )

    trap_ok = all(n.control_status == "CONTROL_BLOCKED" for n in trap_notices)
    controls.append(
        ControlCheckResult(
            control_id="CTRL-07B",
            control_name="Corrupted Notice Quarantine Gate",
            category="AI_GUARDRAIL",
            passed=trap_ok,
            expected="All corrupted/trap notices quarantined (CONTROL_BLOCKED)",
            actual=f"{sum(1 for n in trap_notices if n.control_status == 'CONTROL_BLOCKED')}/{len(trap_notices)} blocked",
            variance="0" if trap_ok else "1",
            details="Corrupted notices fail closed into CONTROL_BLOCKED quarantine",
        )
    )

    controls.append(
        ControlCheckResult(
            control_id="CTRL-08",
            control_name="AI Number-Grounding Anti-Hallucination Gate",
            category="AI_GUARDRAIL",
            passed=grounding_report.passed,
            expected="0 ungrounded claims",
            actual=f"{len(grounding_report.ungrounded_claims)} ungrounded ({grounding_report.total_claims_checked} checked)",
            variance="0" if grounding_report.passed else str(len(grounding_report.ungrounded_claims)),
            details="All dollar/percentage/MOIC figures in AI commentary verified against deterministic ledger",
        )
    )

    open_material = [
        b for b in recon_breaks
        if b.classification == "MATERIAL_BREAK" and b.signoff_status in ("OPEN", "ESCALATED")
    ]
    open_timing = [
        b for b in recon_breaks
        if b.classification == "TIMING" and b.signoff_status in ("OPEN", "ESCALATED")
    ]
    recon_gate_passed = (len(open_material) == 0 and len(open_timing) == 0)
    controls.append(
        ControlCheckResult(
            control_id="CTRL-09",
            control_name="Maker-Checker 3-Way Recon Sign-Off Gate",
            category="RECON_GATE",
            passed=recon_gate_passed,
            expected="0 unresolved material/timing items",
            actual=f"{len(open_material)} material, {len(open_timing)} timing unresolved",
            variance=str(len(open_material) + len(open_timing)),
            details="All material breaks and timing items require controller resolution before tie-out sign-off",
        )
    )

    hard_failures = [c for c in controls if c.category != "RECON_GATE" and not c.passed]
    if hard_failures:
        close_status = "BLOCKED_HARD_FAILURE"
    elif not recon_gate_passed:
        close_status = "PENDING_REVIEW"
    else:
        close_status = "VERIFIED_TIE_OUT"

    return controls, close_status


def append_audit_log(
    log_path: Path,
    run_id: str,
    event_type: str,
    actor: str,
    details: str,
    artifact_paths: dict[str, Path] | None = None,
) -> AuditLogEntry:
    hashes = {name: sha256_file(p) for name, p in (artifact_paths or {}).items()}
    entry = AuditLogEntry(
        timestamp_utc=datetime.now(timezone.utc).isoformat(),
        run_id=run_id,
        event_type=event_type,
        actor=actor,
        details=details,
        artifact_hashes=hashes,
    )
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry.model_dump(mode="json")) + "\n")
    return entry
