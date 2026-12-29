"""Hand-worked checks for the fee-engine review.

Every amount below is worked out in the docstring. Do not replace one with
whatever the engine happens to return.
"""

from __future__ import annotations

import json
import re
from datetime import date
from decimal import Decimal as D

from pe_control_tower import __version__
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.manifest import (
    _legacy_summary,
    _manifest_body,
    canonical_sha256,
    verify_report_manifest,
)
from pe_control_tower.core.money import day_count_fraction, q_cents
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
    BlockingFlag,
    CoverageStatus,
    ItemCategory,
    NoticeLineItem,
    VerificationStatus,
)


Q3 = {
    "period_label": "Q3 2026",
    "period_start": date(2026, 7, 1),
    "period_end": date(2026, 9, 30),
}


def _terms(**overrides) -> FeeTermSheet:
    base = {
        "fund_id": "REVIEW",
        "fund_name": "Review fund",
        **Q3,
        "annual_fee_rate_pre": D("0.02"),
        "annual_fee_rate_post": D("0.015"),
        "step_down_trigger": StepDownTrigger.NONE,
        "partners": [PartnerFeeOverride(partner_id="LP-02", commitment_usd=D("100000000"))],
    }
    return FeeTermSheet(**{**base, **overrides})


def _line(
    category: ItemCategory,
    amount: str,
    item_id: str = "L1",
    partner_id: str = "LP-02",
    **extra,
) -> NoticeLineItem:
    return NoticeLineItem(
        item_id=item_id,
        partner_id=partner_id,
        category=category,
        reported_amount=D(amount),
        **extra,
    )


def _security(item_id: str, deal_id: str, security_id: str, **extra) -> PortfolioCompanyFeeInput:
    return PortfolioCompanyFeeInput(
        item_id=item_id,
        portfolio_company="Co",
        deal_id=deal_id,
        security_id=security_id,
        fee_type="OTHER",
        gross_amount=D("0"),
        lpa_basis_amount=D("40000000"),
        **extra,
    )


def _invested_terms(**overrides) -> FeeTermSheet:
    """2% a quarter on invested cost. A full quarter is one quarter of the year."""
    return _terms(
        day_count=DayCountConvention.QUARTERLY_1_4,
        fee_basis_pre_step_down=FeeBasisType.INVESTED_CAPITAL,
        **overrides,
    )


def _fee_report(terms: FeeTermSheet, amount: str = "0") -> object:
    return verify_fee_notice(terms, [_line(ItemCategory.MANAGEMENT_FEE, amount)])


# --- 1. Each security row counts ------------------------------------------------


def test_each_security_row_counts_at_either_basis_level():
    """Two securities, $40m each, one investor, 2% quarterly on invested cost.

    A full quarter is 1/4 of the year, so the fee is invested cost x 0.005.

    Sold: the second security is realized on 30 June, before 1 July.
    Invested cost is $40m. Fee = 40,000,000 x 0.005 = 200,000.00.

    Written down: the second security is written down by $20m and is still held.
    Invested cost is 40m + 20m = 60m. Fee = 300,000.00.
    At portfolio-company level, without enforcement, that write-down is applied
    to the security and the result is not verified, because whether the whole
    company is impaired is a judgement. Security level, and an enforced
    portfolio level, use the same rows and do not warn.

    Excused: the only investor is excused from the second deal.
    Invested cost is $40m. Fee = 200,000.00.
    """
    sold = dict(effective_date=date(2026, 6, 30), event_type="REALIZATION")
    written_down = dict(write_down_amount=D("20000000"))
    rows = {
        "sold": [_security("S1", "D1", "A"), _security("S2", "D2", "B", **sold)],
        "written_down": [_security("S1", "D1", "A"), _security("S2", "D2", "B", **written_down)],
        "excused": [_security("S1", "D1", "A"), _security("S2", "D2", "B")],
    }
    excused_partner = [
        PartnerFeeOverride(
            partner_id="LP-02",
            commitment_usd=D("100000000"),
            excused_deal_ids=["D2"],
        )
    ]
    expected = {"sold": D("200000.00"), "written_down": D("300000.00"), "excused": D("200000.00")}

    for level in (BasisLevel.SECURITY_LEVEL, BasisLevel.PORTFOLIO_COMPANY_LEVEL):
        for name, items in rows.items():
            partners = excused_partner if name == "excused" else None
            kwargs = {"basis_level": level, "portfolio_fee_items": items}
            if partners is not None:
                kwargs["partners"] = partners
            report = _fee_report(_invested_terms(**kwargs), str(expected[name]))
            assert report.items[0].expected_amount == expected[name]

    portfolio_wd = _fee_report(
        _invested_terms(
            basis_level=BasisLevel.PORTFOLIO_COMPANY_LEVEL,
            portfolio_fee_items=rows["written_down"],
        ),
        "300000",
    )
    assert any("impaired" in warning for warning in portfolio_wd.warnings)
    assert portfolio_wd.verification_status != VerificationStatus.VERIFIED

    security_wd = _fee_report(
        _invested_terms(
            basis_level=BasisLevel.SECURITY_LEVEL,
            portfolio_fee_items=rows["written_down"],
        ),
        "300000",
    )
    assert not any("impaired" in warning for warning in security_wd.warnings)
    assert security_wd.verification_status == VerificationStatus.VERIFIED

    enforced = _fee_report(
        _invested_terms(
            basis_level=BasisLevel.PORTFOLIO_COMPANY_LEVEL,
            traps=AdversarialTrapChecks(enforce_security_level_basis=True),
            portfolio_fee_items=rows["written_down"],
        ),
        "300000",
    )
    assert not any("impaired" in warning for warning in enforced.warnings)
    assert enforced.items[0].expected_amount == D("300000.00")
    assert enforced.verification_status == VerificationStatus.VERIFIED


