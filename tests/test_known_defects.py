"""Defects proven in v0.6.0, one named test each.

Every expected value here is worked out by hand in the test's docstring, never
taken from the engine. A test marked ``defect`` fails today and is reported as an
expected failure. Because the mark is strict, fixing the engine turns the test into
an error until the mark is removed, so a fix cannot go unnoticed.

Tests without the mark are hand-worked answers the engine already gets right.
"""

from __future__ import annotations

import re
from datetime import date
from decimal import Decimal as D
from pathlib import Path

import fitz
import pytest

from pe_control_tower.agents.break_detective import investigate_fee_breaks
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.manifest import verify_report_manifest
from pe_control_tower.core.notice_parser import extract_staged_pdf_notice
from pe_control_tower.schemas.fee_terms import (
    AdversarialTrapChecks,
    BasisLevel,
    DayCountConvention,
    FeeBasisType,
    FeeTermSheet,
    OffsetDuplicationRule,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
    RoundingPolicy,
    StepDownTrigger,
)
from pe_control_tower.schemas.verification import (
    ItemCategory,
    NoticeLineItem,
    VarianceBucket,
    VerificationStatus,
)


def defect(reason: str) -> pytest.MarkDecorator:
    return pytest.mark.xfail(strict=True, raises=AssertionError, reason=reason)


Q3_2026 = {
    "period_label": "Q3 2026",
    "period_start": date(2026, 7, 1),
    "period_end": date(2026, 9, 30),
}


def _terms(**overrides) -> FeeTermSheet:
    """One investor, $100m commitment, 2% a year on commitments, no step-down."""
    base = {
        "fund_id": "DEFECT",
        "fund_name": "Hand-worked fund",
        **Q3_2026,
        "annual_fee_rate_pre": D("0.02"),
        "annual_fee_rate_post": D("0.015"),
        "step_down_trigger": StepDownTrigger.NONE,
        "partners": [PartnerFeeOverride(partner_id="LP-02", commitment_usd=D("100000000"))],
    }
    return FeeTermSheet(**{**base, **overrides})


def _line(category: ItemCategory, amount: str, item_id: str = "L1", **extra) -> NoticeLineItem:
    return NoticeLineItem(
        item_id=item_id, partner_id="LP-02", category=category, reported_amount=D(amount), **extra
    )


def _verify(terms: FeeTermSheet, *lines: NoticeLineItem):
    return verify_fee_notice(terms, list(lines) or [_line(ItemCategory.MANAGEMENT_FEE, "0")])


def _expected_fee(terms: FeeTermSheet) -> D:
    return _verify(terms).items[0].expected_amount


def _expected_offset(terms: FeeTermSheet) -> D:
    return _verify(terms, _line(ItemCategory.FEE_OFFSET, "0")).items[0].expected_amount


def _mid_quarter_step_down(**overrides) -> FeeTermSheet:
    """2% on $100m commitments to 15 Aug, then 1.5% on $60m invested cost."""
    return _terms(
        step_down_trigger=StepDownTrigger.INVESTMENT_PERIOD_END,
        step_down_date=date(2026, 8, 15),
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="D1",
                portfolio_company="Company A",
                fee_type="OTHER",
                gross_amount=D("0"),
                lpa_basis_amount=D("60000000"),
            )
        ],
        **overrides,
    )


# --- Fee arithmetic -----------------------------------------------------------


def test_mid_quarter_step_down_act_365():
    """$100m x 2% x 46/365 = 252,054.79. $60m x 1.5% x 46/365 = 113,424.66. Sum 365,479.45."""
    assert _expected_fee(_mid_quarter_step_down()) == D("365479.45")


@defect("each part of a split quarter is charged as a full quarter")
def test_mid_quarter_step_down_quarterly_convention():
    """46 + 46 days of a 92-day quarter, commitments throughout.

    Half a quarter at 2% = 250,000. Half at 1.5% = 187,500. Sum 437,500.
    """
    terms = _mid_quarter_step_down(
        day_count=DayCountConvention.QUARTERLY_1_4,
        fee_basis_post_step_down=FeeBasisType.COMMITTED_CAPITAL,
    )
    assert _expected_fee(terms) == D("437500.00")


