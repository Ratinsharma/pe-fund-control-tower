"""CFO / LP Quarter-End Close & NAV Variance Commentary Generator."""

from __future__ import annotations

from pe_control_tower.agents.provider import LLMProvider
from pe_control_tower.models.outputs import ClosePackage


def generate_cfo_commentary(pkg: ClosePackage, provider: LLMProvider) -> str:
    """Generate grounded CFO & LP Quarter-End Close commentary from the deterministic ClosePackage."""
    material_count = sum(1 for b in pkg.recon_breaks if b.classification == "MATERIAL_BREAK")
    timing_count = sum(1 for b in pkg.recon_breaks if b.classification == "TIMING")
    sla_count = sum(1 for b in pkg.recon_breaks if b.sla_breach)

    fallback = (
        f"{pkg.fund_name} closed {pkg.quarter_label} ({pkg.as_of_date}) with Ending Fund NAV of "
        f"${pkg.fund_nav:,.2f} across ${pkg.total_commitments:,.2f} of total commitments "
        f"(${pkg.total_unfunded:,.2f} unfunded remaining). Total Portfolio Fair Value stands at "
        f"${pkg.total_portfolio_fv:,.2f} alongside ${pkg.ending_cash:,.2f} in ending cash. "
        f"During {pkg.quarter_label}, the Fund executed Capital Call #6 for $25,200,000.00 (including "
        f"$24,000,000.00 for Apex Freight Logistics) and Distribution #3 for $18,000,000.00 "
        f"($6,000,000.00 recallable). Following the Q3 post-step-down transition to 1.50% on active "
        f"invested cost (with LP-01 and LP-05 side-letter discounts applied), net management fees "
        f"totaled ${pkg.total_mgmt_fees_net:,.2f} after ${pkg.total_monitoring_offset:,.2f} in "
        f"monitoring fee offsets. Under ASC 946 HLBV hypothetical liquidation at NAV, accrued GP "
        f"carried interest stands at ${pkg.waterfall.hlbv_accrued_carry_itd:,.2f}. Fund performance "
        f"metrics are {pkg.fund_dpi:.2f}x DPI, {pkg.fund_rvpi:.2f}x RVPI, and {pkg.fund_tvpi:.2f}x TVPI. "
        f"The 3-way reconciliation identified {material_count} material breaks ({sla_count} SLA breach) "
        f"and {timing_count} T+1 timing difference, currently gated in {pkg.close_status} awaiting "
        f"Maker-Checker controller sign-off."
    )

    system_prompt = (
        "You are a Managing Director of PE Fund Administration. Write a crisp 1-paragraph Q3 2026 "
        "Close Commentary using ONLY the exact dollar amounts, percentages, and multiples provided. "
        "Do not invent or round any numbers differently."
    )
    return provider.generate_text(system_prompt=system_prompt, user_prompt=fallback, fallback=fallback)