# --- 2. Do not divide the offset twice ----------------------------------------


def test_offset_is_not_divided_by_affiliated_fund_count():
    """A $1,000,000 transaction fee. This fund owns 50%. Two affiliated funds.

    The ownership share is already this fund's share, so the offset is
    1,000,000 x 0.50 = 500,000.00. Dividing by 2 again would make 250,000.00.

    The quarterly fee on $100m at 2% is 500,000.00, so the whole offset is applied.

    When the share is left at 1 and affiliated_fund_count is 2, the offset stays
    1,000,000.00 and the report says this fund's share was not given.
    That warning applies to either duplication rule.
    A $400m commitment makes a quarterly fee of 2,000,000.00, so the offset is
    not cut off at the fee. Turning the cross-fund check off still warns.
    """
    shared = _terms(
        day_count=DayCountConvention.QUARTERLY_1_4,
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="P1",
                portfolio_company="Co",
                fee_type="TRANSACTION",
                gross_amount=D("1000000"),
                fund_ownership_share=D("0.5"),
                affiliated_fund_count=2,
            )
        ],
    )
    report = verify_fee_notice(shared, [_line(ItemCategory.FEE_OFFSET, "0")])
    assert report.items[0].expected_amount == D("500000.00")
    assert not any("share was not given" in warning for warning in report.warnings)

    for rule in OffsetDuplicationRule:
        undisclosed = _terms(
            day_count=DayCountConvention.QUARTERLY_1_4,
            offset_duplication_rule=rule,
            partners=[PartnerFeeOverride(partner_id="LP-02", commitment_usd=D("400000000"))],
            portfolio_fee_items=[
                PortfolioCompanyFeeInput(
                    item_id="P1",
                    portfolio_company="Co",
                    fee_type="TRANSACTION",
                    gross_amount=D("1000000"),
                    fund_ownership_share=D("1"),
                    affiliated_fund_count=2,
                )
            ],
        )
        undisclosed_report = verify_fee_notice(
            undisclosed, [_line(ItemCategory.FEE_OFFSET, "1000000")]
        )
        assert undisclosed_report.items[0].expected_amount == D("1000000.00")
        assert any("share was not given" in warning for warning in undisclosed_report.warnings)
        assert undisclosed_report.verification_status != VerificationStatus.VERIFIED

    cross_off = _terms(traps=AdversarialTrapChecks(prevent_cross_fund_offset_duplication=False))
    cross_report = _fee_report(cross_off, "0")
    assert any("sister-fund" in warning for warning in cross_report.warnings)


# --- 3. A zero tolerance is strict --------------------------------------------


