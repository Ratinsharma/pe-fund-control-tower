"""Verification output, epistemic coverage, and audit-inquiry schemas (zero float)."""

from __future__ import annotations

from decimal import Decimal
from enum import Enum

from pydantic import BaseModel, ConfigDict, Field, model_validator


class CoverageStatus(str, Enum):
    VERIFIED_FULL = "VERIFIED_FULL"
    DISAGREEMENT = "DISAGREEMENT"
    PARTIAL = "PARTIAL"
    NOT_EVALUATED = "NOT_EVALUATED"


class BlockingFlag(str, Enum):
    POLICY_JUDGMENT_REQUIRED = "POLICY_JUDGMENT_REQUIRED"
    AMBIGUOUS_MATCH = "AMBIGUOUS_MATCH"
    MISSING_DISCLOSURE = "MISSING_DISCLOSURE"
    MISSING_PARTNER_NOTICE = "MISSING_PARTNER_NOTICE"


class VarianceBucket(str, Enum):
    EXACT_MATCH = "EXACT_MATCH"
    ROUNDING_CONVENTION_DELTA = "ROUNDING_CONVENTION_DELTA"
    MATERIAL_DISAGREEMENT = "MATERIAL_DISAGREEMENT"
    UNVERIFIED = "UNVERIFIED"


class AmendmentStatus(str, Enum):
    NOT_APPLICABLE = "NOT_APPLICABLE"
    COMPLETE_VERIFIED = "COMPLETE_VERIFIED"
    PROVISIONAL_UNCONFIRMED_AMENDMENTS = "PROVISIONAL_UNCONFIRMED_AMENDMENTS"


class VerificationStatus(str, Enum):
    VERIFIED = "VERIFIED"
    DISAGREEMENTS_FOUND = "DISAGREEMENTS_FOUND"
    INCOMPLETE_MISSING_PARTNERS = "INCOMPLETE_MISSING_PARTNERS"
    NOT_EVALUATED = "NOT_EVALUATED"


class ItemCategory(str, Enum):
    MANAGEMENT_FEE = "MANAGEMENT_FEE"
    FEE_OFFSET = "FEE_OFFSET"
    CAPITAL_CALL = "CAPITAL_CALL"
    DISTRIBUTION = "DISTRIBUTION"
    RECALLABLE_DISTRIBUTION = "RECALLABLE_DISTRIBUTION"
    EQUALIZATION_PRINCIPAL = "EQUALIZATION_PRINCIPAL"
    EQUALIZATION_INTEREST = "EQUALIZATION_INTEREST"


class SourceCellRef(BaseModel):
    """Exact origin cell/page provenance for an imported figure."""

    model_config = ConfigDict(extra="forbid")

    file_name: str
    sheet_name: str = ""
    cell_ref: str = ""
    page_number: int | None = None
    raw_value: str = ""


class NoticeLineItem(BaseModel):
    """Normalized line item extracted deterministically from Excel/CSV/ILPA notices."""

    model_config = ConfigDict(extra="forbid")

    item_id: str
    partner_id: str
    partner_name: str = ""
    category: ItemCategory
    reported_amount: Decimal
    deal_id: str = ""
    description: str = ""
    source_ref: SourceCellRef | None = None


class CalculationProof(BaseModel):
    """Step-by-step deterministic Decimal math lineage for Click-to-Prove drawers."""

    model_config = ConfigDict(extra="forbid")

    fee_basis_type: str
    fee_base_amount: Decimal
    annual_rate: Decimal
    day_count_convention: str
    day_fraction: Decimal
    gross_fee: Decimal
    prior_carryforward_in: Decimal = Decimal("0.00")
    current_offset_share: Decimal = Decimal("0.00")
    applied_offset: Decimal = Decimal("0.00")
    carryforward_out: Decimal = Decimal("0.00")
    true_up_adjustment: Decimal = Decimal("0.00")
    fee_waiver_applied: Decimal = Decimal("0.00")
    formula_steps: list[str] = Field(default_factory=list)


class DisclosureRequestItem(BaseModel):
    """Polite ILPA v2.0 disclosure item requested from GP when LP-only view lacks detail."""

    model_config = ConfigDict(extra="forbid")

    field_name: str
    ilpa_v2_ref: str
    reason: str


def _drop_unproven_label(data: object) -> object:
    """Reports saved before causes were tested carry a guessed label. Drop it, do not keep it."""
    if isinstance(data, dict) and "sec_pattern_tag" in data:
        return {k: v for k, v in data.items() if k != "sec_pattern_tag"}
    return data