@defect("the printed working for a split quarter does not equal the printed result")
def test_printed_working_multiplies_out():
    """A reader who multiplies the printed figures must arrive at the printed fee."""
    item = _verify(_mid_quarter_step_down()).items[0]
    gross_lines = [s for s in item.calculation_proof.formula_steps if s.startswith("Gross Fee")]
    printed_total = D("0")
    shown = None
    for line in gross_lines:
        m = re.search(r"\$([\d,.]+) × ([\d.]+)% × ([\d.]+) .*= \$([\d,.]+)", line)
        base, rate, fraction, shown = (D(g.replace(",", "")) for g in m.groups())
        printed_total += base * rate / 100 * fraction
    # The fraction is printed to six places, so allow only the error that causes.
    assert abs(printed_total - shown) < D("3")


@pytest.mark.parametrize(
    ("start", "end"),
    [
        (date(2026, 1, 1), date(2026, 3, 31)),
        pytest.param(date(2026, 4, 1), date(2026, 6, 30), marks=defect("30/360 counts 89 days")),
        pytest.param(date(2026, 7, 1), date(2026, 9, 30), marks=defect("30/360 counts 89 days")),
        (date(2026, 10, 1), date(2026, 12, 31)),
    ],
    ids=["Q1", "Q2", "Q3", "Q4"],
)
def test_30_360_quarter_is_90_days(start: date, end: date):
    """$100m x 2% x 90/360 = 500,000 in every quarter."""
    terms = _terms(day_count=DayCountConvention.THIRTY_360, period_start=start, period_end=end)
    assert _expected_fee(terms) == D("500000.00")


@defect("the quarterly convention charges one quarter whatever the period length")
def test_half_year_period_is_two_quarters():
    """$100m x 2% x 2/4 = 1,000,000."""
    terms = _terms(
        day_count=DayCountConvention.QUARTERLY_1_4,
        period_label="H2 2026",
        period_end=date(2026, 12, 31),
    )
    assert _expected_fee(terms) == D("1000000.00")


@defect("ACT/ACT uses the start year's length for the whole period")
def test_act_act_across_a_leap_year_boundary():
    """1 Dec 2023 to 29 Feb 2024: 31/365 + 60/366 of a year.

    $100m x 2% x (0.0849315068 + 0.1639344262) = 497,731.87.
    """
    terms = _terms(
        day_count=DayCountConvention.ACT_ACT,
        period_label="Dec 2023 to Feb 2024",
        period_start=date(2023, 12, 1),
        period_end=date(2024, 2, 29),
    )
    assert _expected_fee(terms) == D("497731.87")


@defect("a part period under the quarterly convention is charged as a full quarter")
def test_tcw_direct_lending_opening_period():
    """A real fund. Terms from its public filing, FY2016 10-K, SEC CIK 1603480.

    20,134,698 units x $100, 0.375% a quarter, initial closing 19 September 2014.
    12 of the quarter's 92 days: 2,013,469,800 x 0.00375 x 12/92 = 984,849.36.
    The fund's reported 2014-2016 fees agree with this method to the published thousand.
    """
    terms = _terms(
        fund_name="TCW Direct Lending LLC",
        day_count=DayCountConvention.QUARTERLY_1_4,
        annual_fee_rate_pre=D("0.015"),
        period_label="19-30 September 2014",
        period_start=date(2014, 9, 19),
        period_end=date(2014, 9, 30),
        partners=[PartnerFeeOverride(partner_id="LP-02", commitment_usd=D("2013469800"))],
    )
    assert _expected_fee(terms) == D("984849.36")


# --- Offsets ------------------------------------------------------------------


@defect("one dollar of deferred interest makes the whole excluded fee offsettable")
def test_interest_does_not_make_an_excluded_fee_offsettable():
    """A $200,000 fee outside the offset sources, with $1 of offsettable interest: offset is $1."""
    terms = _terms(
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="P1",
                portfolio_company="Company A",
                fee_type="OTHER",
                gross_amount=D("200000"),
                deferred_interest_amount=D("1"),
            )
        ]
    )
    assert _expected_offset(terms) == D("1.00")