def test_zero_rounding_tolerance_is_strict():
    """$100m x 2% / 4 = 500,000.00. A tolerance of 0 does not grow with the fee.

    500,000.01 is a disagreement of 0.01. It is not absorbed by 500,000 x 0.06/400,000.

    On an $80m fee the scaled tolerance is 400,000.06 x 0.06/400,000 = 0.06.
    The explanation shows that tolerance to the cent.
    """
    strict = _terms(
        day_count=DayCountConvention.QUARTERLY_1_4,
        rounding_tolerance_per_lp=D("0"),
    )
    strict_report = verify_fee_notice(strict, [_line(ItemCategory.MANAGEMENT_FEE, "500000.01")])
    assert strict_report.items[0].coverage_status == CoverageStatus.DISAGREEMENT
    assert strict_report.items[0].variance == D("0.01")

    scaled = _terms(
        day_count=DayCountConvention.QUARTERLY_1_4,
        partners=[PartnerFeeOverride(partner_id="LP-02", commitment_usd=D("80000000"))],
    )
    scaled_report = verify_fee_notice(scaled, [_line(ItemCategory.MANAGEMENT_FEE, "400000.06")])
    assert "$0.06" in scaled_report.items[0].explanation


# --- 4. Half-up cents are a real rule -----------------------------------------


def test_half_up_cent_rounding_needs_no_warning():
    """Two investors, $50m each. Quarterly fee 50,000,000 x 2% / 4 = 250,000.00 each.

    Half-up cents and largest-remainder give the same 250,000.00. That match
    needs no warning, and the notice is verified.
    """
    terms = _terms(
        day_count=DayCountConvention.QUARTERLY_1_4,
        rounding_policy=RoundingPolicy.ROUND_HALF_UP_CENTS,
        partners=[
            PartnerFeeOverride(partner_id="LP-01", commitment_usd=D("50000000")),
            PartnerFeeOverride(partner_id="LP-02", commitment_usd=D("50000000")),
        ],
    )
    lines = [
        _line(ItemCategory.MANAGEMENT_FEE, "250000", "A", "LP-01"),
        _line(ItemCategory.MANAGEMENT_FEE, "250000", "B", "LP-02"),
    ]
    report = verify_fee_notice(terms, lines)
    assert [item.expected_amount for item in report.items] == [D("250000.00"), D("250000.00")]
    assert report.verification_status == VerificationStatus.VERIFIED
    assert not any("largest-remainder" in warning for warning in report.warnings)


# --- 5. Capital-call split, then the unfunded cap -----------------------------


def test_capital_call_split_and_unfunded_excess():
    """Equal investors, unfunded commitment $100m each.

    A $10m call split 9,000,000 / 1,000,000 is not 50/50.
    Each investor's share of the notice is 5,000,000.00. Both lines disagree.
    Neither call exceeds $100m of unfunded commitment.

    An investor excused from the deal has a share of 0.00. A $5m call to that
    investor disagrees with 0.00, including when that investor is the only line.

    Two calls of $60m, on different deals, against one $100m commitment.
    The first uses 60m of the 100m and is inside the cap.
    The second has 40,000,000.00 still available. Reported 60m, excess 20,000,000.00.
    That excess is one disagreement, not two.

    One investor alone, called for $1m against $100m, does not verify the total.
    The split says nothing.
    """
    equal = _terms(
        partners=[
            PartnerFeeOverride(partner_id=pid, commitment_usd=D("100000000"))
            for pid in ("LP-01", "LP-02")
        ]
    )
    skewed = verify_fee_notice(
        equal,
        [
            _line(ItemCategory.CAPITAL_CALL, "9000000", "A", "LP-01", deal_id="CALL-1"),
            _line(ItemCategory.CAPITAL_CALL, "1000000", "B", "LP-02", deal_id="CALL-1"),
        ],
    )
    assert [item.expected_amount for item in skewed.items] == [D("5000000.00"), D("5000000.00")]
    assert all(item.coverage_status == CoverageStatus.DISAGREEMENT for item in skewed.items)

    excused_terms = _terms(
        partners=[
            PartnerFeeOverride(partner_id="LP-01", commitment_usd=D("100000000")),
            PartnerFeeOverride(
                partner_id="LP-02",
                commitment_usd=D("100000000"),
                excused_deal_ids=["DEAL-X"],
            ),
        ]
    )
    excused = verify_fee_notice(
        excused_terms,
        [
            _line(ItemCategory.CAPITAL_CALL, "5000000", "A", "LP-01", deal_id="DEAL-X"),
            _line(ItemCategory.CAPITAL_CALL, "5000000", "B", "LP-02", deal_id="DEAL-X"),
        ],
    )
    excused_line = next(item for item in excused.items if item.partner_id == "LP-02")
    assert excused_line.expected_amount == D("0.00")
    assert excused_line.coverage_status == CoverageStatus.DISAGREEMENT

    sole_excused = verify_fee_notice(
        excused_terms,
        [_line(ItemCategory.CAPITAL_CALL, "5000000", "B", "LP-02", deal_id="DEAL-X")],
    )
    assert sole_excused.items[0].expected_amount == D("0.00")
    assert sole_excused.items[0].coverage_status == CoverageStatus.DISAGREEMENT

    double_call = verify_fee_notice(
        _terms(),
        [
            _line(ItemCategory.CAPITAL_CALL, "60000000", "C1", deal_id="CALL-A"),
            _line(ItemCategory.CAPITAL_CALL, "60000000", "C2", deal_id="CALL-B"),
        ],
    )
    assert double_call.items[0].coverage_status != CoverageStatus.DISAGREEMENT
    assert double_call.items[1].expected_amount == D("40000000.00")
    assert double_call.items[1].variance == D("20000000.00")
    assert double_call.disagreement_count == 1

    solo = verify_fee_notice(_terms(), [_line(ItemCategory.CAPITAL_CALL, "1000000")])
    assert solo.items[0].coverage_status == CoverageStatus.NOT_EVALUATED
    assert "split says nothing" in solo.items[0].explanation
    assert solo.verification_status == VerificationStatus.NOT_EVALUATED
    assert solo.verification_status != VerificationStatus.VERIFIED


