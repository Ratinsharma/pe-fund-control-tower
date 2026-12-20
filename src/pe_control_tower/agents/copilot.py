"""Job 3 (Explain): Zero-Digit Template & Fact-ID Copilot (LLM never writes a digit)."""

from __future__ import annotations

import re
from dataclasses import dataclass

from pe_control_tower.agents.break_detective import CounterfactualHypothesis
from pe_control_tower.core.fee_verifier import currency_symbol
from pe_control_tower.schemas.verification import FeeVerificationReport, VarianceBucket

_TEMPLATES: dict[str, str] = {
    "TPL_VARIANCE_SUMMARY": (
        "Run {{FACT:RUN_ID}} for {{FACT:FUND_NAME}} ({{FACT:PERIOD}}): "
        "checked {{FACT:ITEMS_CHECKED}} item(s) — {{FACT:VERIFIED_COUNT}} verified, "
        "{{FACT:DISAGREEMENT_COUNT}} disagreement(s) totaling {{FACT:TOTAL_VARIANCE}}, "
        "{{FACT:NOT_EVAL_COUNT}} not evaluated. {{FACT:LINE_DETAILS}}"
    ),
    "TPL_SHAPLEY_BREAKDOWN": (
        "Root-cause attribution for {{FACT:FUND_NAME}} ({{FACT:PERIOD}}): "
        "{{FACT:HYPOTHESIS_SUMMARY}} Total material variance: {{FACT:TOTAL_VARIANCE}}."
    ),
    "TPL_MANIFEST_AUDIT": (
        "Run {{FACT:RUN_ID}} | Manifest SHA-256: {{FACT:MANIFEST_SHA}} | "
        "Amendment Status: {{FACT:AMENDMENT_STATUS}}. {{FACT:NON_RELIANCE}}"
    ),
    "TPL_GP_QUERY_DRAFT": "{{FACT:GP_LETTERS}}",
}


@dataclass(frozen=True)
class CopilotTemplateResult:
    template_id: str
    selected_fact_ids: list[str]
    rendered_answer: str
    zero_digit_template_verified: bool


def select_template_and_facts(
    report: FeeVerificationReport,
    question: str,
    hypotheses: list[CounterfactualHypothesis] | None = None,
) -> CopilotTemplateResult:
    """Select an explanation template + FactIDs; deterministic Python writes every number."""
    q = question.strip().lower()
    csym = currency_symbol(report.currency)
    disagreements = [
        i for i in report.items if i.variance_bucket == VarianceBucket.MATERIAL_DISAGREEMENT
    ]

    if "manifest" in q or "hash" in q or "audit" in q:
        tpl_id = "TPL_MANIFEST_AUDIT"
    elif "letter" in q or "inquiry" in q or "email" in q or "draft" in q:
        tpl_id = "TPL_GP_QUERY_DRAFT"
    elif ("shapley" in q or "cause" in q or "why" in q or "driver" in q) and hypotheses:
        tpl_id = "TPL_SHAPLEY_BREAKDOWN"
    else:
        tpl_id = "TPL_VARIANCE_SUMMARY"

    line_details = (
        "; ".join(
            f"{d.item_id} ({d.partner_id}): reported {csym}{d.reported_amount:,.2f} vs "
            f"expected {csym}{d.expected_amount:,.2f} (variance {csym}{d.variance:,.2f}, clause {d.lpa_clause_ref})"
            for d in disagreements
        )
        if disagreements
        else f"Zero material disagreements (rounding delta {csym}{report.total_rounding_delta:,.2f})."
    )

    hyp_summary = (
        "UNCLASSIFIED — None of the 175 standard LPA error combinations reproduced this variance "
        "to 0.00. Manual schedule inspection required."
    )
    if hypotheses:
        exact = [h for h in hypotheses if h.exact_match]
        if exact:
            top = exact[0]
            tie_note = " [AMBIGUOUS_MATCH: multiple counterfactuals tie]" if top.ambiguous_tie else ""
            if top.shapley and len(top.shapley.factors) > 1:
                shares = ", ".join(
                    f"{fid}={csym}{top.shapley.shapley_shares[fid]:,.2f}"
                    for fid in top.shapley.factors
                )
                hyp_summary = (
                    f"{top.title}{tie_note} | Shapley split: {shares} | "
                    f"Cross-factor interaction: {csym}{top.shapley.interaction_effect:,.2f}."
                )
            else:
                hyp_summary = f"{top.title}{tie_note} ({top.evidence})"

    gp_letters = (
        "\n\n---\n\n".join(l.body_markdown for l in report.audit_inquiry_letters)
        if report.audit_inquiry_letters
        else "Zero material disagreements; no GP inquiry letters generated."
    )

    fact_registry: dict[str, str] = {
        "RUN_ID": report.run_id,
        "FUND_NAME": report.fund_name,
        "PERIOD": report.period_label,
        "ITEMS_CHECKED": str(report.items_checked),
        "VERIFIED_COUNT": str(report.verified_full_count),
        "DISAGREEMENT_COUNT": str(report.disagreement_count),
        "NOT_EVAL_COUNT": str(report.not_evaluated_count),
        "TOTAL_VARIANCE": f"{csym}{report.total_material_variance:,.2f}",
        "LINE_DETAILS": line_details,
        "HYPOTHESIS_SUMMARY": hyp_summary,
        "MANIFEST_SHA": report.manifest_sha256,
        "AMENDMENT_STATUS": report.amendment_status.value,
        "NON_RELIANCE": report.non_reliance_notice,
        "GP_LETTERS": gp_letters,
    }

    template_body = _TEMPLATES[tpl_id]
    # Verify template body itself contains zero literal digits
    tpl_digits_free = not bool(re.search(r"\d", re.sub(r"\{\{FACT:[A-Z0-9_]+\}\}", "", template_body)))
    fact_ids = re.findall(r"\{\{FACT:([A-Z0-9_]+)\}\}", template_body)

    rendered = template_body
    for fid in fact_ids:
        rendered = rendered.replace(f"{{{{FACT:{fid}}}}}", fact_registry.get(fid, ""))

    return CopilotTemplateResult(
        template_id=tpl_id,
        selected_fact_ids=fact_ids,
        rendered_answer=rendered,
        zero_digit_template_verified=tpl_digits_free,
    )


def answer_verification_question(
    report: FeeVerificationReport,
    question: str,
    hypotheses: list[CounterfactualHypothesis] | None = None,
) -> str:
    """Backward-compatible wrapper returning the software-rendered Fact-ID answer."""
    return select_template_and_facts(report, question, hypotheses=hypotheses).rendered_answer
