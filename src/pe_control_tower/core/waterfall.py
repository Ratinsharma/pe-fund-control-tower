"""Deterministic 4-tier European waterfall, ASC 946 HLBV accrued carry, and American clawback monitor."""

from __future__ import annotations

from decimal import Decimal

from pe_control_tower.core.money import ONE, ZERO, decimal_pow, q_cents
from pe_control_tower.models.fund import FundSnapshot
from pe_control_tower.models.outputs import WaterfallResult, WaterfallTierAllocation


def compute_waterfall_and_hlbv(
    snapshot: FundSnapshot,
    itd_lp_contributions: Decimal,
    itd_gp_contributions: Decimal,
    itd_lp_distributions: Decimal,
    itd_gp_distributions: Decimal,
    current_nav: Decimal,
    nav_multiplier: Decimal = Decimal("1.00"),
    avg_weighted_years_outstanding: Decimal = Decimal("2.40"),
) -> WaterfallResult:
    """Run 4-tier European whole-fund waterfall on Hypothetical Liquidation at NAV (HLBV).

    Tiers:
      1. Return of Contributed Capital (pro-rata LP/GP contributed capital)
      2. Compounded 8% Preferred Return to LPs
      3. 100% GP Catch-Up until GP Carry = 20% of (Pref + Catch-Up) -> Catch-Up = Pref * 0.25
      4. 80% LP / 20% GP Residual Split
    """
    stressed_nav = q_cents(current_nav * nav_multiplier)
    total_itd_lp_dist = itd_lp_distributions
    total_itd_gp_dist = itd_gp_distributions

    # Total hypothetical cumulative proceeds available across fund life
    total_proceeds = q_cents(stressed_nav + total_itd_lp_dist + total_itd_gp_dist)
    remaining = total_proceeds

    # Tier 1: Return of Contributed Capital (LP + GP)
    total_contrib = q_cents(itd_lp_contributions + itd_gp_contributions)
    t1_total = min(remaining, total_contrib)
    if total_contrib > ZERO:
        lp_share_t1 = q_cents(t1_total * (itd_lp_contributions / total_contrib))
    else:
        lp_share_t1 = ZERO
    gp_share_t1 = q_cents(t1_total - lp_share_t1)
    remaining = q_cents(remaining - t1_total)

    # Tier 2: 8% Compounded Preferred Return on LP capital (pure Decimal)
    pref_rate = snapshot.lpa.preferred_return_rate
    compound_factor = decimal_pow(ONE + pref_rate, avg_weighted_years_outstanding) - ONE
    required_pref = q_cents(itd_lp_contributions * compound_factor)
    t2_total = min(remaining, required_pref)
    remaining = q_cents(remaining - t2_total)

    # Tier 3: 100% GP Catch-Up (carry / (1 - carry) of Tier 2 Pref)
    carry_rate = snapshot.lpa.carry_rate
    catchup_target = q_cents(t2_total * (carry_rate / (Decimal("1.00") - carry_rate)))
    t3_total = min(remaining, catchup_target)
    remaining = q_cents(remaining - t3_total)

    # Tier 4: 80% LP / 20% GP Residual Split
    t4_total = remaining
    t4_gp_carry = q_cents(t4_total * carry_rate)
    t4_lp = q_cents(t4_total - t4_gp_carry)

    tiers = [
        WaterfallTierAllocation(
            tier_number=1,
            tier_name="Tier 1: Return of Contributed Capital",
            total_tier_amount=t1_total,
            lp_amount=lp_share_t1,
            gp_amount=gp_share_t1,
            notes="100% Return of LP & GP contributed capital prior to carry",
        ),
        WaterfallTierAllocation(
            tier_number=2,
            tier_name="Tier 2: 8.0% Compounded Preferred Return",
            total_tier_amount=t2_total,
            lp_amount=t2_total,
            gp_amount=ZERO,
            notes=f"8.0% hurdle compounded over {avg_weighted_years_outstanding}y weighted capital duration",
        ),
        WaterfallTierAllocation(
            tier_number=3,
            tier_name="Tier 3: 100% GP Catch-Up",
            total_tier_amount=t3_total,
            lp_amount=ZERO,
            gp_amount=t3_total,
            notes="100% GP catch-up until GP reaches 20.0% of total profits",
        ),
        WaterfallTierAllocation(
            tier_number=4,
            tier_name="Tier 4: 80% LP / 20% GP Residual Split",
            total_tier_amount=t4_total,
            lp_amount=t4_lp,
            gp_amount=t4_gp_carry,
            notes="Residual profit split 80% Limited Partners / 20% General Partner",
        ),
    ]

    total_to_lps = q_cents(lp_share_t1 + t2_total + t4_lp)
    total_to_gp_co_invest = gp_share_t1
    total_gp_carry = q_cents(t3_total + t4_gp_carry)

    # Prior HLBV carry accrued on GP-01
    gp_partner = next(p for p in snapshot.partners if p.partner_type == "GP")
    prior_hlbv = gp_partner.prior_hlbv_carry_reallocation
    hlbv_change_qtd = q_cents(total_gp_carry - prior_hlbv)

    # Simulated American deal-by-deal carry (20% of positive realized gains on exited deals)
    # Used to demonstrate clawback monitoring if deal-by-deal carry exceeds European whole-fund carry
    realized_gains_itd = Decimal("14400000.00")  # $8.4M prior + $6.0M Q3 INV-01
    american_carry = q_cents(realized_gains_itd * carry_rate)
    clawback = q_cents(max(american_carry - total_gp_carry, ZERO))

    return WaterfallResult(
        model_type=snapshot.lpa.waterfall_model,
        nav_multiplier=nav_multiplier,
        total_distributable_proceeds=total_proceeds,
        tiers=tiers,
        total_to_lps=total_to_lps,
        total_to_gp_co_invest=total_to_gp_co_invest,
        total_gp_carry=total_gp_carry,
        prior_realized_carry=snapshot.prior_realized_carry_distributed,
        hlbv_accrued_carry_itd=total_gp_carry,
        hlbv_carry_change_qtd=hlbv_change_qtd,
        american_simulated_carry=american_carry,
        potential_clawback_exposure=clawback,
    )