# --- 6. A right distribution split is not a verified total --------------------


def test_distribution_split_is_not_a_verified_total():
    """Two equal investors. A $10m distribution.

    9,000,000 / 1,000,000 disagrees with the 5,000,000.00 share.
    5,000,000 / 5,000,000 is the right split. That line is partial, not verified.
    The report is not evaluated, because the total has nothing to be checked against.
    A recallable distribution uses the same rule.
    One investor alone: the split says nothing, and the line is not verified.
    """
    terms = _terms(
        partners=[
            PartnerFeeOverride(partner_id=pid, commitment_usd=D("100000000"))
            for pid in ("LP-01", "LP-02")
        ]
    )
    wrong = verify_fee_notice(
        terms,
        [
            _line(ItemCategory.DISTRIBUTION, "9000000", "A", "LP-01", deal_id="DEAL-1"),
            _line(ItemCategory.DISTRIBUTION, "1000000", "B", "LP-02", deal_id="DEAL-1"),
        ],
    )
    assert [item.expected_amount for item in wrong.items] == [D("5000000.00"), D("5000000.00")]
    assert all(item.coverage_status == CoverageStatus.DISAGREEMENT for item in wrong.items)

    right_lines = [
        _line(ItemCategory.DISTRIBUTION, "5000000", "A", "LP-01", deal_id="DEAL-1"),
        _line(ItemCategory.DISTRIBUTION, "5000000", "B", "LP-02", deal_id="DEAL-1"),
    ]
    right = verify_fee_notice(terms, right_lines)
    assert all(item.coverage_status == CoverageStatus.PARTIAL for item in right.items)
    assert all(item.coverage_status != CoverageStatus.VERIFIED_FULL for item in right.items)
    assert "split between investors is right" in right.items[0].explanation
    assert "nothing to be checked against" in right.items[0].explanation
    assert right.verification_status == VerificationStatus.NOT_EVALUATED

    recallable = verify_fee_notice(
        terms,
        [
            line.model_copy(update={"category": ItemCategory.RECALLABLE_DISTRIBUTION})
            for line in right_lines
        ],
    )
    assert all(item.coverage_status == CoverageStatus.PARTIAL for item in recallable.items)
    assert recallable.verification_status == VerificationStatus.NOT_EVALUATED

    solo = verify_fee_notice(
        _terms(),
        [_line(ItemCategory.DISTRIBUTION, "5000000", deal_id="DEAL-1")],
    )
    assert solo.items[0].coverage_status == CoverageStatus.NOT_EVALUATED
    assert "split says nothing" in solo.items[0].explanation
    assert solo.verification_status != VerificationStatus.VERIFIED


# --- 7. A split quarter uses each part's own basis ----------------------------


