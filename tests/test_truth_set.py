"""Data-driven SEC truth set (plan v6 step 3).

Exact ties are rounding-only. GBDC (adjusted gross assets not separable)
and Kennedy Lewis (NAV average, intra-quarter issuance adjustment) are
explained near-ties inside stated bands — never counted as exact.
Pass bar restated honestly: every case exact or explained near-tie inside
its band; exact-tie count/rate reported, not hidden. Hand-work expected
fees, never copy engine output.
"""

from pe_control_tower.fixtures.truth_set import TRUTH_CASES, evaluate_all, summary


def test_computed_matches_hand_expected() -> None:
    for result in evaluate_all():
        assert result.computed_usd == result.case.hand_expected_usd, result.case.id


def test_tcw_cases_tie_within_filing_rounding() -> None:
    tcw = [r for r in evaluate_all() if r.case.fund.startswith("TCW")]
    assert len(tcw) == 23  # 2014-2016 seed years + 20 quarters 2017-2021
    for result in tcw:
        assert result.ties, (
            f"{result.case.id}: computed {result.computed_usd} vs filed "
            f"{result.case.filed_fee_usd}, gap {result.gap_usd} beyond "
            f"rounding {result.case.rounding_tolerance_usd}"
        )


def test_near_ties_are_explained_and_not_exact() -> None:
    for result in evaluate_all():
        if result.case.fund.startswith("TCW"):
            continue
        assert not result.ties, result.case.id
        assert result.near_tie, result.case.id
        assert result.case.explanation, result.case.id
        assert result.case.tolerance_pct > 0, result.case.id


def test_summary_counts_and_bands() -> None:
    stats = summary(evaluate_all())
    assert stats["cases"] == 40
    assert stats["funds"] == 3
    assert stats["post_step_down"] == 17
    assert stats["tied"] == 23
    assert len(stats["near_ties"]) == 17
    assert stats["within_tolerance_rate"] == 1.0
    assert stats["unexplained_misses"] == []


def test_cases_carry_sources() -> None:
    for case in TRUTH_CASES:
        assert case.source_url.startswith("https://www.sec.gov/")
        assert case.source_locator
        assert case.sub_periods
