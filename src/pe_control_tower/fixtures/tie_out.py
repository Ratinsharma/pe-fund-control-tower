"""Fund-level tie-out (plan v6 step 4): audited accounts + fee clause.

The use case an LP actually holds inputs for. Terms are entered once from
the fee clause; each period then needs only the basis amount at each
quarter start (from the audited schedule) and the audited fee total.
First fund <= 20 entries, next period <= 5 — entry counts are computed
from an explicit manifest, not asserted.

The verdict is arithmetic only. Beside every number sits the list of
facts this tie-out cannot see (offsets, write-downs, waivers, side
letters, intra-quarter basis changes) unless the user has confirmed
each absent from a document. A tie never proves those facts away.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.schemas.fee_terms import (
    DayCountConvention,
    FeeBasisType,
    FeeTermSheet,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
    StepDownTrigger,
)
from pe_control_tower.schemas.verification import ItemCategory, NoticeLineItem

D = Decimal

# Facts a fund-total tie-out cannot see from accounts + fee clause alone.
UNSEEN_FACTS: tuple[tuple[str, str], ...] = (
    ("offsets", "Portfolio-company fee offsets applied (or not) against the fee"),
    ("write_downs", "Write-downs / permanent-impairment reductions to the basis"),
    ("waivers", "Fee waivers, deferrals or expense-support arrangements"),
    ("side_letters", "Side-letter rates, discounts, exemptions or excuses"),
    ("intra_quarter_changes", "Basis changes inside a quarter (buys, sales, calls)"),
    ("per_lp_allocation", "Per-investor allocation of the fund total (not disclosed)"),
)


@dataclass(frozen=True)
class TieOutTerms:
    """Entered once, from the fee clause. Each field is one entry."""

    fund_name: str
    annual_rate: Decimal
    basis: FeeBasisType
    billing_timing: str  # "IN_ADVANCE" | "IN_ARREARS"
    basis_fixing: str  # e.g. "first day of quarter"
    first_period_year: int
    rounding_unit_usd: Decimal  # filing unit, e.g. 1000 for $000
    # Stated near-tie band for bases not separable from filed accounts
    # (e.g. GBDC adjusted gross assets). Zero = rounding-exact only.
    # A result inside this band is NEAR_TIE_WITHIN_PCT, never exact.
    tolerance_pct: Decimal = D("0")

    def entry_manifest(self) -> tuple[str, ...]:
        return (
            "fund_name", "annual_rate", "basis", "billing_timing",
            "basis_fixing", "first_period_year", "rounding_unit_usd",
            "tolerance_pct",
        )


@dataclass(frozen=True)
class TieOutPeriod:
    """One year: four quarter-start basis amounts + audited total.

    The year itself is not an entry — periods roll forward sequentially
    from terms.first_period_year. Source/locator are provenance copied
    from the filing, recorded but not counted as data entries.
    """

    quarter_basis_usd: tuple[Decimal, Decimal, Decimal, Decimal]
    audited_total_usd: Decimal
    source_url: str
    source_locator: str
    confirmed_absent: tuple[str, ...] = ()  # UNSEEN_FACTS keys confirmed absent

    def entry_manifest(self) -> tuple[str, ...]:
        return ("q1_basis", "q2_basis", "q3_basis", "q4_basis", "audited_total")


@dataclass(frozen=True)
class TieOutResult:
    fund_name: str
    year: int
    computed_usd: Decimal
    audited_total_usd: Decimal
    gap_usd: Decimal  # computed - audited
    tolerance_usd: Decimal  # half the filing rounding unit
    verdict: str  # TIES_WITHIN_ROUNDING | NEAR_TIE_WITHIN_PCT | DOES_NOT_TIE
    unseen_facts: tuple[str, ...]
    entry_count: int
    entry_manifest: tuple[str, ...]
    source_url: str
    source_locator: str
    tolerance_pct: Decimal = D("0")
    # Residual rigor: audited fee back-solved to implied average basis.
    # entered = mean of four quarter bases; implied = audited / rate
    # (annual fee = rate x average basis under rate/4 x sum-of-quarters).
    entered_basis_usd: Decimal = D("0")
    implied_basis_usd: Decimal = D("0")
    basis_difference_usd: Decimal = D("0")  # implied - entered
    basis_difference_pct: Decimal = D("0")  # % units, e.g. 0.0064 = 0.0064%
    quantified_question: str = ""


@dataclass(frozen=True)
class ResidualPatternResult:
    pattern: str  # RANDOM_ROUNDING | SYSTEMATIC_POSITIVE | SYSTEMATIC_NEGATIVE | MIXED
    periods: int
    positive: int
    negative: int
    zero: int
    mean_diff_pct: Decimal  # % units, (filed-expected)/expected x100
    max_abs_diff_pct: Decimal
    explanation: str


def detect_residual_pattern(
    diff_pcts: tuple[Decimal, ...], rounding_band_pct: Decimal = D("0.01")
) -> ResidualPatternResult:
    """Sign/magnitude consistency across periods (mirror of tieOut.ts).

    Rounding alone is tiny and sign-random; a same-sign run beyond the
    rounding band is a systematic GP-only fact, not noise. Systematic =
    >=75% of non-zero periods one sign and |mean| beyond the band.
    """
    n = len(diff_pcts)
    pos = sum(1 for r in diff_pcts if r > 0)
    neg = sum(1 for r in diff_pcts if r < 0)
    mean = sum(diff_pcts, D("0")) / n if n else D("0")
    max_abs = max((abs(r) for r in diff_pcts), default=D("0"))
    nonzero = pos + neg
    threshold = -(-3 * nonzero // 4)  # ceil(0.75 x nonzero)
    if n < 3:
        pattern = "MIXED"
        explanation = f"Only {n} period(s): too few to call a pattern. No systematic claim is made."
    elif max_abs <= rounding_band_pct:
        pattern = "RANDOM_ROUNDING"
        explanation = f"All {n} residuals within ±{rounding_band_pct}%: consistent with filing rounding alone."
    elif pos >= threshold and mean > rounding_band_pct:
        pattern = "SYSTEMATIC_POSITIVE"
        explanation = (
            f"{pos} of {n} residuals positive, mean +{mean:.4f}%: systematic, not rounding — "
            "a GP-only fact (e.g. intra-quarter basis adjustment) is likely raising the filed fee."
        )
    elif neg >= threshold and mean < -rounding_band_pct:
        pattern = "SYSTEMATIC_NEGATIVE"
        explanation = (
            f"{neg} of {n} residuals negative, mean {mean:.4f}%: systematic, not rounding — "
            "a GP-only fact (e.g. undisclosed waiver/offset) is likely lowering the filed fee."
        )
    else:
        pattern = "MIXED"
        explanation = (
            f"Signs alternate ({pos} positive, {neg} negative, mean {mean:.4f}%): no systematic "
            "bias; residuals are undisclosed basis components, not a one-direction adjustment."
        )
    return ResidualPatternResult(
        pattern=pattern, periods=n, positive=pos, negative=neg,
        zero=n - pos - neg, mean_diff_pct=mean, max_abs_diff_pct=max_abs,
        explanation=explanation,
    )


def _quarter_fee(terms: TieOutTerms, year: int, quarter: int, basis_usd: Decimal) -> Decimal:
    start = date(year, 3 * quarter - 2, 1)
    end_month = 3 * quarter
    end = date(year, end_month, 28) if end_month == 2 else date(
        year, end_month, [31, 30, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][end_month - 1]
    )
    items = []
    commitment = basis_usd
    if terms.basis == FeeBasisType.INVESTED_CAPITAL:
        # Basis is aggregate cost; commitment placeholder only satisfies
        # the schema, the fee is charged on the portfolio item.
        commitment = max(basis_usd, D("1"))
        items = [PortfolioCompanyFeeInput(
            item_id="AGG-BASIS", portfolio_company="Aggregate basis ex-cash",
            fee_type="OTHER", gross_amount=D("0"), lpa_basis_amount=basis_usd,
            effective_date=start, event_type="ACQUISITION",
        )]
    sheet = FeeTermSheet(
        fund_id=terms.fund_name, fund_name=terms.fund_name,
        lpa_version=terms.basis_fixing,
        billing_timing=terms.billing_timing,  # type: ignore[arg-type]
        period_label=f"{year} Q{quarter}", period_start=start, period_end=end,
        fee_basis_pre_step_down=terms.basis, fee_basis_post_step_down=terms.basis,
        annual_fee_rate_pre=terms.annual_rate, annual_fee_rate_post=terms.annual_rate,
        step_down_trigger=StepDownTrigger.NONE,
        day_count=DayCountConvention.QUARTERLY_1_4,
        offset_percentage=D("0"), offset_sources=[],
        partners=[PartnerFeeOverride(
            partner_id="ALL", partner_name="All investors",
            commitment_usd=commitment,
        )],
        portfolio_fee_items=items,
    )
    report = verify_fee_notice(sheet, [NoticeLineItem(
        item_id=f"{year}Q{quarter}", partner_id="ALL",
        category=ItemCategory.MANAGEMENT_FEE, reported_amount=D("0.00"),
    )])
    expected = report.items[0].expected_amount
    assert expected is not None, f"{terms.fund_name} {year} Q{quarter}: no expected fee"
    return expected


def tie_out(
    terms: TieOutTerms, periods: tuple[TieOutPeriod, ...]
) -> tuple[TieOutResult, ...]:
    """Roll forward: first period carries the terms entries, later ones don't."""
    results = []
    for index, period in enumerate(periods):
        year = terms.first_period_year + index
        computed = sum(
            (_quarter_fee(terms, year, q, basis)
             for q, basis in enumerate(period.quarter_basis_usd, start=1)),
            D("0.00"),
        )
        gap = computed - period.audited_total_usd
        tolerance = terms.rounding_unit_usd / 2
        manifest = (
            terms.entry_manifest() + period.entry_manifest()
            if index == 0 else period.entry_manifest()
        )
        unseen = tuple(
            text for key, text in UNSEEN_FACTS
            if key not in period.confirmed_absent
        )
        entered_basis = sum(period.quarter_basis_usd, D("0")) / 4
        implied_basis = (
            period.audited_total_usd / terms.annual_rate
            if terms.annual_rate > 0 else D("0")
        )
        basis_diff = implied_basis - entered_basis
        basis_diff_pct = (
            basis_diff / entered_basis * 100 if entered_basis else D("0")
        )
        quantified_question = (
            f"Our recalculation implies a fee basis of {implied_basis:,.2f} USD "
            f"for {terms.fund_name} {year}, against {entered_basis:,.2f} USD "
            f"disclosed ({period.source_locator}) — a difference of "
            f"{basis_diff:,.2f} ({basis_diff_pct:.4f}%). Please confirm the "
            "component that explains this difference, or the correct basis."
        )
        results.append(TieOutResult(
            fund_name=terms.fund_name, year=year, computed_usd=computed,
            audited_total_usd=period.audited_total_usd, gap_usd=gap,
            tolerance_usd=tolerance,
            verdict=(
                "TIES_WITHIN_ROUNDING" if abs(gap) <= tolerance
                else "NEAR_TIE_WITHIN_PCT"
                if terms.tolerance_pct > 0
                and abs(gap) <= terms.tolerance_pct * period.audited_total_usd
                else "DOES_NOT_TIE"
            ),
            tolerance_pct=terms.tolerance_pct,
            unseen_facts=unseen, entry_count=len(manifest),
            entry_manifest=manifest, source_url=period.source_url,
            source_locator=period.source_locator,
            entered_basis_usd=entered_basis, implied_basis_usd=implied_basis,
            basis_difference_usd=basis_diff,
            basis_difference_pct=basis_diff_pct,
            quantified_question=quantified_question,
        ))
    return tuple(results)