def test_split_quarter_uses_each_part_own_basis():
    """Q3 2026 has 92 days. 1 July to 15 August is 46 days. 16 August to 30 September is 46.

    Quarterly fraction of each part: 46/92/4 = 1/8.
    Before the step-down, the basis is the $100m commitment at 2%:
    100,000,000 x 0.02 x 1/8 = 250,000.00.
    A $60m deal is sold on 16 August, the first day of the second part, so that
    part's invested basis is 0. Fee after the step-down is 0.
    Total 250,000.00.
    """
    terms = _terms(
        day_count=DayCountConvention.QUARTERLY_1_4,
        step_down_trigger=StepDownTrigger.INVESTMENT_PERIOD_END,
        step_down_date=date(2026, 8, 15),
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="D1",
                portfolio_company="Co",
                deal_id="D1",
                fee_type="OTHER",
                gross_amount=D("0"),
                lpa_basis_amount=D("60000000"),
                effective_date=date(2026, 8, 16),
                event_type="REALIZATION",
            )
        ],
    )
    report = _fee_report(terms, "250000")
    assert report.items[0].expected_amount == D("250000.00")


# --- 8. The summary counts matches and unchecked lines ------------------------


def test_summary_says_matched_and_not_checked():
    """Quarterly fee on $100m at 2% is 500,000.00, and it matches.

    The same notice calls $1,000,000. One investor, inside a $100m commitment.
    That call is not checked. The matched amount is 500,000.00, not 1,500,000.00.
    A notice with only that call has 0 matched lines.
    """
    terms = _terms(day_count=DayCountConvention.QUARTERLY_1_4)
    both = verify_fee_notice(
        terms,
        [
            _line(ItemCategory.MANAGEMENT_FEE, "500000", "FEE"),
            _line(ItemCategory.CAPITAL_CALL, "1000000", "CALL"),
        ],
    )
    summary = " ".join(both.executive_summary)
    assert "1 line(s) matched ($500,000.00)" in summary
    assert "1 line(s) were not checked" in summary
    assert "1,500,000.00" not in summary
    assert "tied cleanly" not in summary

    call_only = verify_fee_notice(terms, [_line(ItemCategory.CAPITAL_CALL, "1000000")])
    call_summary = " ".join(call_only.executive_summary)
    assert "0 line(s) matched ($0.00)" in call_summary
    assert "were not checked" in call_summary
    assert "tied cleanly" not in call_summary


# --- 9. The fee line may be before or after the offset ------------------------


