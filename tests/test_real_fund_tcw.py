"""TCW Direct Lending LLC against the audited management fees.

Each expected cent is worked in the docstring. Do not replace one with the
engine's output. The other day counts are here to show they do not land on
the audited figures.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.fixtures.real_funds import (
    ALL_INVESTORS_ID,
    AUDITED_MANAGEMENT_FEE_THOUSANDS,
    COMMITMENTS_31_DEC_2014_USD,
    FINAL_COMMITMENTS_USD,
    tcw_quarter_term_sheet,
)
from pe_control_tower.schemas.fee_terms import DayCountConvention
from pe_control_tower.schemas.verification import ItemCategory, NoticeLineItem

D = Decimal
WITHIN = D("500")

# Hand results under the quarterly convention. See the year docstrings.
STUB_2014 = D("403068.42")
Q4_2014 = D("3090191.25")
YEAR_2014 = D("3493259.67")
QUARTER_ON_FINAL = D("7550511.75")
STUB_2014_ON_FINAL = D("984849.36")
YEAR_2014_ON_FINAL = D("8535361.11")
CATCH_UP = D("5042101.44")
Q1_2015 = D("12592613.19")
YEAR_2015 = D("35244148.44")
YEAR_2016 = D("30202047.00")


def _audited_usd(year: int) -> D:
    """10-K figure is in thousands of dollars."""
    return AUDITED_MANAGEMENT_FEE_THOUSANDS[year] * D("1000")


def _calendar(year: int) -> list[tuple[date, date, str]]:
    if year == 2014:
        # Stub is 19 Sep through 30 Sep: 12 days of the 92-day third quarter.
        return [
            (date(2014, 9, 19), date(2014, 9, 30), "2014 stub"),
            (date(2014, 10, 1), date(2014, 12, 31), "2014 Q4"),
        ]
    ends = (date(year, 3, 31), date(year, 6, 30), date(year, 9, 30), date(year, 12, 31))
    starts = (date(year, 1, 1), date(year, 4, 1), date(year, 7, 1), date(year, 10, 1))
    return [(start, end, f"{year} Q{index}") for index, (start, end) in enumerate(zip(starts, ends), start=1)]


def _quarter_fee(
    start: date,
    end: date,
    label: str,
    commitment: D,
    *,
    day_count: DayCountConvention = DayCountConvention.QUARTERLY_1_4,
    prior_period_true_up: D = D("0.00"),
) -> D:
    terms = tcw_quarter_term_sheet(
        start,
        end,
        commitment,
        period_label=label,
        day_count=day_count,
        prior_period_true_up=prior_period_true_up,
    )
    report = verify_fee_notice(
        terms,
        [
            NoticeLineItem(
                item_id=label,
                partner_id=ALL_INVESTORS_ID,
                category=ItemCategory.MANAGEMENT_FEE,
                reported_amount=D("0.00"),
            )
        ],
    )
    assert len(report.items) == 1
    expected = report.items[0].expected_amount
    assert expected is not None
    return expected


def _year_fees(
    year: int,
    commitment: D,
    *,
    day_count: DayCountConvention = DayCountConvention.QUARTERLY_1_4,
    first_quarter_true_up: D = D("0.00"),
) -> list[D]:
    fees: list[D] = []
    for index, (start, end, label) in enumerate(_calendar(year)):
        true_up = first_quarter_true_up if index == 0 else D("0.00")
        fees.append(
            _quarter_fee(
                start,
                end,
                label,
                commitment,
                day_count=day_count,
                prior_period_true_up=true_up,
            )
        )
    return fees


def test_tcw_2014_management_fee() -> None:
    """Commitments accepted by 31 Dec 2014: 824,051,000.

    Quarterly rate 0.375% = 0.00375.
    Full quarter: 824,051,000 × 0.00375 = 3,090,191.25.
    Stub 12/92 of that quarter: 3,090,191.25 × 12/92 = 403,068.4239…,
    which rounds to 403,068.42.
    Year: 3,090,191.25 + 403,068.42 = 3,493,259.67.
    Audited 3,493 thousand = 3,493,000. Gap 259.67, within 500.
    """
    stub, fourth = _year_fees(2014, COMMITMENTS_31_DEC_2014_USD)
    assert stub == STUB_2014
    assert fourth == Q4_2014
    total = stub + fourth
    assert total == YEAR_2014
    assert abs(total - _audited_usd(2014)) <= WITHIN


def test_tcw_2015_management_fee() -> None:
    """Final commitments 2,013,469,800. Full quarter: × 0.00375 = 7,550,511.75.

    Catch-up entered on the first quarter, from the 2014 hand difference:
    5,042,101.44. First quarter: 7,550,511.75 + 5,042,101.44 = 12,592,613.19.
    Year: 12,592,613.19 + 3 × 7,550,511.75 = 35,244,148.44.
    Audited 35,244 thousand = 35,244,000. Gap 148.44, within 500.
    """
    quarters = _year_fees(2015, FINAL_COMMITMENTS_USD, first_quarter_true_up=CATCH_UP)
    assert quarters[0] == Q1_2015
    assert quarters[1:] == [QUARTER_ON_FINAL, QUARTER_ON_FINAL, QUARTER_ON_FINAL]
    total = sum(quarters, D("0.00"))
    assert total == YEAR_2015
    assert abs(total - _audited_usd(2015)) <= WITHIN


def test_tcw_2016_management_fee() -> None:
    """Four full quarters on final commitments. No catch-up.

    4 × 7,550,511.75 = 30,202,047.00.
    Audited 30,202 thousand = 30,202,000. Gap 47.00, within 500.
    """
    quarters = _year_fees(2016, FINAL_COMMITMENTS_USD)
    assert quarters == [QUARTER_ON_FINAL, QUARTER_ON_FINAL, QUARTER_ON_FINAL, QUARTER_ON_FINAL]
    total = sum(quarters, D("0.00"))
    assert total == YEAR_2016
    assert abs(total - _audited_usd(2016)) <= WITHIN


def test_tcw_catch_up_is_the_difference_of_two_runs() -> None:
    """Same 2014 dates, two commitment levels. The engine does not build the catch-up.

    On 824,051,000: 3,090,191.25 + 403,068.42 = 3,493,259.67.
    On 2,013,469,800: 7,550,511.75 + 984,849.36 = 8,535,361.11.
    Stub on the final amount: 7,550,511.75 × 12/92 = 984,849.3587… → 984,849.36.
    Catch-up: 8,535,361.11 − 3,493,259.67 = 5,042,101.44.
    That difference is passed into Q1 2015 as prior_period_true_up.
    Q1: 7,550,511.75 + 5,042,101.44 = 12,592,613.19.
    """
    charged_parts = _year_fees(2014, COMMITMENTS_31_DEC_2014_USD)
    final_parts = _year_fees(2014, FINAL_COMMITMENTS_USD)
    assert charged_parts == [STUB_2014, Q4_2014]
    assert final_parts == [STUB_2014_ON_FINAL, QUARTER_ON_FINAL]
    charged = sum(charged_parts, D("0.00"))
    as_if_final = sum(final_parts, D("0.00"))
    assert charged == YEAR_2014
    assert as_if_final == YEAR_2014_ON_FINAL
    catch_up = as_if_final - charged
    assert catch_up == CATCH_UP
    start, end, label = _calendar(2015)[0]
    first_quarter = _quarter_fee(
        start,
        end,
        label,
        FINAL_COMMITMENTS_USD,
        prior_period_true_up=catch_up,
    )
    assert first_quarter == Q1_2015


def test_other_day_counts_miss_the_audited_totals() -> None:
    """Same quarters and the same commitments. Catch-up uses that same day count.

    2014 is 824,051,000 from 19 Sep. Annual fee at 1.5% is 12,360,765.
    ACT/365 and ACT/ACT (2014 is not a leap year):
      12,360,765 × 12/365 = 406,381.315… → 406,381.32
      12,360,765 × 92/365 = 3,115,590.082… → 3,115,590.08
      Total 3,521,971.40. Audited 3,493,000. Gap 28,971.40.
    ACT/360:
      12,360,765 × 12/360 = 412,025.50
      12,360,765 × 92/360 = 3,158,862.166… → 3,158,862.17
      Total 3,570,887.67. Gap 77,887.67.
    30/360: the stub is 12 days and the fourth quarter is 90/360, so a full quarter.
      412,025.50 + 3,090,191.25 = 3,502,216.75. Gap 9,216.75.

    Catch-up is 2014 on 2,013,469,800 less 2014 on 824,051,000.
    Annual fee on the final amount is 30,202,047.
    ACT/365 and ACT/ACT:
      30,202,047 × 12/365 = 992,944.010… → 992,944.01
      30,202,047 × 92/365 = 7,612,570.750… → 7,612,570.75
      Total 8,605,514.76. Catch-up 8,605,514.76 − 3,521,971.40 = 5,083,543.36.
    ACT/360:
      30,202,047 × 12/360 = 1,006,734.90
      30,202,047 × 92/360 = 7,718,300.90
      Total 8,725,035.80. Catch-up 8,725,035.80 − 3,570,887.67 = 5,154,148.13.
    30/360: stub 12/360 and fourth quarter 90/360.
      1,006,734.90 + 7,550,511.75 = 8,557,246.65.
      Catch-up 8,557,246.65 − 3,502,216.75 = 5,055,029.90.

    2015 is four quarters on 2,013,469,800 plus that catch-up on Q1.
    ACT/365 and ACT/ACT: four quarters are 30,202,047.00.
      30,202,047.00 + 5,083,543.36 = 35,285,590.36. Gap 41,590.36.
    ACT/360: 90/360, 91/360, 92/360, 92/360 of 30,202,047
      = 7,550,511.75 + 7,634,406.33 + 7,718,300.90 + 7,718,300.90
      = 30,621,519.88.
      30,621,519.88 + 5,154,148.13 = 35,775,668.01. Gap 531,668.01.
    30/360 full quarters are 90/360, so 30,202,047.00.
      30,202,047.00 + 5,055,029.90 = 35,257,076.90. Gap 13,076.90.
    Each 2015 total is more than 500 from the audited 35,244,000.
    """
    expected = {
        DayCountConvention.ACT_365: (D("3521971.40"), D("35285590.36")),
        DayCountConvention.ACT_ACT: (D("3521971.40"), D("35285590.36")),
        DayCountConvention.ACT_360: (D("3570887.67"), D("35775668.01")),
        DayCountConvention.THIRTY_360: (D("3502216.75"), D("35257076.90")),
    }
    for convention, (year_2014, year_2015) in expected.items():
        charged_2014 = sum(_year_fees(2014, COMMITMENTS_31_DEC_2014_USD, day_count=convention), D("0.00"))
        final_2014 = sum(_year_fees(2014, FINAL_COMMITMENTS_USD, day_count=convention), D("0.00"))
        catch_up = final_2014 - charged_2014
        fee_2015 = sum(
            _year_fees(
                2015,
                FINAL_COMMITMENTS_USD,
                day_count=convention,
                first_quarter_true_up=catch_up,
            ),
            D("0.00"),
        )
        assert charged_2014 == year_2014
        assert fee_2015 == year_2015
        assert abs(charged_2014 - _audited_usd(2014)) > WITHIN
        assert abs(fee_2015 - _audited_usd(2015)) > WITHIN