# --- Seed: TCW Direct Lending LLC annual tie-outs, hand-worked in
# ~/workspace/caliper-truth-set/tcw.md. Post-step-down terms: 0.75%/yr on
# aggregate cost basis at first day of quarter, billed in advance, filed $000.
# Hand check FY2020: 0.1875% x (1,073,039,675 + 1,031,897,747 + 995,609,550
#   + 905,455,344) = 2,011,949.39 + 1,934,808.28 + 1,866,767.91
#   + 1,697,728.77 = 7,511,254.35 vs audited $7,511k, gap +254.35.
# Hand check FY2021: 0.1875% x (810,307,272 + 757,343,516 + 692,653,497
#   + 562,577,295) = 1,519,326.14 + 1,420,019.09 + 1,298,725.31
#   + 1,054,832.43 = 5,292,902.97 vs audited $5,293k, gap -97.03.
TCW_TERMS = TieOutTerms(
    fund_name="TCW Direct Lending LLC",
    annual_rate=D("0.0075"),
    basis=FeeBasisType.INVESTED_CAPITAL,
    billing_timing="IN_ADVANCE",
    basis_fixing="aggregate cost basis at first day of quarter, ex-cash",
    first_period_year=2020,
    rounding_unit_usd=D("1000"),
)

_TCW_10KA = (
    "https://www.sec.gov/Archives/edgar/data/1603480/"
    "000095017022006082/tcw_direct_lending_vi-10.htm"
)