def test_gross_or_net_fee_line():
    """$100m at 2% for a quarter is a 500,000.00 fee. The offset is 100,000.00.

    Net of the offset, 400,000.00 is due.
    The notice shows a 500,000.00 fee line and a separate 100,000.00 offset.

    NET: the fee line should be 400,000.00, so 500,000.00 is 100,000.00 too much.
    GROSS: the fee line should be 500,000.00. Both lines match.
    The offset is subtracted, so reported and expected totals are 400,000.00.
    None: the fee line fits either reading. It is not evaluated, says so, and
    asks for no inquiry letter.

    A notice that shows the 400,000.00 net fee and the 100,000.00 offset, with
    the basis left unset, is the net reading and is verified.

    Two equal $100m investors share a 100,000.00 offset, 50,000.00 each.
    Each gross fee is 500,000.00 and each net fee is 450,000.00.
    A missing investor's fee line is 500,000.00 when the line is gross, and
    450,000.00 when it is net or unset.
    """
    terms_for = lambda basis: _terms(
        day_count=DayCountConvention.QUARTERLY_1_4,
        fee_line_basis=basis,
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="P1",
                portfolio_company="Co",
                fee_type="TRANSACTION",
                gross_amount=D("100000"),
            )
        ],
    )
    gross_notice = [
        _line(ItemCategory.MANAGEMENT_FEE, "500000", "FEE"),
        _line(ItemCategory.FEE_OFFSET, "100000", "OFF"),
    ]

    net_report = verify_fee_notice(terms_for("NET"), gross_notice)
    fee_item = next(item for item in net_report.items if item.category == ItemCategory.MANAGEMENT_FEE)
    assert fee_item.expected_amount == D("400000.00")
    assert fee_item.variance == D("100000.00")
    assert fee_item.coverage_status == CoverageStatus.DISAGREEMENT
    assert net_report.total_material_variance == D("100000.00")
    assert net_report.audit_inquiry_letters

    gross_report = verify_fee_notice(terms_for("GROSS"), gross_notice)
    assert gross_report.verification_status == VerificationStatus.VERIFIED
    assert [item.expected_amount for item in gross_report.items] == [D("500000.00"), D("100000.00")]
    assert gross_report.total_reported == D("400000.00")
    assert gross_report.total_expected == D("400000.00")

    ambiguous = verify_fee_notice(terms_for(None), gross_notice)
    ambiguous_fee = next(item for item in ambiguous.items if item.category == ItemCategory.MANAGEMENT_FEE)
    assert ambiguous_fee.coverage_status == CoverageStatus.NOT_EVALUATED
    assert ambiguous_fee.expected_amount is None
    assert BlockingFlag.POLICY_JUDGMENT_REQUIRED in ambiguous_fee.blocking_flags
    assert "before the offset" in ambiguous_fee.explanation
    assert "too much by the offset" in ambiguous_fee.explanation
    assert "$500,000.00" in ambiguous_fee.explanation
    assert "$400,000.00" in ambiguous_fee.explanation
    assert ambiguous.audit_inquiry_letters == []
    assert ambiguous.verification_status == VerificationStatus.NOT_EVALUATED

    net_notice = [
        _line(ItemCategory.MANAGEMENT_FEE, "400000", "FEE"),
        _line(ItemCategory.FEE_OFFSET, "100000", "OFF"),
    ]
    clear_net = verify_fee_notice(terms_for(None), net_notice)
    assert clear_net.items[0].expected_amount == D("400000.00")
    assert clear_net.verification_status == VerificationStatus.VERIFIED

    two_partners = [
        PartnerFeeOverride(partner_id="LP-01", commitment_usd=D("100000000")),
        PartnerFeeOverride(partner_id="LP-02", commitment_usd=D("100000000")),
    ]
    shared_offset = [
        PortfolioCompanyFeeInput(
            item_id="P1",
            portfolio_company="Co",
            fee_type="TRANSACTION",
            gross_amount=D("100000"),
        )
    ]

    def missing_expected(basis: str | None, fee: str, offset: str) -> D:
        terms = _terms(
            day_count=DayCountConvention.QUARTERLY_1_4,
            fee_line_basis=basis,
            partners=two_partners,
            portfolio_fee_items=shared_offset,
        )
        report = verify_fee_notice(
            terms,
            [
                _line(ItemCategory.MANAGEMENT_FEE, fee, "FEE", "LP-01"),
                _line(ItemCategory.FEE_OFFSET, offset, "OFF", "LP-01"),
            ],
        )
        missing = next(item for item in report.items if item.item_id == "MISSING-LP-02")
        return missing.expected_amount

    assert missing_expected("GROSS", "500000", "50000") == D("500000.00")
    assert missing_expected("NET", "450000", "50000") == D("450000.00")
    assert missing_expected(None, "450000", "50000") == D("450000.00")


# --- 10. Day-count fractions add up across a split ----------------------------


def test_day_count_fractions_add_up_when_a_period_is_split():
    """30/360 day numbers use the start and the day after the end.

    Day 31 counts as day 30, so 31 July and 30 July are the same day number.
    1 July to 30 July is 29 days. 31 July to 30 September is 61 days.
    29 + 61 = 90, which is 1 July to 30 September. The old count gave 30 + 61 = 91.
    1 February to 28 February, and to 29 February in a leap year, is 30 days.
    1 October to 31 December is 90 days.

    ACT/365, ACT/360, ACT/ACT, 30/360 and the quarterly fraction each add up
    when the same period is cut on any day in between. A tiny tolerance covers
    a Decimal rounding difference.
    """
    july_1 = date(2026, 7, 1)
    july_30 = date(2026, 7, 30)
    july_31 = date(2026, 7, 31)
    september_30 = date(2026, 9, 30)
    whole = day_count_fraction(july_1, september_30, "30/360")
    assert whole == D(90) / D(360)
    assert (
        day_count_fraction(july_1, july_30, "30/360")
        + day_count_fraction(july_31, september_30, "30/360")
        == whole
    )
    assert day_count_fraction(date(2026, 2, 1), date(2026, 2, 28), "30/360") == D(30) / D(360)
    assert day_count_fraction(date(2024, 2, 1), date(2024, 2, 29), "30/360") == D(30) / D(360)
    assert day_count_fraction(date(2026, 10, 1), date(2026, 12, 31), "30/360") == D(90) / D(360)

    windows = [
        (date(2026, 7, 1), date(2026, 9, 30)),
        (date(2026, 1, 1), date(2026, 3, 31)),
        (date(2026, 2, 1), date(2026, 2, 28)),
        (date(2024, 2, 1), date(2024, 3, 15)),
        (date(2025, 12, 15), date(2026, 1, 20)),
        (date(2026, 10, 1), date(2026, 12, 31)),
    ]
    conventions = ("30/360", "ACT/365", "ACT/360", "ACT/ACT", "QUARTERLY_1_4")
    tolerance = D("1e-12")
    for convention in conventions:
        for start, end in windows:
            whole_fraction = day_count_fraction(start, end, convention)
            split = start
            while split < end:
                right_start = date.fromordinal(split.toordinal() + 1)
                left = day_count_fraction(start, split, convention)
                right = day_count_fraction(right_start, end, convention)
                assert abs(left + right - whole_fraction) <= tolerance
                split = right_start


