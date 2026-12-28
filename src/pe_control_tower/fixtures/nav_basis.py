"""NAV fee basis mirror of packages/engine/src/navBasis.ts (step 7).

NAV is GP-valued and definition-dependent: unknown definition = no verdict.
Arithmetic only — valuation is never verified. Decimal only, no float.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal

D = Decimal

NAV_SPLIT_VERDICT = (
    "Arithmetic checked against the entered NAV definition. Valuation not "
    "verified — NAV is GP-valued; marks, lag and undisclosed adjustments "
    "are facts only the GP knows."
)

_DEFINITION_LABELS = (
    ("fee_timing", "pre-fee or post-fee NAV"),
    ("cash", "cash included or excluded"),
    ("leverage", "leverage gross-up included or excluded"),
    ("undrawn_commitments", "undrawn commitments added or not"),
    ("unrealised_gains", "unrealised gains included or excluded"),
    ("subscription_line_debt", "subscription-line debt included or excluded"),
)


@dataclass(frozen=True)
class NavDefinition:
    fee_timing: str = "UNKNOWN"  # PRE_FEE | POST_FEE | UNKNOWN
    cash: str = "UNKNOWN"  # INCLUDED | EXCLUDED | UNKNOWN
    leverage: str = "UNKNOWN"
    undrawn_commitments: str = "UNKNOWN"
    unrealised_gains: str = "UNKNOWN"
    subscription_line_debt: str = "UNKNOWN"


@dataclass(frozen=True)
class NavBasisInput:
    variant: str  # POINT_IN_TIME | AVERAGE_TWO_QUARTER_ENDS | LESSER_OF_NAV_COMMITMENTS | GREATER_OF_NAV_COMMITMENTS
    annual_rate: Decimal
    period_fraction: Decimal  # 0.25 quarter, 1 year
    nav_current: Decimal
    definition: NavDefinition
    scope: str = "UNKNOWN"  # FUND | LP | UNKNOWN
    vintage: str = "UNKNOWN"  # ESTIMATED | AUDITED | RESTATED | UNKNOWN
    nav_prior: Decimal | None = None
    commitments: Decimal | None = None
    lp_commitment: Decimal | None = None
    fund_commitments: Decimal | None = None
    valuation_lag_days: int | None = None
    true_up_expected: bool = False
    net_flows: Decimal | None = None
    fx_rate: Decimal | None = None


@dataclass(frozen=True)
class NavBasisResult:
    problems: tuple[str, ...] = ()
    warnings: tuple[str, ...] = ()
    assumptions: tuple[str, ...] = ()
    labels: tuple[str, ...] = ()
    basis: Decimal | None = None
    fee: Decimal | None = None
    flow_band: Decimal | None = None
    crossing_warning: str | None = None
    split_verdict: str = NAV_SPLIT_VERDICT


def compute_nav_basis(inp: NavBasisInput) -> NavBasisResult:
    problems: list[str] = []
    warnings: list[str] = []
    assumptions: list[str] = []
    labels: list[str] = []
    a = inp.annual_rate * inp.period_fraction
    for key, label in _DEFINITION_LABELS:
        if getattr(inp.definition, key) == "UNKNOWN":
            problems.append(
                f"NAV definition unknown: {label}. No verdict — each "
                "definition is a different basis."
            )
    if inp.scope == "UNKNOWN":
        problems.append(
            "NAV scope unknown: whole-fund NAV or this LP's capital-account "
            "NAV? No verdict (fund-vs-share)."
        )
    if inp.nav_current <= 0:
        problems.append("NAV must be above zero.")
    if a <= 0 or a >= 1:
        problems.append("Period rate must be between 0 and 100%.")
    raw_nav = inp.nav_current
    if inp.variant == "AVERAGE_TWO_QUARTER_ENDS":
        if inp.nav_prior is None or inp.nav_prior <= 0:
            problems.append(
                "Average of two quarter-ends needs the prior quarter-end NAV."
            )
        else:
            raw_nav = (inp.nav_current + inp.nav_prior) / 2
    cap = inp.variant in ("LESSER_OF_NAV_COMMITMENTS", "GREATER_OF_NAV_COMMITMENTS")
    if cap and (inp.commitments is None or inp.commitments <= 0):
        problems.append("Lesser/greater-of needs total commitments.")
    if (
        inp.scope == "LP"
        and inp.fund_commitments is not None
        and raw_nav > inp.fund_commitments
    ):
        problems.append(
            "LP NAV is above total fund commitments — this looks like "
            "whole-fund NAV entered as one LP's share. No verdict."
        )
    if (
        inp.scope == "LP"
        and inp.lp_commitment is not None
        and raw_nav > 2 * inp.lp_commitment
    ):
        warnings.append(
            "LP NAV is more than twice the LP commitment — confirm this is "
            "the LP share, not whole-fund NAV (gains can explain it, "
            "mix-up is likelier)."
        )
    if inp.vintage == "UNKNOWN":
        problems.append("NAV vintage unknown: estimated, audited or restated? No verdict.")
    else:
        extra = (
            " (supersedes earlier estimate; fee may have been billed on the estimate)"
            if inp.vintage == "RESTATED"
            else ""
        )
        labels.append(f"NAV vintage: {inp.vintage.lower()}{extra}.")
    if inp.valuation_lag_days:
        labels.append(
            f"Valuation lag: NAV as of {inp.valuation_lag_days} days before period end."
        )
        if inp.true_up_expected:
            labels.append(
                "True-up expected when final NAV lands — a later correction "
                "is not by itself a systematic bias."
            )
        else:
            warnings.append("Lagged NAV with no true-up stated — fee is charged on stale marks.")
    if inp.fx_rate is not None and inp.fx_rate <= 0:
        problems.append("FX rate must be above zero.")
    if problems:
        return NavBasisResult(
            problems=tuple(problems), warnings=tuple(warnings),
            labels=tuple(labels),
        )

    post = inp.definition.fee_timing == "POST_FEE"
    assumptions.append(
        "Entered NAV is post-fee; circularity solved exactly: "
        "basis = NAV/(1 - period rate)."
        if post
        else "Entered NAV is pre-fee; fee = period rate x basis, no circularity."
    )
    nav_branch_basis = raw_nav / (1 - a) if post else raw_nav
    basis = nav_branch_basis
    crossing_warning: str | None = None
    if cap:
        c = inp.commitments
        assert c is not None
        lesser = inp.variant == "LESSER_OF_NAV_COMMITMENTS"
        cap_implied_nav = c - a * c if post else c
        nav_branch_valid = nav_branch_basis <= c if lesser else nav_branch_basis >= c
        cap_branch_valid = raw_nav >= cap_implied_nav if lesser else raw_nav <= cap_implied_nav
        basis = nav_branch_basis if nav_branch_valid else c
        if not nav_branch_valid and not cap_branch_valid:
            warnings.append("Cap branch inconsistency — check NAV/commitments inputs.")
        if abs(raw_nav - c) <= c / 50:
            crossing_warning = (
                f"NAV is within 2% of commitments: the "
                f"{'lesser' if lesser else 'greater'}-of formula is near its "
                "crossing — a small NAV revision flips which basis applies."
            )
    fee = a * basis
    flow_band: Decimal | None = None
    if inp.net_flows:
        flow_band = a * abs(inp.net_flows)
        labels.append(
            "Evergreen flows in period: point/average NAV cannot reproduce "
            "flow-adjusted fee exactly; verdict band widened by flow amount "
            "x period rate."
        )
    if inp.fx_rate is not None:
        fee *= inp.fx_rate
        if flow_band is not None:
            flow_band *= inp.fx_rate
        assumptions.append(
            "Fee converted at the entered FX rate; spot vs period-average "
            "choice is the user's stated assumption."
        )
    return NavBasisResult(
        warnings=tuple(warnings), assumptions=tuple(assumptions),
        labels=tuple(labels), basis=basis, fee=fee, flow_band=flow_band,
        crossing_warning=crossing_warning,
    )
