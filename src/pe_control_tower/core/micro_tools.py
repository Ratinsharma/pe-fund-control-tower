"""Free SEO-hook micro-tools: ILPA v1->v2 Validator & Subsequent-Close Equalization Calculator."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

from pe_control_tower.core.money import ZERO, D, largest_remainder_allocate, q_cents


def validate_ilpa_v1_to_v2(headers: list[str]) -> dict[str, Any]:
    """Check whether an ILPA export includes mandatory Q1 2026 ILPA v2.0 fee/offset columns."""
    norm = {h.strip().lower() for h in headers}
    required_v2 = {
        "partner_id",
        "gross_management_fee",
        "fee_offset_applied",
        "net_management_fee",
        "offset_carryforward_end",
        "deferred_fee_interest_offset",
    }
    missing = sorted(required_v2 - norm)
    return {
        "is_ilpa_v2_compliant": len(missing) == 0,
        "present_count": len(required_v2) - len(missing),
        "required_count": len(required_v2),
        "missing_v2_fields": missing,
        "recommendation": (
            "Ready for ILPA v2.0 automated fee-offset verification."
            if not missing
            else f"Add {len(missing)} ILPA v2.0 column(s) for full offset disclosure."
        ),
    }


def compute_equalization_schedule_from_inputs(
    *,
    late_partner_id: str,
    late_commitment: Decimal,
    total_commitments_after_close: Decimal,
    prior_net_contributions: Decimal,
    annual_interest_rate: Decimal,
    initial_close_date: date,
    subsequent_close_date: date,
    prior_partner_commitments: dict[str, Decimal],
) -> dict[str, Any]:
    """Pure-Decimal subsequent-close equalization catch-up & 8% interest allocator."""
    if subsequent_close_date < initial_close_date:
        raise ValueError("subsequent_close_date cannot precede initial_close_date")
    days_elapsed = (subsequent_close_date - initial_close_date).days
    share = D(late_commitment) / D(total_commitments_after_close)
    catchup_principal = q_cents(D(prior_net_contributions) * share)
    eq_interest = q_cents(
        catchup_principal * D(annual_interest_rate) * (D(days_elapsed) / D(365))
    )
    recipient_alloc = largest_remainder_allocate(eq_interest, prior_partner_commitments)
    return {
        "late_partner_id": late_partner_id,
        "days_elapsed": days_elapsed,
        "catchup_principal": str(catchup_principal),
        "equalization_interest": str(eq_interest),
        "total_due_from_late_partner": str(q_cents(catchup_principal + eq_interest)),
        "recipient_interest_allocations": {k: str(v) for k, v in recipient_alloc.items()},
    }
