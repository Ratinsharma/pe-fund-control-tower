"""A cause is named only when recalculating with that one rule broken reproduces the bill."""

from datetime import date
from decimal import Decimal

from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.schemas.fee_terms import (
    FeeTermSheet,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
)
from pe_control_tower.schemas.verification import (
    FeeVerificationItem,
    ItemCategory,
    NoticeLineItem,
    VerificationStatus,
)


def _terms(**changes: object) -> FeeTermSheet:
    values: dict[str, object] = {
        "fund_id": "F",
        "fund_name": "Fund",
        "period_label": "Q3 2026",
        "period_start": date(2026, 7, 1),
        "period_end": date(2026, 9, 30),
        "annual_fee_rate_pre": Decimal("0.02"),
        "annual_fee_rate_post": Decimal("0.015"),
        "step_down_date": date(2026, 8, 15),
        "day_count": "ACT/365",
        "basis_level": "SECURITY_LEVEL",
        "partners": [PartnerFeeOverride(partner_id="LP-1", commitment_usd=Decimal("100000000"))],
        "portfolio_fee_items": [
            PortfolioCompanyFeeInput(
                item_id="I1",
                portfolio_company="A",
                fee_type="OTHER",
                gross_amount=Decimal("0"),
                lpa_basis_amount=Decimal("60000000"),
            )
        ],
    }
    values.update(changes)
    return FeeTermSheet(**values)


def _check(terms: FeeTermSheet, billed: str):
    return verify_fee_notice(
        terms,
        [
            NoticeLineItem(
                item_id="L1",
                partner_id="LP-1",
                category=ItemCategory.MANAGEMENT_FEE,
                reported_amount=Decimal(billed),
            )
        ],
    )


def test_ignored_step_down_is_named() -> None:
    assert _check(_terms(), "504109.59").items[0].cause_code == "STEP_DOWN_IGNORED"


def test_unexplained_amount_has_no_cause() -> None:
    assert _check(_terms(), "400000.00").items[0].cause_code is None


def test_missing_invested_capital_is_never_verified() -> None:
    report = _check(_terms(portfolio_fee_items=[]), "82191.78")
    assert report.verification_status != VerificationStatus.VERIFIED
    assert any("Invested capital is missing" in w for w in report.warnings)


def test_guessed_label_in_old_reports_is_dropped() -> None:
    saved = _check(_terms(), "504109.59").items[0].model_dump(mode="json")
    saved.pop("cause_code")
    saved["sec_pattern_tag"] = "SEC_INSIGHT_2023_SECURITY_LEVEL_BASIS"
    assert FeeVerificationItem.model_validate(saved).cause_code is None