# --- 11. A printed amount that continues is not read --------------------------






def _offset_terms(basis):
    """$100m at 2% for a quarter is 500,000 before a $100,000 transaction-fee offset."""
    return _terms(
        day_count=DayCountConvention.QUARTERLY_1_4,
        fee_line_basis=basis,
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="P1",
                portfolio_company="Co",
                fee_type="TRANSACTION",
                gross_amount=D("100000"),
            )
        ],
    )


# --- 12. A gross fee with no offset line is not verified ----------------------


def test_gross_fee_without_an_offset_line_is_not_verified():
    """GROSS. Fee line 500,000. No offset line.

    The fee before the offset is 500,000.00. The offset is 100,000.00.
    The investor never received that credit. One missing offset line:
    reported 0.00, expected 100,000.00. Signed, the payable is 100,000.00 too much.
    """
    report = verify_fee_notice(
        _offset_terms("GROSS"),
        [_line(ItemCategory.MANAGEMENT_FEE, "500000", "FEE")],
    )
    missing = [item for item in report.items if item.category == ItemCategory.FEE_OFFSET]
    assert len(missing) == 1
    assert missing[0].reported_amount == D("0.00")
    assert missing[0].expected_amount == D("100000.00")
    assert missing[0].coverage_status == CoverageStatus.DISAGREEMENT
    assert report.disagreement_count == 1
    assert report.total_material_variance == D("100000.00")
    assert report.verification_status != VerificationStatus.VERIFIED


# --- 13. Gross totals subtract the offset -------------------------------------


def test_gross_totals_subtract_the_offset():
    """GROSS. Fee line 500,000. Offset line 50,000. Expected offset 100,000.

    Reported payable = 500,000 - 50,000 = 450,000.00.
    Expected payable = 500,000 - 100,000 = 400,000.00.
    The short credit makes the payable 50,000.00 too much.

    An offset line on its own uses the same minus sign.
    A 100,000 credit against a 100,000 credit is -100,000.00 reported and expected.
    """
    report = verify_fee_notice(
        _offset_terms("GROSS"),
        [
            _line(ItemCategory.MANAGEMENT_FEE, "500000", "FEE"),
            _line(ItemCategory.FEE_OFFSET, "50000", "OFF"),
        ],
    )
    assert report.total_reported == D("450000.00")
    assert report.total_expected == D("400000.00")
    assert report.total_material_variance == D("50000.00")

    for basis in ("GROSS", "NET", None):
        alone = verify_fee_notice(
            _offset_terms(basis),
            [_line(ItemCategory.FEE_OFFSET, "100000", "OFF")],
        )
        assert alone.total_reported == D("-100000.00")
        assert alone.total_expected == D("-100000.00")


# --- 14. A negative offset print is a credit ----------------------------------


