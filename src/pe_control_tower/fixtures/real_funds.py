"""Published fee facts for one real fund: TCW Direct Lending LLC.

SEC CIK 1603480. The fund has no connection with Caliper. Figures are fund
totals from the 10-Ks below. There is no per-investor fee in those filings.
Amounts are Decimal. There is no float.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from pe_control_tower.schemas.fee_terms import (
    DayCountConvention,
    FeeBasisType,
    FeeTermSheet,
    PartnerFeeOverride,
    StepDownTrigger,
)

FUND_NAME = "TCW Direct Lending LLC"
CIK = "1603480"

# 0.375% a quarter, which is 1.5% a year, of aggregate commitments.
# Charged as if every commitment had been made on the initial closing.
ANNUAL_MANAGEMENT_FEE_RATE = Decimal("0.015")
INITIAL_CLOSING = date(2014, 9, 19)

# FY2014 Form 10-K. Commitments accepted by 31 December 2014, and units
# outstanding on the cover of the same filing, 27 March 2015.
SOURCE_FY2014_10K = (
    "https://www.sec.gov/Archives/edgar/data/1603480/000119312515109920/d898119d10k.htm"
)
UNIT_PRICE_USD = Decimal("100")
UNITS_ACCEPTED_BY_31_DEC_2014 = Decimal("8240510")
COMMITMENTS_31_DEC_2014_USD = UNITS_ACCEPTED_BY_31_DEC_2014 * UNIT_PRICE_USD
FINAL_UNITS = Decimal("20134698")
FINAL_COMMITMENTS_USD = FINAL_UNITS * UNIT_PRICE_USD

# FY2016 Form 10-K. Audited management fees, in thousands of dollars.
# 2015 included $5.0 million for the final placements back to the initial closing.
SOURCE_FY2016_10K = (
    "https://www.sec.gov/Archives/edgar/data/1603480/000119312517099148/d244615d10k.htm"
)
AUDITED_MANAGEMENT_FEE_THOUSANDS: dict[int, Decimal] = {
    2014: Decimal("3493"),
    2015: Decimal("35244"),
    2016: Decimal("30202"),
}
AUDITED_2015_INCLUDES = (
    "2015 management fees included $5.0 million for the final placements "
    "back to the initial closing"
)

# The 10-Ks give one fund total. They do not give a fee for each investor.
ALL_INVESTORS_ID = "ALL"
ALL_INVESTORS_NAME = "All investors"


def tcw_quarter_term_sheet(
    period_start: date,
    period_end: date,
    commitment_usd: Decimal,
    *,
    period_label: str,
    day_count: DayCountConvention = DayCountConvention.QUARTERLY_1_4,
    prior_period_true_up: Decimal = Decimal("0.00"),
) -> FeeTermSheet:
    """One quarter of the published TCW fee, on one aggregate partner.

    The fee basis is aggregate commitments. There is no offset. A late-close
    catch-up is not derived here; pass it in as ``prior_period_true_up`` when
    a quarter should include one.
    """
    return FeeTermSheet(
        fund_id=CIK,
        fund_name=FUND_NAME,
        lpa_version="FY2014-10-K management fee",
        period_label=period_label,
        period_start=period_start,
        period_end=period_end,
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.COMMITTED_CAPITAL,
        annual_fee_rate_pre=ANNUAL_MANAGEMENT_FEE_RATE,
        annual_fee_rate_post=ANNUAL_MANAGEMENT_FEE_RATE,
        step_down_trigger=StepDownTrigger.NONE,
        day_count=day_count,
        offset_percentage=Decimal("0"),
        offset_sources=[],
        prior_period_true_up=prior_period_true_up,
        initial_close_date=INITIAL_CLOSING,
        partners=[
            PartnerFeeOverride(
                partner_id=ALL_INVESTORS_ID,
                partner_name=ALL_INVESTORS_NAME,
                commitment_usd=commitment_usd,
            )
        ],
    )