def _omitted_offset():
    """Fee 500,000, offset 100,000, so 400,000 is due. The notice bills 500,000 and no offset."""
    terms = _terms(
        day_count=DayCountConvention.QUARTERLY_1_4,
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="P1",
                portfolio_company="Company A",
                fee_type="TRANSACTION",
                gross_amount=D("100000"),
            )
        ],
    )
    lines = [
        _line(ItemCategory.MANAGEMENT_FEE, "500000", "FEE"),
        _line(ItemCategory.FEE_OFFSET, "0", "OFFSET"),
    ]
    return terms, lines, verify_fee_notice(terms, lines)


@defect("fee and offset differences are added together and cancel out")
def test_omitted_offset_is_reported_as_an_overcharge():
    _, _, report = _omitted_offset()
    assert report.total_material_variance == D("100000.00")


@defect("the cause of an omitted offset is valued at zero")
def test_omitted_offset_cause_carries_its_full_value():
    terms, lines, report = _omitted_offset()
    causes = investigate_fee_breaks(terms, lines, report)
    cause = next(c for c in causes if c.factor_ids == ["CF-OFFSET-OMITTED"])
    assert abs(cause.shapley.shapley_shares["CF-OFFSET-OMITTED"]) == D("100000.00")


@defect("the solver clears a rate override but never a percentage discount")
def test_ignored_side_letter_discount_is_identified():
    """10% discount: 450,000 due, 500,000 billed. The only cause is the side letter."""
    terms = _terms(
        day_count=DayCountConvention.QUARTERLY_1_4,
        partners=[
            PartnerFeeOverride(
                partner_id="LP-02", commitment_usd=D("100000000"), fee_discount_pct=D("0.10")
            )
        ],
    )
    lines = [_line(ItemCategory.MANAGEMENT_FEE, "500000")]
    causes = investigate_fee_breaks(terms, lines, verify_fee_notice(terms, lines))
    assert any(c.exact_match and c.factor_ids == ["CF-SIDE-LETTER-IGNORED"] for c in causes)


# --- Things that must not be reported as verified -----------------------------


@defect("the expected call is derived from the total being checked")
def test_call_above_commitment_is_not_verified():
    """Nobody can be asked for $987,654,321.99 against a $100m commitment."""
    report = _verify(_terms(), _line(ItemCategory.CAPITAL_CALL, "987654321.99"))
    assert report.verification_status != VerificationStatus.VERIFIED


@defect("the expected call is derived from the total being checked")
def test_fund_wide_call_above_commitments_is_not_verified():
    """Two investors, $100m each, both called for $1bn."""
    terms = _terms(
        partners=[
            PartnerFeeOverride(partner_id=pid, commitment_usd=D("100000000"))
            for pid in ("LP-01", "LP-02")
        ]
    )
    lines = [
        NoticeLineItem(
            item_id=pid,
            partner_id=pid,
            category=ItemCategory.CAPITAL_CALL,
            reported_amount=D("1000000000"),
        )
        for pid in ("LP-01", "LP-02")
    ]
    assert verify_fee_notice(terms, lines).verification_status != VerificationStatus.VERIFIED


@defect("only five summary totals are hashed, so edited line items pass")
def test_edited_line_item_fails_the_integrity_check():
    terms = _terms(day_count=DayCountConvention.QUARTERLY_1_4)
    stored = _verify(terms, _line(ItemCategory.MANAGEMENT_FEE, "560000")).model_dump(mode="json")
    assert verify_report_manifest(terms.model_dump(mode="json"), stored)["intact"] is True
    stored["items"][0].update(
        reported_amount="1.00", expected_amount="1.00", variance="0.00",
        coverage_status="VERIFIED_FULL", explanation="Exact match",
    )
    assert verify_report_manifest(terms.model_dump(mode="json"), stored)["intact"] is False


@defect("six cents on $400,000 is called material and a letter is drafted")
def test_a_few_cents_is_rounding():
    """$80m x 2% / 4 = 400,000. Billed 400,000.06."""
    terms = _terms(
        day_count=DayCountConvention.QUARTERLY_1_4,
        partners=[PartnerFeeOverride(partner_id="LP-02", commitment_usd=D("80000000"))],
    )
    report = _verify(terms, _line(ItemCategory.MANAGEMENT_FEE, "400000.06"))
    assert report.items[0].variance_bucket == VarianceBucket.ROUNDING_CONVENTION_DELTA
    assert report.audit_inquiry_letters == []


# --- Settings the engine accepts and ignores ----------------------------------


