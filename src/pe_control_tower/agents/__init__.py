"""Neuro-symbolic agentic modules (zero LLM ledger math, deterministic verification)."""

from pe_control_tower.agents.break_detective import (
    CounterfactualHypothesis,
    investigate_fee_breaks,
)
from pe_control_tower.agents.copilot import answer_verification_question
from pe_control_tower.agents.rule_synthesizer import synthesize_custom_rule
from pe_control_tower.agents.workbook_explorer import WorkbookProfile, explore_workbook

__all__ = [
    "CounterfactualHypothesis",
    "WorkbookProfile",
    "answer_verification_question",
    "explore_workbook",
    "investigate_fee_breaks",
    "synthesize_custom_rule",
]
