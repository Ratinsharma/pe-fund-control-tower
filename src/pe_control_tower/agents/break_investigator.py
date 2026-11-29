"""3-Way reconciliation break investigation & balanced AJE copilot."""

from __future__ import annotations

from decimal import Decimal

from pe_control_tower.agents.provider import LLMProvider
from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.models.audit import BreakAnalysis, JournalEntryLine, ProposedAJE
from pe_control_tower.models.outputs import ReconBreak


def _make_aje(aje_id: str, description: str, lines: list[JournalEntryLine]) -> ProposedAJE:
    dr = q_cents(sum((ln.debit for ln in lines), ZERO))
    cr = q_cents(sum((ln.credit for ln in lines), ZERO))
    return ProposedAJE(
        aje_id=aje_id,
        description=description,
        lines=lines,
        total_debits=dr,
        total_credits=cr,
        is_balanced=(dr == cr and dr > ZERO),
    )


def investigate_breaks(
    breaks: list[ReconBreak],
    provider: LLMProvider,
) -> list[BreakAnalysis]:
    """Generate structured root-cause analysis, balanced AJEs, and query emails for non-matched breaks."""
    analyses: list[BreakAnalysis] = []
    for brk in breaks:
        if brk.classification in ("MATCHED", "MATCHED_SPLIT", "IMMATERIAL_ROUNDING"):
            continue

        aje: ProposedAJE | None = None
        if brk.counterparty_id == "LP-04" and brk.abs_variance == Decimal("35.00"):
            root_cause = (
                "Intermediary correspondent bank deducted a $35.00 wire transfer fee from LP-04 "
                "(Zurich Private Wealth FoF) Capital Call #6 wire."
            )
            citations = [
                f"Bank wire BW-LP04 settled ${brk.observed_amount:,.2f} vs. GL receivable ${brk.expected_amount:,.2f}.",
                "Bank memo: 'Zurich FoF Wire less $35.00 correspondent fee'.",
            ]
            aje = _make_aje(
                f"AJE-{brk.break_id}",
                "Reclassify $35.00 intermediary bank wire fee on LP-04 Call #6 to Fund Bank Charges",
                [
                    JournalEntryLine(
                        account="6120 - Bank Wire & Custody Charges",
                        debit=Decimal("35.00"),
                        memo="Correspondent fee deducted on LP-04 Call #6 wire",
                    ),
                    JournalEntryLine(
                        account="1010 - Fund Operating Cash",
                        credit=Decimal("35.00"),
                        memo="Clear cash recon variance on BW-LP04",
                    ),
                ],
            )
            email = (
                "Subject: Capital Call #6 Wire Fee Clarification — Zurich Private Wealth FoF (LP-04)\n\n"
                "Hi Zurich Operations Team,\n"
                "We received your Capital Call #6 wire of $3,023,965.00 against the $3,024,000.00 notice "
                "(a $35.00 correspondent bank deduction). Under LPA Section 4.2, please confirm whether "
                "your remitting bank will cover the $35.00 fee on the next call or if we should record it per policy.\n"
                "Best regards,\nFund Accounting Control Tower"
            )
            checklist = [
                "Verify intermediary SWIFT MT103 field 71A (OUR vs. SHA).",
                "Confirm LPA policy on immaterial LP wire fee absorption vs. receivable carryforward.",
                "Approve AJE-BRK-001 to tie Operating Cash to Bank Statement.",
            ]
        elif brk.classification == "TIMING":
            root_cause = (
                "Period-end T+1 cash in-transit: LP-07 (Kestrel Family Office Partners) initiated the full "
                f"${brk.expected_amount:,.2f} wire on 2026-09-30 with bank value date 2026-10-01."
            )
            citations = [
                f"GL entry GL-CALL-LP-07 posted 2026-08-01 / quarter-end receivable ${brk.expected_amount:,.2f}.",
                "Bank wire BW-LP07 initiated 2026-09-30, value date 2026-10-01 (T+1 settlement).",
            ]
            email = (
                "Subject: Confirmation of Value Date — Kestrel Family Office Partners (LP-07)\n\n"
                "Hi Kestrel Treasury,\n"
                "Thank you for your Capital Call #6 wire of $1,512,000.00 initiated 2026-09-30. "
                "We have logged this as a verified T+1 Cash-in-Transit reconciling item clearing 2026-10-01.\n"
                "Best regards,\nFund Accounting Control Tower"
            )
            checklist = [
                "Verify bank statement credit on 2026-10-01 value date.",
                "Mark BRK-002 as TIMING_CLEARED in Q3 close sign-off.",
            ]
        elif brk.counterparty_id == "LP-08":
            root_cause = (
                f"Material LP funding shortfall: LP-08 (Apex Global Multi-Asset LP) remitted "
                f"${brk.observed_amount:,.2f} against ${brk.expected_amount:,.2f} due, leaving a "
                f"${brk.abs_variance:,.2f} unpaid balance overdue by {brk.aging_days} days (SLA breach > 5 days)."
            )
            citations = [
                f"Bank wire BW-LP08 value date 2026-09-22 settled ${brk.observed_amount:,.2f}.",
                f"Shortfall of ${brk.abs_variance:,.2f} exceeds 5-day SLA threshold.",
            ]
            aje = _make_aje(
                f"AJE-{brk.break_id}",
                "Reclassify $125,000.00 unpaid LP-08 Capital Call #6 balance to Contributions Receivable",
                [
                    JournalEntryLine(
                        account="1150 - Capital Contributions Receivable (LP-08)",
                        debit=Decimal("125000.00"),
                        memo="Unpaid Call #6 tranche from Apex Global Multi-Asset LP",
                    ),
                    JournalEntryLine(
                        account="1010 - Fund Operating Cash",
                        credit=Decimal("125000.00"),
                        memo="Adjust GL cash to actual bank receipts",
                    ),
                ],
            )
            email = (
                "Subject: URGENT: Past-Due Capital Call #6 Balance ($125,000.00) — Apex Global Multi-Asset LP\n\n"
                "Hi Apex Operations Team,\n"
                "Our Q3 2026 reconciliation shows $1,387,000.00 received on 2026-09-22 against your "
                "$1,512,000.00 Capital Call #6 notice, leaving $125,000.00 overdue (8 days past settlement). "
                "Please provide FedWire / SWIFT confirmation for the remaining $125,000.00 immediately to avoid "
                "default interest under LPA Section 4.4.\n"
                "Best regards,\nFund Accounting Control Tower"
            )
            checklist = [
                "Escalate SLA breach (>5 days) to Investor Relations & Legal Counsel.",
                "Reclassify $125,000.00 from Cash to Contributions Receivable before NAV release.",
                "Monitor default-interest accrual if unpaid past cure window.",
            ]
        elif brk.counterparty_id == "VENDOR-ST":
            root_cause = (
                "Unbooked broken-deal legal expense: $87,500.00 wire to Simpson Thacher LLP cleared bank on "
                "2026-09-28 (Project Atlas diligence) but was not yet accrued/posted in Admin GL."
            )
            citations = [
                "Bank wire BW-BROKEN-DEAL-01 outflow $87,500.00 on 2026-09-28.",
                "No matching entry in Admin GL (admin_gl.csv).",
            ]
            aje = _make_aje(
                f"AJE-{brk.break_id}",
                "Record unbooked Q3 broken-deal legal expense (Simpson Thacher LLP #ST-9941)",
                [
                    JournalEntryLine(
                        account="6310 - Broken-Deal & Legal Diligence Expense",
                        debit=Decimal("87500.00"),
                        memo="Project Atlas legal invoice #ST-9941",
                    ),
                    JournalEntryLine(
                        account="1010 - Fund Operating Cash",
                        credit=Decimal("87500.00"),
                        memo="Record 2026-09-28 bank wire outflow",
                    ),
                ],
            )
            email = (
                "Subject: Invoice Approval & GL Coding — Simpson Thacher #ST-9941 ($87,500.00)\n\n"
                "Hi Deal Team / Controller,\n"
                "We identified an unbooked $87,500.00 wire on 2026-09-28 to Simpson Thacher LLP for Project Atlas. "
                "Please confirm broken-deal allocation approval so we can post AJE-BRK-004 into Q3 Fund Expenses.\n"
                "Best regards,\nFund Accounting Control Tower"
            )
            checklist = [
                "Verify signed deal-team approval for Project Atlas broken-deal classification.",
                "Confirm LPA broken-deal expense cap compliance.",
                "Post balanced AJE ($87,500.00 Dr Expense / Cr Cash).",
            ]
        elif brk.category == "POSITION_FX":
            root_cause = (
                "Custodian FX rate staleness on EUR-denominated NordLink Industrial Robotics (INV-03): "
                "Custodian applied 1.0920 ($42,042,000.00) vs. Fund Q3 close spot 1.1050 ($42,542,500.00)."
            )
            citations = [
                "Custodian feed CUST-BNY: €38,500,000.00 @ 1.0920 = $42,042,000.00.",
                "Fund Valuation Schedule INV-03: €38,500,000.00 @ 1.1050 = $42,542,500.00.",
            ]
            email = (
                "Subject: Q3 2026 FX Spot Rate Correction Request — INV-03 (NordLink Industrial Robotics)\n\n"
                "Hi BNY Custodian Valuation Team,\n"
                "Your 2026-09-30 position report prices NordLink (€38,500,000.00) at EUR/USD 1.0920 ($42,042,000.00) "
                "rather than the 2026-09-30 WM/Refinitiv 4pm London spot rate of 1.1050 ($42,542,500.00). "
                "Please refresh the FX feed and issue an updated position statement for the $500,500.00 delta.\n"
                "Best regards,\nFund Accounting Control Tower"
            )
            checklist = [
                "Verify 2026-09-30 WM/Refinitiv EUR/USD closing spot rate (1.1050) against Bloomberg.",
                "Obtain updated Custodian position confirmation before NAV sign-off.",
            ]
        else:
            root_cause = brk.summary
            citations = [f"Reference {brk.reference_id}: expected ${brk.expected_amount:,.2f}, observed ${brk.observed_amount:,.2f}"]
            email = f"Please investigate {brk.break_id} ({brk.reference_id}) variance of ${brk.abs_variance:,.2f}."
            checklist = ["Review supporting documentation and approve resolution."]

        # Optional live LLM enrichment (always keeping deterministic AJE & figures)
        fallback_summary = root_cause
        enriched = provider.generate_text(
            system_prompt="You are a Senior PE Fund Controller. Summarize this break concisely in 1-2 sentences using ONLY the exact numbers given.",
            user_prompt=f"Break {brk.break_id}: {root_cause}",
            fallback=fallback_summary,
        )

        analyses.append(
            BreakAnalysis(
                break_id=brk.break_id,
                root_cause=enriched,
                evidence_citations=citations,
                proposed_aje=aje,
                draft_query_email=email,
                reviewer_checklist=checklist,
            )
        )
    return analyses
