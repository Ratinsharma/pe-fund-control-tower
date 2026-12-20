"""Agent 4: Local-First Read-Only Verification Copilot (zero LLM math)."""

from __future__ import annotations

from pe_control_tower.schemas.verification import FeeVerificationReport, VarianceBucket


def answer_verification_question(report: FeeVerificationReport, question: str) -> str:
    """Answer user questions strictly from verified FeeVerificationReport fields."""
    q = question.strip().lower()
    disagreements = [
        i for i in report.items if i.variance_bucket == VarianceBucket.MATERIAL_DISAGREEMENT
    ]

    if "manifest" in q or "hash" in q or "audit" in q:
        return (
            f"Run {report.run_id} | Manifest SHA-256: {report.manifest_sha256} | "
            f"Amendment Status: {report.amendment_status.value}. {report.non_reliance_notice}"
        )

    if "letter" in q or "inquiry" in q or "email" in q:
        if not report.audit_inquiry_letters:
            return "No material disagreements found; zero LP-to-GP Audit Inquiry Letters generated."
        return "\n\n---\n\n".join(l.body_markdown for l in report.audit_inquiry_letters)

    if "break" in q or "variance" in q or "why" in q or "overcharge" in q:
        if not disagreements:
            return (
                f"Checked {report.items_checked} items in {report.fund_name} ({report.period_label}): "
                f"0 material disagreements (rounding delta total ${report.total_rounding_delta:,.2f})."
            )
        lines = [
            f"Found {len(disagreements)} material disagreement(s) totaling "
            f"${report.total_material_variance:,.2f}:"
        ]
        for d in disagreements:
            lines.append(
                f"- {d.item_id} ({d.partner_id}): reported ${d.reported_amount:,.2f} vs "
                f"expected ${d.expected_amount:,.2f} (variance ${d.variance:,.2f}) | "
                f"Clause: {d.lpa_clause_ref} | Tag: {d.sec_pattern_tag or 'LPA_MISMATCH'}"
            )
        return "\n".join(lines)

    return (
        f"Report {report.run_id} for {report.fund_name} ({report.period_label}): "
        f"{report.items_checked} items checked — {report.verified_full_count} verified full, "
        f"{report.rounding_delta_count} rounding delta, {report.disagreement_count} disagreement(s), "
        f"{report.not_evaluated_count} not evaluated. Total material variance: "
        f"${report.total_material_variance:,.2f}."
    )
