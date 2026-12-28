"""Fund-level tie-out (plan v6 step 4).

Hand-worked TCW annual tie-outs (tcw.md): FY2020 computed 7,511,254.35
vs audited $7,511k; FY2021 computed 5,292,902.97 vs audited $5,293k.
Entry budget: first fund <= 20, next period <= 5. Unseen facts ride
beside every verdict; a tie never proves them away.
"""

from decimal import Decimal

from pe_control_tower.fixtures.tie_out import (
    GBDC_PERIODS,
    GBDC_TERMS,
    KENNEDY_PERIODS,
    KENNEDY_TERMS,
    TCW_PERIODS,
    TCW_TERMS,
    TieOutPeriod,
    tie_out,
)

D = Decimal


def test_tcw_annual_tie_outs_match_hand_worked() -> None:
    fy2020, fy2021 = tie_out(TCW_TERMS, TCW_PERIODS)
    assert fy2020.year == 2020 and fy2021.year == 2021  # roll-forward years
    assert fy2020.computed_usd == D("7511254.35")
    assert fy2020.gap_usd == D("254.35")
    assert fy2021.computed_usd == D("5292902.97")
    assert fy2021.gap_usd == D("-97.03")
    for result in (fy2020, fy2021):
        assert result.verdict == "TIES_WITHIN_ROUNDING"
        assert result.tolerance_usd == D("500")  # half the $000 unit
        assert result.source_url.startswith("https://www.sec.gov/")


def test_entry_budget_first_fund_and_next_period() -> None:
    fy2020, fy2021 = tie_out(TCW_TERMS, TCW_PERIODS)
    assert fy2020.entry_count == 13  # 8 terms + 4 basis + audited total
    assert fy2020.entry_count <= 20
    assert fy2021.entry_count == 5  # 4 basis + audited total only
    assert len(fy2020.entry_manifest) == fy2020.entry_count
    assert len(fy2021.entry_manifest) == fy2021.entry_count


def test_unseen_facts_listed_beside_verdict() -> None:
    (result,) = tie_out(TCW_TERMS, TCW_PERIODS[:1])
    joined = " ".join(result.unseen_facts).lower()
    for needle in ("offset", "write-down", "waiver", "side-letter"):
        assert needle in joined


def test_confirmed_absent_removes_only_that_fact() -> None:
    period = TieOutPeriod(
        quarter_basis_usd=TCW_PERIODS[0].quarter_basis_usd,
        audited_total_usd=TCW_PERIODS[0].audited_total_usd,
        source_url=TCW_PERIODS[0].source_url,
        source_locator=TCW_PERIODS[0].source_locator,
        confirmed_absent=("waivers",),
    )
    (result,) = tie_out(TCW_TERMS, (period,))
    assert not any("waiver" in fact.lower() for fact in result.unseen_facts)
    assert any("offset" in fact.lower() for fact in result.unseen_facts)


def test_wrong_audited_total_does_not_tie() -> None:
    period = TieOutPeriod(
        quarter_basis_usd=TCW_PERIODS[0].quarter_basis_usd,
        audited_total_usd=D("7000000"),  # $511k below computed
        source_url=TCW_PERIODS[0].source_url,
        source_locator="synthetic wrong total",
    )
    (result,) = tie_out(TCW_TERMS, (period,))
    assert result.verdict == "DOES_NOT_TIE"
    assert result.gap_usd == D("511254.35")


def test_gbdc_fy2025_annual_near_tie_not_exact() -> None:
    # Hand-worked (tieout-fund2-3.md): expected $87,885,407.50 vs
    # audited $87,891k; gap -5,592.50 = 0.006%, outside $500 rounding
    # tolerance, inside stated +/-2% band. Never called exact.
    (result,) = tie_out(GBDC_TERMS, GBDC_PERIODS)
    assert result.computed_usd == D("87885407.50")
    assert result.gap_usd == D("-5592.50")
    assert abs(result.gap_usd) > result.tolerance_usd
    assert result.verdict == "NEAR_TIE_WITHIN_PCT"
    assert result.tolerance_pct == D("0.02")
    assert result.entry_count <= 20
    assert result.source_url.startswith("https://www.sec.gov/")
    joined = " ".join(result.unseen_facts).lower()
    assert "offset" in joined and "inside a quarter" in joined


def test_kennedy_2025_annual_near_tie_not_exact() -> None:
    (result,) = tie_out(KENNEDY_TERMS, KENNEDY_PERIODS)
    assert result.computed_usd == D("7103512.13")
    assert result.gap_usd == D("-7324.87")
    assert result.verdict == "NEAR_TIE_WITHIN_PCT"
    assert result.entry_count <= 20


def test_step4_pass_bar_two_funds_tied() -> None:
    # Plan v6 step 4: 2 funds tied to audited totals. TCW exact,
    # GBDC near-tie within stated band; neither overclaimed.
    tcw = tie_out(TCW_TERMS, TCW_PERIODS)
    gbdc = tie_out(GBDC_TERMS, GBDC_PERIODS)
    assert all(r.verdict == "TIES_WITHIN_ROUNDING" for r in tcw)
    assert gbdc[0].verdict == "NEAR_TIE_WITHIN_PCT"
    assert tcw[0].entry_count <= 20 and tcw[1].entry_count <= 5
