"""Synthetic LPA contract excerpts for TZP_2025, INSIGHT_2023, and EIC_2022."""

from __future__ import annotations

LPA_EXCERPTS: dict[str, str] = {
    "TZP_2025": """LIMITED PARTNERSHIP AGREEMENT — TZP SYNTHETIC BUYOUT FUND II, L.P.
ARTICLE V — MANAGEMENT FEE
Section 5.1(a) Investment Period Management Fee. During the Investment Period, the Partnership shall pay the Manager an annual Management Fee equal to 2.00% of Aggregate Commitments, payable quarterly using QUARTERLY_1_4 day-count convention.
Section 5.2(a) Post-Step-Down Fee Basis. Following the Step-Down Date on 2024-12-31, the annual Management Fee rate shall step down to 1.50% of Active Invested Capital.
Section 5.3(b) Organizational Expense Cap. Organizational expenses in excess of $500,000.00 shall offset Management Fees dollar-for-dollar.

ARTICLE VI — FEE OFFSETS
Section 6.2(b) Transaction, Monitoring & Deferred Fee Interest Offsets. 100% of all Transaction Fees, Monitoring Fees, and interest accrued on deferred Transaction Fees received by the Manager or its affiliates shall reduce Management Fees payable by Limited Partners. Cross-fund offset duplication across affiliated funds is prohibited.
""",
    "INSIGHT_2023": """LIMITED PARTNERSHIP AGREEMENT — INSIGHT SYNTHETIC GROWTH FUND XI, L.P.
ARTICLE IV — MANAGEMENT FEE AND IMPAIRMENT
Section 4.1 Fee Rate and Basis. During the Investment Period, the annual Management Fee shall be 2.00% of Aggregate Commitments. Following the Step-Down Date on 2024-06-30, the Management Fee shall equal 1.50% of Net Invested Capital calculated on a security-by-security basis using ACT/365 day-count convention.
Section 4.3 Permanent Impairment Write-Downs. Where a portfolio security suffers a Permanent Impairment or write-down, the fee-paying cost basis of that individual security shall be permanently reduced by the write-down amount immediately. Portfolio-company-level aggregation is prohibited.
Section 4.5 Offset Credit. 100% of portfolio monitoring and transaction fees shall offset Management Fees.
""",
    "EIC_2022": """LIMITED PARTNERSHIP AGREEMENT — ENERGY INNOVATION SYNTHETIC FUND II, L.P.
ARTICLE VII — COMPENSATION AND STEP-DOWN
Section 7.1 Investment Period Fee. Prior to Step-Down, the Partnership shall pay an annual fee of 2.00% of Committed Capital using QUARTERLY_1_4 convention.
Section 7.2 Step-Down Trigger & Date. Upon the Step-Down Date of 2025-03-31 (or close of a successor fund), the annual Management Fee shall step down to 1.50% of Active Invested Capital.
Section 7.4 Fee Offsets & Org Cap. 100% of transaction and monitoring fees shall offset Management Fees. Organizational expenses above $400,000.00 shall be offset.
""",
}


def get_sample_lpa_text(case_id: str) -> str:
    key = case_id.strip().upper()
    if key not in LPA_EXCERPTS:
        raise ValueError(f"Unknown sample LPA case_id: {case_id}")
    return LPA_EXCERPTS[key]