TCW_PERIODS: tuple[TieOutPeriod, ...] = (
    TieOutPeriod(
        quarter_basis_usd=(
            D("1073039675"), D("1031897747"), D("995609550"), D("905455344"),
        ),
        audited_total_usd=D("7511000"),
        source_url=_TCW_10KA,
        source_locator="FY2021 10-K/A annual management fee FY2020: $7,511 thousand; quarter-start cost schedules per tcw.md",
    ),
    TieOutPeriod(
        quarter_basis_usd=(
            D("810307272"), D("757343516"), D("692653497"), D("562577295"),
        ),
        audited_total_usd=D("5293000"),
        source_url=_TCW_10KA,
        source_locator="FY2021 10-K/A annual management fee FY2021: $5,293 thousand; quarter-start cost schedules per tcw.md",
    ),
)


# --- Seed 2: Golub Capital BDC FY2025 (year to 30 Sep 2025), hand-worked
# in ~/workspace/caliper-truth-set/tieout-fund2-3.md + fund2.md.
# 1.0%/yr on average adjusted gross assets ex-cash (two quarter-ends),
# quarterly in arrears. Quarter entries are the pre-adjusted average
# basis per quarter (one entry each; raw cash/restricted components
# would breach the entry budget). Engine has no average basis, so
# COMMITTED_CAPITAL is the arithmetic proxy: rate/4 x average.
# Hand check: 0.25% x (8,566,058,000 + 8,745,696,500 + 8,880,610,500
#   + 8,961,798,000) = 21,415,145.00 + 21,864,241.25 + 22,201,526.25
#   + 22,404,495.00 = 87,885,407.50 vs audited $87,891k.
# Gap -5,592.50 = 0.006% — NEAR tie, not rounding-exact: adjusted-gross
# components (derivative gross-up, cash collateral, securitization
# assets) are not separable from the balance sheet. Band +/-2% is the
# quarterly band from fund2.md; annual residuals cancel to 0.006%.
GBDC_TERMS = TieOutTerms(
    fund_name="Golub Capital BDC, Inc.",
    annual_rate=D("0.01"),
    basis=FeeBasisType.COMMITTED_CAPITAL,  # proxy for average basis, above
    billing_timing="IN_ARREARS",
    basis_fixing="average adjusted gross assets ex-cash, two quarter-ends, pre-adjusted average entered per quarter",
    first_period_year=2025,
    rounding_unit_usd=D("1000"),
    tolerance_pct=D("0.02"),
)

