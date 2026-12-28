"""NAV basis mirror tests. Hand-worked; Kennedy data from fund3.md."""

from decimal import Decimal

from pe_control_tower.fixtures.nav_basis import (
    NavBasisInput,
    NavDefinition,
    compute_nav_basis,
)
from pe_control_tower.fixtures.tie_out import detect_residual_pattern

D = Decimal
KNOWN = NavDefinition(
    fee_timing="PRE_FEE", cash="INCLUDED", leverage="EXCLUDED",
    undrawn_commitments="EXCLUDED", unrealised_gains="INCLUDED",
    subscription_line_debt="EXCLUDED",
)


def _inp(**kw):
    base = dict(
        variant="POINT_IN_TIME", annual_rate=D("0.0125"),
        period_fraction=D("0.25"), nav_current=D("800000000"),
        definition=KNOWN, scope="FUND", vintage="AUDITED",
    )
    base.update(kw)
    return NavBasisInput(**base)


def test_point_and_post_fee_circularity() -> None:
    # 800m x 1.25%/4 = 2,500,000. Post-fee NAV 797.5m: basis 797.5m/0.996875=800m.
    assert compute_nav_basis(_inp()).fee == D("2500000.00")
    post = compute_nav_basis(_inp(
        nav_current=D("797500000"),
        definition=NavDefinition(**{**KNOWN.__dict__, "fee_timing": "POST_FEE"}),
    ))
    assert post.basis == D("800000000")
    assert post.fee == D("2500000.00")


def test_lesser_greater_and_crossing() -> None:
    lesser = compute_nav_basis(_inp(
        variant="LESSER_OF_NAV_COMMITMENTS", commitments=D("600000000")))
    assert lesser.fee == D("1875000.00")  # 600m x 0.3125%
    greater = compute_nav_basis(_inp(
        variant="GREATER_OF_NAV_COMMITMENTS", nav_current=D("400000000"),
        commitments=D("600000000")))
    assert greater.fee == D("1875000.00")
    near = compute_nav_basis(_inp(
        variant="LESSER_OF_NAV_COMMITMENTS", nav_current=D("605000000"),
        commitments=D("600000000"), net_flows=D("40000000")))
    assert near.crossing_warning and "crossing" in near.crossing_warning
    assert near.flow_band == D("125000.00")  # 0.3125% x 40m


def test_unknown_definition_scope_vintage_no_verdict() -> None:
    for kw in (
        {"definition": NavDefinition(**{**KNOWN.__dict__, "cash": "UNKNOWN"})},
        {"scope": "UNKNOWN"},
        {"vintage": "UNKNOWN"},
    ):
        r = compute_nav_basis(_inp(**kw))
        assert r.fee is None and r.problems


def test_lp_scope_guard() -> None:
    r = compute_nav_basis(_inp(
        scope="LP", fund_commitments=D("600000000"),
        lp_commitment=D("10000000")))
    assert r.fee is None
    assert "whole-fund" in " ".join(r.problems)


def test_kennedy_8q_average_nav_near_tie_systematic() -> None:
    # fund3.md: expected = 0.3125% x avg(prior,current QE net assets).
    quarters = [
        ("221615920", "236772553", "716752"),
        ("447065753", "514827007", "1504233"),
        ("514827007", "566421306", "1691116"),
        ("566421306", "614958678", "1848394"),
        ("614958678", "706768024", "2067094"),  # filed inferred, labelled in fund3.md
        ("706768024", "744822375", "2268585"),
        ("744822375", "750063594", "2335901"),
        ("750063594", "766311554", "2367934"),
    ]
    diff_pcts = []
    for prior, current, filed in quarters:
        r = compute_nav_basis(_inp(
            variant="AVERAGE_TWO_QUARTER_ENDS",
            nav_prior=D(prior), nav_current=D(current)))
        assert r.fee is not None and r.problems == ()
        diff = D(filed) - r.fee
        assert abs(diff) / D(filed) < D("0.0014")  # 8/8 within 0.14%, near-tie
        assert diff != 0  # 0/8 cent-exact
        diff_pcts.append(diff / r.fee * 100)
    pattern = detect_residual_pattern(tuple(diff_pcts))
    assert pattern.pattern == "SYSTEMATIC_POSITIVE"
    assert pattern.positive == 7