class FeeVerificationItem(BaseModel):
    """Single-item verification result with strict epistemic coverage & variance bucket."""

    model_config = ConfigDict(extra="forbid")

    _drop_old_label = model_validator(mode="before")(_drop_unproven_label)

    item_id: str
    partner_id: str
    category: ItemCategory
    reported_amount: Decimal
    expected_amount: Decimal | None = None
    variance: Decimal | None = None
    abs_variance: Decimal | None = None
    coverage_status: CoverageStatus
    variance_bucket: VarianceBucket
    blocking_flags: list[BlockingFlag] = Field(default_factory=list)
    lpa_clause_ref: str = ""
    explanation: str = ""
    source_ref: SourceCellRef | None = None
    cause_code: str | None = None
    calculation_proof: CalculationProof | None = None
    # 1 counts the line, 0 leaves it out, -1 subtracts a credit.
    counts_in_total: Decimal = Decimal("1")


class AuditInquiryLetter(BaseModel):
    """Pre-drafted LP-to-GP Audit Inquiry Letter for a flagged break."""

    model_config = ConfigDict(extra="forbid")

    _drop_old_label = model_validator(mode="before")(_drop_unproven_label)

    inquiry_id: str
    subject: str
    partner_id: str
    cause_code: str | None = None
    dollar_impact: Decimal
    lpa_clause_ref: str
    body_markdown: str


class FeeVerificationReport(BaseModel):
    """Top-level deterministic verification report & run manifest reference."""

    model_config = ConfigDict(extra="forbid")

    run_id: str
    fund_id: str
    fund_name: str
    period_label: str
    currency: str = "USD"
    perspective: str
    verification_status: VerificationStatus = VerificationStatus.VERIFIED
    amendment_status: AmendmentStatus
    missing_partner_ids: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    executive_summary: list[str] = Field(default_factory=list)
    disclosure_requests: list[DisclosureRequestItem] = Field(default_factory=list)
    non_reliance_notice: str = (
        "NON-RELIANCE OVERSIGHT EVIDENCE: Automated mathematical tie-out against "
        "user-supplied fee terms. Provided as is under the MIT License without warranty; "
        "not an audit, certification, or legal opinion."
    )
    items_checked: int
    verified_full_count: int
    rounding_delta_count: int
    disagreement_count: int
    partial_count: int
    not_evaluated_count: int
    blocking_flag_count: int
    total_reported: Decimal
    total_expected: Decimal
    total_material_variance: Decimal
    total_abs_material_variance: Decimal = Decimal("0.00")
    material_variance_by_category: dict[str, Decimal] = Field(default_factory=dict)
    total_rounding_delta: Decimal
    items: list[FeeVerificationItem] = Field(default_factory=list)
    audit_inquiry_letters: list[AuditInquiryLetter] = Field(default_factory=list)
    manifest_sha256: str = ""
    manifest_summary: dict[str, object] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _backfill_abs_material_variance(self) -> "FeeVerificationReport":
        if (
            self.total_abs_material_variance == Decimal("0.00")
            and self.disagreement_count > 0
            and self.items
        ):
            abs_sum = sum(
                (
                    i.abs_variance
                    for i in self.items
                    if i.variance_bucket == VarianceBucket.MATERIAL_DISAGREEMENT
                    and i.abs_variance is not None
                ),
                Decimal("0.00"),
            )
            if abs_sum > Decimal("0.00"):
                self.total_abs_material_variance = abs_sum
        return self


class RuleShapeRequest(BaseModel):
    """Zero-numbers abstract rule-shape snippet for LLM synthesis (never sends dollar amounts)."""

    model_config = ConfigDict(extra="forbid")

    clause_text: str
    target_field: str = "gross_fee"
    available_variables: list[str] = Field(
        default_factory=lambda: [
            "committed_capital",
            "invested_capital",
            "net_invested_capital",
            "annual_rate",
            "day_fraction",
            "offset_pct",
            "fee_credit_pool",
            "write_down_amount",
        ]
    )


class StagedPdfLineItem(BaseModel):
    """PDF-extracted notice line staged with page & verbatim quote until user confirms."""

    model_config = ConfigDict(extra="forbid")

    item_id: str
    partner_id: str
    category: ItemCategory
    reported_amount: Decimal
    currency: str = "USD"
    page_number: int
    line_number: int
    verbatim_quote: str
    value_in_quote_verified: bool
    confirmed_by_user: bool = False


class ShapleyAttributionRow(BaseModel):
    """Order-invariant Shapley factor contribution or standalone/interaction split."""

    model_config = ConfigDict(extra="forbid")

    factor_id: str
    label: str
    shapley_amount: Decimal
    standalone_amount: Decimal


class ShapleyBreakdown(BaseModel):
    """Exact Shapley decomposition with dedicated cross-factor interaction line."""

    model_config = ConfigDict(extra="forbid")

    total_explained: Decimal
    rows: list[ShapleyAttributionRow] = Field(default_factory=list)
    interaction_effect: Decimal = Decimal("0.00")
    residual: Decimal = Decimal("0.00")
    order_invariant_verified: bool = True

