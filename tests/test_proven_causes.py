"""A cause is named only when recalculating with that one rule broken reproduces the bill."""

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from openpyxl import load_workbook

from pe_control_tower.core.fee_verifier import _effective_deal_basis, verify_fee_notice
from pe_control_tower.reporting.exception_report import build_fee_exception_excel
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
    item = report.items[0]
    assert (item.expected_amount, item.variance, item.calculation_proof) == (None, None, None)
    assert "Not known" in item.explanation
    assert report.audit_inquiry_letters == []


def test_missing_invested_capital_gives_no_figure_in_excel(tmp_path: Path) -> None:
    terms = _terms(portfolio_fee_items=[])
    path = build_fee_exception_excel(_check(terms, "504109.59"), tmp_path / "out.xlsx")
    book = load_workbook(path)
    rows = {r[0]: r[1] for r in book["1_Executive_Summary"].iter_rows(values_only=True) if r[0]}
    assert rows["Total Expected (USD)"] == "Not known"


def test_guessed_label_in_old_reports_is_dropped() -> None:
    saved = _check(_terms(), "504109.59").items[0].model_dump(mode="json")
    saved.pop("cause_code")
    saved["sec_pattern_tag"] = "SEC_INSIGHT_2023_SECURITY_LEVEL_BASIS"
    assert FeeVerificationItem.model_validate(saved).cause_code is None


def test_what_if_table_shows_no_figure_without_invested_capital() -> None:
    from fastapi.testclient import TestClient

    from pe_control_tower.web.app import app

    terms = _terms(portfolio_fee_items=[])
    line = _check(terms, "504109.59").items[0]
    body = {
        "term_sheet": terms.model_dump(mode="json"),
        "notice_items": [
            {
                "item_id": line.item_id,
                "partner_id": line.partner_id,
                "category": line.category.value,
                "reported_amount": "504109.59",
            }
        ],
    }
    response = TestClient(app).post("/api/fees/what-if-convention", json=body)
    assert response.status_code == 200
    rows = response.json()["conventions"]
    assert rows
    assert all(r["total_expected"] is None and r["total_material_variance"] is None for r in rows)


def test_bought_and_sold_in_one_period_counts_only_the_days_held() -> None:
    def item(**update: object) -> PortfolioCompanyFeeInput:
        fields = {
            "item_id": "D",
            "portfolio_company": "Co",
            "fee_type": "OTHER",
            "gross_amount": Decimal("0"),
            "lpa_basis_amount": Decimal("9200000"),
            "acquired_date": date(2026, 7, 20),
            "effective_date": date(2026, 8, 20),
            "event_type": "REALIZATION",
        }
        return PortfolioCompanyFeeInput(**{**fields, **update})

    def basis(i: PortfolioCompanyFeeInput) -> Decimal:
        return _effective_deal_basis(i, date(2026, 7, 1), date(2026, 9, 30), apply_write_down=True)

    # 92 days in the quarter, so 100,000 for each day held: 31 days.
    assert basis(item()) == Decimal("3100000.00")
    # Half written down: 73 days owned, less half for the last 42.
    assert basis(item(event_type="WRITEDOWN", write_down_amount=Decimal("4600000"))) == Decimal("5200000.00")
    for bad in ({"event_type": "ACQUISITION"}, {"effective_date": date(2026, 7, 1)}):
        with pytest.raises(ValueError):
            item(**bad)


def test_deferred_interest_offset_left_out_is_named() -> None:
    # $400m at 2% for a quarter: gross $2,000,000. Offset owed is the
    # $1,000,000 transaction fee plus $40,000 interest on deferring it at
    # 8% for six months, so the correct net fee is $960,000. Billing
    # $1,000,000 is exactly offsetting the principal and keeping the interest.
    terms = _terms(
        period_start=date(2023, 1, 1),
        period_end=date(2023, 3, 31),
        step_down_trigger="NONE",
        step_down_date=None,
        day_count="QUARTERLY_1_4",
        fee_line_basis="NET",
        offset_percentage=Decimal("1"),
        partners=[PartnerFeeOverride(partner_id="LP-1", commitment_usd=Decimal("400000000"))],
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="T1",
                portfolio_company="Gamma",
                fee_type="TRANSACTION",
                gross_amount=Decimal("1000000"),
            ),
            PortfolioCompanyFeeInput(
                item_id="T2",
                portfolio_company="Gamma",
                fee_type="DEFERRED_INTEREST",
                gross_amount=Decimal("40000"),
            ),
        ],
    )
    assert _check(terms, "960000.00").items[0].expected_amount == Decimal("960000.00")
    item = _check(terms, "1000000.00").items[0]
    assert item.expected_amount == Decimal("960000.00")
    assert item.cause_code == "DEFERRED_INTEREST_OFFSET_MISSING"
