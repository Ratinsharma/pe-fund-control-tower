"""SOC-1 audit trail, control check, number-grounding, and maker-checker models."""

from __future__ import annotations

from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field


class JournalEntryLine(BaseModel):
    account: str
    debit: Decimal = Decimal("0.00")
    credit: Decimal = Decimal("0.00")
    memo: str = ""


class ProposedAJE(BaseModel):
    aje_id: str
    description: str
    lines: list[JournalEntryLine]
    total_debits: Decimal
    total_credits: Decimal
    is_balanced: bool


class BreakAnalysis(BaseModel):
    break_id: str
    root_cause: str
    evidence_citations: list[str] = Field(default_factory=list)
    proposed_aje: ProposedAJE | None = None
    draft_query_email: str
    reviewer_checklist: list[str] = Field(default_factory=list)


class ControlCheckResult(BaseModel):
    control_id: str
    control_name: str
    category: Literal["MATH_TIE_OUT", "LPA_COMPLIANCE", "RECON_GATE", "AI_GUARDRAIL"]
    passed: bool
    expected: str
    actual: str
    variance: str
    details: str


class NumberGroundingResult(BaseModel):
    passed: bool
    total_claims_checked: int
    verified_claims: list[str] = Field(default_factory=list)
    ungrounded_claims: list[str] = Field(default_factory=list)


class SignOffAction(BaseModel):
    action: Literal["APPROVE_AJE", "MARK_TIMING_CLEARED", "ESCALATE", "RESET"]
    reviewer: str = "Ratin Sharma (Senior Fund Controller)"
    preparer: str = "pe-control-tower-pipeline"
    note: str = ""


class AuditLogEntry(BaseModel):
    timestamp_utc: str
    run_id: str
    event_type: str
    actor: str
    details: str
    artifact_hashes: dict[str, str] = Field(default_factory=dict)
