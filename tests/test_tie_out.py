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


def test_implied_basis_back_solve_gbdc_and_kennedy() -> None:
    # GBDC hand: entered avg = 35,154,163,000/4 = 8,788,540,750;
    # implied = 87,891,000 / 1.0% = 8,789,100,000; diff +559,250.
    (gbdc,) = tie_out(GBDC_TERMS, GBDC_PERIODS)
    assert gbdc.entered_basis_usd == D("8788540750")
    assert gbdc.implied_basis_usd == D("8789100000")
    assert gbdc.basis_difference_usd == D("559250")
    assert abs(gbdc.basis_difference_pct - D("0.006364")) < D("0.000001")
    assert "8,789,100,000.00" in gbdc.quantified_question
    assert "559,250.00" in gbdc.quantified_question
    # Kennedy hand: implied = 7,110,837 / 1.25% = 568,866,960;
    # entered avg = 2,273,123,879.5/4 = 568,280,969.875; diff +585,990.125.
    (kennedy,) = tie_out(KENNEDY_TERMS, KENNEDY_PERIODS)
    assert kennedy.implied_basis_usd == D("568866960")
    assert kennedy.entered_basis_usd == D("568280969.875")
    assert kennedy.basis_difference_usd == D("585990.125")


def test_residual_pattern_kennedy_systematic_gbdc_mixed() -> None:
    from pe_control_tower.fixtures.tie_out import detect_residual_pattern

    # fund3.md filed-expected %: 7/8 positive, mean +0.0565%.
    kennedy = detect_residual_pattern(tuple(map(D, (
        "0.073", "0.085", "0.099", "0.135", "0.092", "0.021", "0.006", "-0.059",
    ))))
    assert kennedy.pattern == "SYSTEMATIC_POSITIVE"
    assert kennedy.positive == 7 and kennedy.negative == 1
    assert kennedy.mean_diff_pct == D("0.0565")
    assert kennedy.max_abs_diff_pct == D("0.135")
    # fund2.md diff is expected-filed; negated to filed-expected.
    gbdc = detect_residual_pattern(tuple(map(D, (
        "0.43", "0.77", "-0.69", "-0.54", "0.49", "0.52", "-1.78", "-0.55", "0.37",
    ))))
    assert gbdc.pattern == "MIXED"
    assert gbdc.positive == 5 and gbdc.negative == 4
    rounding = detect_residual_pattern(tuple(map(D, ("0.004", "-0.007", "0.002"))))
    assert rounding.pattern == "RANDOM_ROUNDING"
    negative = detect_residual_pattern(tuple(map(D, ("-0.20", "-0.15", "-0.30", "0.01"))))
    assert negative.pattern == "SYSTEMATIC_NEGATIVE"