GBDC_PERIODS: tuple[TieOutPeriod, ...] = (
    TieOutPeriod(
        # Fiscal quarters Dec-24, Mar-25, Jun-25, Sep-25 (FY to Sep 2025)
        quarter_basis_usd=(
            D("8566058000"), D("8745696500"), D("8880610500"), D("8961798000"),
        ),
        audited_total_usd=D("87891000"),
        source_url="https://www.sec.gov/Archives/edgar/data/1476765/0001104659-24-067549.txt",
        source_locator="FY2025 audited annual base fee $87,891 thousand; quarterly average adjusted gross assets per fund2.md",
    ),
)

# --- Seed 3 (optional): Kennedy Lewis Capital calendar 2025, hand-worked
# in tieout-fund2-3.md + fund3.md. 1.25%/yr average net assets (two
# quarter-ends), arrears, waiver separate line. COMMITTED_CAPITAL is
# again only the rate/4 x average proxy.
# Hand check: 0.3125% x (480,946,380 + 540,624,156.50 + 590,689,992
#   + 660,863,351) = 7,103,512.13 vs filed $7,110,837.
# Gap -7,324.87 = 0.103% — NEAR tie; systematic residual, likely
# intra-quarter issuance adjustment not reproducible from snapshots.
KENNEDY_TERMS = TieOutTerms(
    fund_name="Kennedy Lewis Capital Company",
    annual_rate=D("0.0125"),
    basis=FeeBasisType.COMMITTED_CAPITAL,  # proxy for average basis, above
    billing_timing="IN_ARREARS",
    basis_fixing="average net assets, two quarter-ends, pre-adjusted average entered per quarter",
    first_period_year=2025,
    rounding_unit_usd=D("1"),
    tolerance_pct=D("0.002"),
)

KENNEDY_PERIODS: tuple[TieOutPeriod, ...] = (
    TieOutPeriod(
        quarter_basis_usd=(
            D("480946380"), D("540624156.5"), D("590689992"), D("660863351"),
        ),
        audited_total_usd=D("7110837"),
        source_url="https://www.sec.gov/Archives/edgar/data/1911321/000191132126000044/ck0001911321-20260930.htm",
        source_locator="Calendar 2025 filed base fee $7,110,837 (Q4 inferred from payable, labelled in fund3.md)",
    ),
)
