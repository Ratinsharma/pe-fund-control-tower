"""Agent 3: Counterfactual Break Detective (tests deterministic hypotheses to explain breaks)."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.money import ZERO
from pe_control_tower.schemas.fee_terms import BasisLevel, FeeBasisType, FeeTermSheet, StepDownTrigger
from pe_control_tower.schemas.verification import FeeVerificationReport, NoticeLineItem, VarianceBucket


@dataclass(frozen=True)
class CounterfactualHypothesis:
    hypothesis_id: str
    title: str
    explained_variance: Decimal
    exact_match: bool
    evidence: str


def investigate_fee_breaks(
    terms: FeeTermSheet,
    notice_items: list[NoticeLineItem],
    baseline_report: FeeVerificationReport,
) -> list[CounterfactualHypothesis]:
    """Run deterministic counterfactual simulations to pinpoint why a fee notice broke."""
    if baseline_report.disagreement_count == 0:
        return []

    target_var = baseline_report.total_material_variance
    hypotheses: list[CounterfactualHypothesis] = []

    # Hypothesis 1: Deferred transaction fee interest omitted from offset pool (TZP 2025)
    if any(i.deferred_interest_amount > ZERO for i in terms.portfolio_fee_items):
        cf_items = [i.model_copy(update={"deferred_interest_amount": ZERO}) for i in terms.portfolio_fee_items]
        cf_terms = terms.model_copy(update={"portfolio_fee_items": cf_items})
        cf_report = verify_fee_notice(cf_terms, notice_items)
        matched = cf_report.disagreement_count == 0
        hypotheses.append(
            CounterfactualHypothesis(
                hypothesis_id="CF-TZP-DEFERRED-INTEREST",
                title="Omitted Interest on Deferred Transaction Fees from Offset Pool",
                explained_variance=target_var if matched else ZERO,
                exact_match=matched,
                evidence="Zeroing deferred_interest_amount reproduces the reported notice to $0.00.",
            )
        )

    # Hypothesis 2: Write-down ignored / portfolio-company level vs security level (Insight 2023)
    if any(i.write_down_amount > ZERO for i in terms.portfolio_fee_items):
        cf_items = [i.model_copy(update={"write_down_amount": ZERO}) for i in terms.portfolio_fee_items]
        cf_terms = terms.model_copy(
            update={"portfolio_fee_items": cf_items, "basis_level": BasisLevel.PORTFOLIO_COMPANY_LEVEL}
        )
        cf_report = verify_fee_notice(cf_terms, notice_items)
        matched = cf_report.disagreement_count == 0
        hypotheses.append(
            CounterfactualHypothesis(
                hypothesis_id="CF-WRITEDOWN-IGNORED",
                title="Ignored Security-Level Write-Downs / Permanent Impairment",
                explained_variance=target_var if matched else ZERO,
                exact_match=matched,
                evidence="Zeroing write_down_amount reproduces the reported notice to $0.00.",
            )
        )

    # Hypothesis 3: Missed post-commitment step-down (EIC 2022)
    if terms.step_down_trigger != StepDownTrigger.NONE:
        cf_terms = terms.model_copy(
            update={
                "step_down_trigger": StepDownTrigger.NONE,
                "fee_basis_post_step_down": FeeBasisType.COMMITTED_CAPITAL,
            }
        )
        cf_report = verify_fee_notice(cf_terms, notice_items)
        matched = cf_report.disagreement_count == 0
        hypotheses.append(
            CounterfactualHypothesis(
                hypothesis_id="CF-MISSED-STEP-DOWN",
                title="Missed Post-Commitment Step-Down (Charged Pre-Step-Down Commitment Rate)",
                explained_variance=target_var if matched else ZERO,
                exact_match=matched,
                evidence="Disabling step-down reproduces the reported notice to $0.00.",
            )
        )

    # Hypothesis 4: GP commitment erroneously included in fee base
    if terms.traps.exclude_gp_commitment_from_fee_base and any(p.is_gp for p in terms.partners):
        cf_traps = terms.traps.model_copy(update={"exclude_gp_commitment_from_fee_base": False})
        cf_partners = [
            p.model_copy(update={"fee_exempt": False}) if p.is_gp else p for p in terms.partners
        ]
        cf_terms = terms.model_copy(update={"traps": cf_traps, "partners": cf_partners})
        cf_report = verify_fee_notice(cf_terms, notice_items)
        matched = cf_report.disagreement_count == 0
        hypotheses.append(
            CounterfactualHypothesis(
                hypothesis_id="CF-GP-IN-FEE-BASE",
                title="GP Commitment Erroneously Included in Fee-Paying Base",
                explained_variance=target_var if matched else ZERO,
                exact_match=matched,
                evidence="Including GP in fee base reproduces the reported notice.",
            )
        )

    hypotheses.sort(key=lambda h: (not h.exact_match, -abs(h.explained_variance)))
    return hypotheses