def _rich_terms(**overrides) -> FeeTermSheet:
    """A fund where write-downs, a sister fund and surplus offsets are all in play."""
    base = {
        "step_down_trigger": StepDownTrigger.INVESTMENT_PERIOD_END,
        "step_down_date": date(2025, 12, 31),
        "partners": [
            PartnerFeeOverride(partner_id="LP-02", commitment_usd=D("70000001")),
            PartnerFeeOverride(partner_id="LP-03", commitment_usd=D("30000000")),
        ],
        "portfolio_fee_items": [
            PortfolioCompanyFeeInput(
                item_id="P1",
                portfolio_company="Company A",
                security_id="PREFERRED",
                fee_type="TRANSACTION",
                gross_amount=D("9000000"),
                affiliated_fund_count=2,
                write_down_amount=D("5000000"),
                lpa_basis_amount=D("40000000"),
            )
        ],
    }
    return _terms(**{**base, **overrides})


def _outcome(terms: FeeTermSheet):
    lines = [
        NoticeLineItem(
            item_id=f"{pid}-{category.value}",
            partner_id=pid,
            category=category,
            reported_amount=D("0"),
        )
        for pid in ("LP-02", "LP-03")
        for category in (ItemCategory.MANAGEMENT_FEE, ItemCategory.FEE_OFFSET)
    ]
    report = verify_fee_notice(terms, lines)
    amounts = [
        (i.expected_amount, i.calculation_proof.carryforward_out if i.calculation_proof else None)
        for i in report.items
    ]
    said_so = report.warnings or any(i.blocking_flags for i in report.items)
    return amounts, bool(said_so)


@defect("the setting is accepted, changes nothing, and nobody is told")
@pytest.mark.parametrize(
    ("setting", "one", "other"),
    [
        ("basis_level", BasisLevel.PORTFOLIO_COMPANY_LEVEL, BasisLevel.SECURITY_LEVEL),
        ("offset_duplication_rule", *OffsetDuplicationRule),
        ("rounding_policy", *RoundingPolicy),
        ("billing_timing", "IN_ADVANCE", "IN_ARREARS"),
        ("fee_basis_post_step_down", FeeBasisType.INVESTED_CAPITAL, FeeBasisType.NET_INVESTED_CAPITAL),
        ("fee_basis_post_step_down", FeeBasisType.INVESTED_CAPITAL, FeeBasisType.NAV),
        ("prevent_cross_fund_offset_duplication", True, False),
        ("enforce_security_level_basis", True, False),
        ("apply_write_down_step_down", True, False),
        ("carry_forward_excess_offsets_per_lp", True, False),
    ],
)
def test_a_setting_changes_the_answer_or_says_it_is_not_modelled(setting, one, other):
    def with_value(value):
        if setting in AdversarialTrapChecks.model_fields:
            return _rich_terms(traps=AdversarialTrapChecks(**{setting: value}))
        return _rich_terms(**{setting: value})

    amounts_one, said_one = _outcome(with_value(one))
    amounts_other, said_other = _outcome(with_value(other))
    assert amounts_one != amounts_other or said_one or said_other


# --- Reading amounts from a PDF -----------------------------------------------


@pytest.mark.parametrize(
    ("printed", "amount"),
    [
        ("$250,000.00", "250000.00"),
        pytest.param("$250,000", "250000.00", marks=defect("read as 25,000")),
        pytest.param("€250.000,00", "250000.00", marks=defect("read as 250.00")),
        pytest.param("€1.234.567,89", "1234567.89", marks=defect("read as 1.23")),
    ],
)
def test_pdf_amounts_are_read_as_printed(tmp_path: Path, printed: str, amount: str):
    """A wrong reading is the failure. Declining to read the line would be acceptable."""
    path = tmp_path / "notice.pdf"
    with fitz.open() as doc:
        doc.new_page().insert_htmlbox(
            fitz.Rect(50, 50, 550, 120), f"<p>LP-02 Management Fee {printed}</p>"
        )
        doc.save(path)
    with fitz.open(path) as doc:
        if printed not in doc[0].get_text().replace("\xa0", " "):
            pytest.fail(f"test PDF does not contain {printed!r}")
    staged = extract_staged_pdf_notice(path)["staged_items"]
    assert [D(s["reported_amount"]) for s in staged] in ([D(amount)], [])
