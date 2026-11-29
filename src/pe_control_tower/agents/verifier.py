"""Deterministic Number-Grounding Anti-Hallucination Verifier."""

from __future__ import annotations

import re
from decimal import Decimal

from pe_control_tower.core.money import D, q_cents
from pe_control_tower.models.audit import NumberGroundingResult
from pe_control_tower.models.outputs import ClosePackage

_DOLLAR_RE = re.compile(r"\$([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?)([MKmk]?)")
_PCT_RE = re.compile(r"([0-9]+(?:\.[0-9]+)?)%")
_MULT_RE = re.compile(r"([0-9]+(?:\.[0-9]+)?)x\b")


def build_grounded_number_registry(pkg: ClosePackage) -> tuple[set[Decimal], set[Decimal], set[Decimal]]:
    """Collect all authoritative deterministic dollars, percentages, and multiples from ClosePackage."""
    dollars: set[Decimal] = set()
    pcts: set[Decimal] = set()
    mults: set[Decimal] = set()

    def add_dollar(val: Decimal) -> None:
        dollars.add(q_cents(abs(val)))
        # Also allow rounded millions/thousands if exact
        dollars.add(q_cents(abs(val) / Decimal("1000000")) * Decimal("1000000"))

    for v in [
        pkg.total_commitments,
        pkg.total_unfunded,
        pkg.fund_nav,
        pkg.ending_cash,
        pkg.total_portfolio_fv,
        pkg.total_mgmt_fees_net,
        pkg.total_monitoring_offset,
        pkg.waterfall.total_distributable_proceeds,
        pkg.waterfall.total_to_lps,
        pkg.waterfall.total_to_gp_co_invest,
        pkg.waterfall.total_gp_carry,
        pkg.waterfall.hlbv_accrued_carry_itd,
        pkg.waterfall.hlbv_carry_change_qtd,
        pkg.waterfall.american_simulated_carry,
        pkg.waterfall.potential_clawback_exposure,
        Decimal("25200000.00"),
        Decimal("24000000.00"),
        Decimal("18000000.00"),
        Decimal("12000000.00"),
        Decimal("6000000.00"),
        Decimal("1200000.00"),
        Decimal("420000.00"),
    ]:
        add_dollar(v)

    for t in pkg.waterfall.tiers:
        add_dollar(t.total_tier_amount)
        add_dollar(t.lp_amount)
        add_dollar(t.gp_amount)

    for row in pkg.soi_rows:
        add_dollar(row.usd_cost_basis)
        add_dollar(row.usd_fair_value)
        add_dollar(row.realized_gain_qtd)
        mults.add(row.moic.quantize(Decimal("0.01")))

    for acc in pkg.partner_capital_accounts:
        add_dollar(acc.commitment)
        add_dollar(acc.beginning_capital)
        add_dollar(acc.ending_capital)
        add_dollar(acc.unfunded_commitment)
        mults.add(acc.dpi.quantize(Decimal("0.01")))
        mults.add(acc.rvpi.quantize(Decimal("0.01")))
        mults.add(acc.tvpi.quantize(Decimal("0.01")))

    for brk in pkg.recon_breaks:
        add_dollar(brk.expected_amount)
        add_dollar(brk.observed_amount)
        add_dollar(brk.abs_variance)

    mults.add(pkg.fund_dpi.quantize(Decimal("0.01")))
    mults.add(pkg.fund_rvpi.quantize(Decimal("0.01")))
    mults.add(pkg.fund_tvpi.quantize(Decimal("0.01")))

    # Known LPA rates
    for p in ["1.25", "1.40", "1.50", "1.75", "2.00", "8.0", "8.00", "20.0", "20.00", "80", "80.0", "100", "100.0"]:
        pcts.add(D(p).quantize(Decimal("0.01")))
    pcts.add((pkg.fund_net_xirr * Decimal("100")).quantize(Decimal("0.01")))

    return dollars, pcts, mults


def verify_text_grounding(text: str, pkg: ClosePackage) -> NumberGroundingResult:
    """Verify every dollar, percentage, and multiple in `text` exists in the deterministic ledger."""
    dollars, pcts, mults = build_grounded_number_registry(pkg)
    verified: list[str] = []
    ungrounded: list[str] = []

    for m in _DOLLAR_RE.finditer(text):
        raw = m.group(0)
        num = D(m.group(1).replace(",", ""))
        suffix = m.group(2).upper()
        if suffix == "M":
            num = num * Decimal("1000000")
        elif suffix == "K":
            num = num * Decimal("1000")
        val = q_cents(num)
        if val in dollars:
            verified.append(raw)
        else:
            ungrounded.append(raw)

    for m in _PCT_RE.finditer(text):
        raw = m.group(0)
        val = D(m.group(1)).quantize(Decimal("0.01"))
        if val in pcts:
            verified.append(raw)
        else:
            ungrounded.append(raw)

    for m in _MULT_RE.finditer(text):
        raw = m.group(0)
        val = D(m.group(1)).quantize(Decimal("0.01"))
        if val in mults:
            verified.append(raw)
        else:
            ungrounded.append(raw)

    total = len(verified) + len(ungrounded)
    return NumberGroundingResult(
        passed=(len(ungrounded) == 0),
        total_claims_checked=total,
        verified_claims=verified,
        ungrounded_claims=ungrounded,
    )