def test_a_negative_offset_is_a_credit():
    """Printing -100,000 on an offset line is a credit of 100,000.00.

    That is true for None, NET, and GROSS. The stored amount is 100,000.00
    and the variance against the 100,000.00 credit is 0.00.
    The explanation says the negative print is a credit.

    Beside a correct net fee of 400,000, a print of -50,000 is a credit of 50,000.00.
    Expected credit 100,000. Variance = 50,000.00 - 100,000.00 = -50,000.00.
    """
    for basis in ("NET", "GROSS", None):
        report = verify_fee_notice(
            _offset_terms(basis),
            [_line(ItemCategory.FEE_OFFSET, "-100000", "OFF")],
        )
        item = report.items[0]
        assert item.reported_amount == D("100000.00")
        assert item.expected_amount == D("100000.00")
        assert item.variance == D("0.00")
        assert "negative" in item.explanation
        assert "credit" in item.explanation

    net = verify_fee_notice(
        _offset_terms("NET"),
        [
            _line(ItemCategory.MANAGEMENT_FEE, "400000", "FEE"),
            _line(ItemCategory.FEE_OFFSET, "-50000", "OFF"),
        ],
    )
    offset = next(item for item in net.items if item.category == ItemCategory.FEE_OFFSET)
    assert offset.reported_amount == D("50000.00")
    assert offset.expected_amount == D("100000.00")
    assert offset.variance == D("-50000.00")
    assert offset.reported_amount - offset.expected_amount == offset.variance
    assert "credit" in offset.explanation


# --- 15. An offset inside the net fee does not change the payable -------------


def test_offset_inside_a_correct_net_fee_does_not_change_the_payable():
    """Net fee line 400,000 is right. Offset line is 50,000 instead of 100,000.

    That offset is already inside the fee. The amount payable does not change.
    The disagreement size is 50,000.00. The summary must not call the total $0.00.
    """
    report = verify_fee_notice(
        _offset_terms("NET"),
        [
            _line(ItemCategory.MANAGEMENT_FEE, "400000", "FEE"),
            _line(ItemCategory.FEE_OFFSET, "50000", "OFF"),
        ],
    )
    summary = " ".join(report.executive_summary)
    assert "totaling $0.00" not in summary
    assert "already included in the fee" in summary
    assert "does not change the amount payable" in summary
    assert "$50,000.00" in summary
    assert report.total_material_variance == D("0.00")
    assert report.total_abs_material_variance == D("50000.00")


# --- 16. The summary sentence uses only checked lines -------------------------


def test_summary_reported_and_expected_use_only_checked_lines():
    """Two calls of 60,000,000 against one 100,000,000 commitment.

    The first call is not checked. The second still has 40,000,000.00 available.
    Reported 60,000,000 minus expected 40,000,000 is the 20,000,000.00 variance.
    The stored totals stay 120,000,000.00 reported and 40,000,000.00 expected.
    """
    report = verify_fee_notice(
        _terms(),
        [
            _line(ItemCategory.CAPITAL_CALL, "60000000", "C1", deal_id="CALL-A"),
            _line(ItemCategory.CAPITAL_CALL, "60000000", "C2", deal_id="CALL-B"),
        ],
    )
    summary = " ".join(report.executive_summary)
    assert "totaling $20,000,000.00" in summary
    assert "reported $60,000,000.00 vs. expected $40,000,000.00" in summary
    assert "$60,000,000.00 on 1 line(s) was not checked." in summary
    assert "120,000,000" not in summary
    assert report.total_reported == D("120000000.00")
    assert report.total_expected == D("40000000.00")



# --- 18. An older checksum is not called tampering ----------------------------


def test_an_older_checksum_does_not_suggest_tampering():
    """A checksum stored from the five totals does not cover each line.

    Say that the report has an older checksum and that it does not cover
    individual lines. Do not say the file was tampered with.
    """
    terms = _terms(day_count=DayCountConvention.QUARTERLY_1_4)
    report = verify_fee_notice(terms, [_line(ItemCategory.MANAGEMENT_FEE, "500000")])
    terms_payload = terms.model_dump(mode="json")
    payload = report.model_dump(mode="json")
    summary = payload.get("manifest_summary") or {}
    body = _manifest_body(
        run_id=str(payload["run_id"]),
        engine_version=str(summary.get("engine_version", __version__)),
        rule_version=str(terms_payload.get("lpa_version", "LPA-v1.0")),
        perspective=str(terms_payload.get("perspective", payload.get("perspective", ""))),
        input_file_hashes=summary.get("input_file_hashes") or {},
        term_sheet_sha256=canonical_sha256(terms_payload),
        output_summary_sha256=canonical_sha256(_legacy_summary(payload)),
    )
    payload["manifest_sha256"] = canonical_sha256(body)
    result = verify_report_manifest(terms_payload, payload)
    sentence = "This report has an older checksum. It does not cover individual lines."
    assert result["status"] == "OLDER_CHECKSUM"
    assert result["covers"] == sentence
    assert "tamper" not in f"{result['status']} {result['covers']}".lower()
