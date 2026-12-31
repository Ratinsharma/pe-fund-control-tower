"""Invented examples of the kinds of fee error described in three public SEC cases.

The funds, investors, terms and fee amounts are made up, and were chosen so that the
engine finds the error. They are not data from the cases and prove nothing about them.

The case reference, repayment and penalty on each fixture are real. Checked against
sec.gov on 24 December 2026: IA-6908 (TZP), 2023-112 (Insight), 2022-154 (EIC).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from pathlib import Path

import openpyxl

from pe_control_tower.schemas.fee_terms import (
    AdversarialTrapChecks,
    BasisLevel,
    DayCountConvention,
    FeeBasisType,
    FeeTermSheet,
    OffsetDuplicationRule,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
    StepDownTrigger,
    VerificationPerspective,
)
from pe_control_tower.schemas.verification import ItemCategory, NoticeLineItem, SourceCellRef


@dataclass(frozen=True)
class SECFixture:
    case_id: str
    title: str
    sec_order_ref: str
    order_date: str
    returned_to_lps_usd: str
    penalty_usd: str
    error_summary: str
    term_sheet: FeeTermSheet
    notice_items: list[NoticeLineItem]


def _tzp_2025_fixture() -> SECFixture:
    # TZP Management Associates (Aug 2025):
    # Omitted interest on deferred transaction fees from fee offsets & duplicated offsets across funds.
    terms = FeeTermSheet(
        fund_id="TZP-SYNTH-2025",
        fund_name="TZP Synthetic Buyout Fund II, L.P. (SEC IA-6908 Pattern)",
        lpa_version="TZP-LPA-2019",
        perspective=VerificationPerspective.GP_PRE_RELEASE,
        period_label="Q2 2025",
        period_start=date(2025, 4, 1),
        period_end=date(2025, 6, 30),
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.INVESTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0200"),
        annual_fee_rate_post=Decimal("0.0150"),
        step_down_trigger=StepDownTrigger.NONE,
        day_count=DayCountConvention.QUARTERLY_1_4,
        basis_level=BasisLevel.PORTFOLIO_COMPANY_LEVEL,
        offset_percentage=Decimal("1.00"),
        offset_sources=["TRANSACTION", "MONITORING", "DEFERRED_INTEREST"],
        offset_duplication_rule=OffsetDuplicationRule.NO_DUPLICATION_ACROSS_FUNDS,
        partners=[
            PartnerFeeOverride(partner_id="GP-01", partner_name="TZP GP LLC", commitment_usd=Decimal("5000000.00"), is_gp=True, fee_exempt=True),
            PartnerFeeOverride(partner_id="LP-01", partner_name="State Pension Plan", commitment_usd=Decimal("100000000.00")),
            PartnerFeeOverride(partner_id="LP-02", partner_name="Endowment Partner", commitment_usd=Decimal("100000000.00")),
        ],
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="TZP-TXN-01",
                portfolio_company="PortCo Alpha",
                fee_type="TRANSACTION",
                gross_amount=Decimal("200000.00"),
                deferred_interest_amount=Decimal("120000.00"),
                fund_ownership_share=Decimal("1.0"),
                affiliated_fund_count=2,
                lpa_basis_amount=Decimal("80000000.00"),
            )
        ],
        traps=AdversarialTrapChecks(
            include_deferred_fee_interest_in_offset=True,
            prevent_cross_fund_offset_duplication=True,
        ),
    )
    # Correct gross per LP = 100M * 2% * 0.25 = $500,000.
    # Correct offset = ($200k + $120k interest) / 2 LPs = $160,000/LP -> Net = $340,000/LP.
    # Erroneous GP notice omits $120k deferred interest -> offset only $100,000/LP -> Net = $400,000/LP (+$60k overcharge each).
    items = [
        NoticeLineItem(
            item_id="TZP-01",
            partner_id="GP-01",
            partner_name="TZP GP LLC",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=Decimal("0.00"),
            description="GP exempt",
            source_ref=SourceCellRef(file_name="tzp_q2_2025.xlsx", sheet_name="FeeNotice", cell_ref="D2", raw_value="0.00"),
        ),
        NoticeLineItem(
            item_id="TZP-02",
            partner_id="LP-01",
            partner_name="State Pension Plan",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=Decimal("400000.00"),
            description="Management fee net of offset (deferred interest omitted)",
            source_ref=SourceCellRef(file_name="tzp_q2_2025.xlsx", sheet_name="FeeNotice", cell_ref="D3", raw_value="400000.00"),
        ),
        NoticeLineItem(
            item_id="TZP-03",
            partner_id="LP-02",
            partner_name="Endowment Partner",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=Decimal("400000.00"),
            description="Management fee net of offset (deferred interest omitted)",
            source_ref=SourceCellRef(file_name="tzp_q2_2025.xlsx", sheet_name="FeeNotice", cell_ref="D4", raw_value="400000.00"),
        ),
    ]
    return SECFixture(
        case_id="TZP_2025",
        title="TZP Management Associates, LLC",
        sec_order_ref="SEC IA-6908 (File No. 3-22511)",
        order_date="2025-08",
        returned_to_lps_usd="$508,877 incl. interest",
        penalty_usd="$175,000",
        error_summary="Interest on deferred transaction fees left out of fee offsets; offsets duplicated across funds.",
        term_sheet=terms,
        notice_items=items,
    )


def _insight_2023_fixture() -> SECFixture:
    # Insight Venture Management (Jun 2023):
    # Charged fees at portfolio-company level instead of security level required by LPA after write-down.
    terms = FeeTermSheet(
        fund_id="INSIGHT-SYNTH-2023",
        fund_name="Insight Synthetic Growth Fund IX, L.P. (SEC 2023-112 Pattern)",
        lpa_version="INSIGHT-LPA-2016",
        perspective=VerificationPerspective.GP_PRE_RELEASE,
        period_label="Q1 2023",
        period_start=date(2023, 1, 1),
        period_end=date(2023, 3, 31),
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.INVESTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0200"),
        annual_fee_rate_post=Decimal("0.0150"),
        step_down_trigger=StepDownTrigger.INVESTMENT_PERIOD_END,
        step_down_date=date(2020, 12, 31),
        day_count=DayCountConvention.QUARTERLY_1_4,
        basis_level=BasisLevel.SECURITY_LEVEL,
        offset_percentage=Decimal("1.00"),
        partners=[
            PartnerFeeOverride(partner_id="LP-01", partner_name="Institutional LP A", commitment_usd=Decimal("100000000.00")),
            PartnerFeeOverride(partner_id="LP-02", partner_name="Institutional LP B", commitment_usd=Decimal("100000000.00")),
        ],
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="INS-SEC-A",
                portfolio_company="CloudCorp",
                security_id="SERIES-A-PREF",
                fee_type="OTHER",
                gross_amount=Decimal("0.00"),
                lpa_basis_amount=Decimal("40000000.00"),
                write_down_amount=Decimal("20000000.00"),
                permanent_impairment_flag=True,
            ),
            PortfolioCompanyFeeInput(
                item_id="INS-SEC-B",
                portfolio_company="CloudCorp",
                security_id="SERIES-B-PREF",
                fee_type="OTHER",
                gross_amount=Decimal("0.00"),
                lpa_basis_amount=Decimal("40000000.00"),
                write_down_amount=Decimal("0.00"),
            ),
        ],
        traps=AdversarialTrapChecks(enforce_security_level_basis=True, apply_write_down_step_down=True),
    )
    # Security-level post-writedown basis = ($40M - $20M) + $40M = $60M ($30M/LP).
    # Correct fee/LP = $30M * 1.5% * 0.25 = $112,500.
    # Portfolio-company level notice ignores $20M security write-down -> $40M * 1.5% * 0.25 = $150,000 (+$37,500/LP).
    items = [
        NoticeLineItem(
            item_id="INS-01",
            partner_id="LP-01",
            partner_name="Institutional LP A",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=Decimal("150000.00"),
            description="Security-level write-down ignored (portfolio-company level aggregation)",
            source_ref=SourceCellRef(file_name="insight_q1_2023.xlsx", sheet_name="FeeNotice", cell_ref="D2", raw_value="150000.00"),
        ),
        NoticeLineItem(
            item_id="INS-02",
            partner_id="LP-02",
            partner_name="Institutional LP B",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=Decimal("150000.00"),
            description="Security-level write-down ignored (portfolio-company level aggregation)",
            source_ref=SourceCellRef(file_name="insight_q1_2023.xlsx", sheet_name="FeeNotice", cell_ref="D3", raw_value="150000.00"),
        ),
    ]
    return SECFixture(
        case_id="INSIGHT_2023",
        title="Insight Venture Management, LLC",
        sec_order_ref="SEC Press Release 2023-112",
        order_date="2023-06",
        returned_to_lps_usd="$864,958 incl. interest",
        penalty_usd="$1,500,000",
        error_summary="Fees calculated at portfolio-company level instead of security level required by LPA after permanent write-downs.",
        term_sheet=terms,
        notice_items=items,
    )


def _eic_2022_fixture() -> SECFixture:
    # Energy Innovation Capital (Sep 2022):
    # No fee step-down after write-downs / wrong fee basis / wrong post-commitment start date.
    terms = FeeTermSheet(
        fund_id="EIC-SYNTH-2022",
        fund_name="Energy Innovation Capital Synthetic Fund I, L.P. (SEC 2022-154 Pattern)",
        lpa_version="EIC-LPA-2017",
        perspective=VerificationPerspective.GP_PRE_RELEASE,
        period_label="Q3 2022",
        period_start=date(2022, 7, 1),
        period_end=date(2022, 9, 30),
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.INVESTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0200"),
        annual_fee_rate_post=Decimal("0.0150"),
        step_down_trigger=StepDownTrigger.COMMITMENT_EXPIRY_DATE,
        step_down_date=date(2022, 6, 30),
        day_count=DayCountConvention.QUARTERLY_1_4,
        basis_level=BasisLevel.PORTFOLIO_COMPANY_LEVEL,
        partners=[
            PartnerFeeOverride(partner_id="LP-01", partner_name="Utility Corporate LP", commitment_usd=Decimal("50000000.00")),
            PartnerFeeOverride(partner_id="LP-02", partner_name="Sovereign Energy LP", commitment_usd=Decimal("50000000.00")),
        ],
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="EIC-INV-01",
                portfolio_company="GridTech Inc.",
                fee_type="OTHER",
                gross_amount=Decimal("0.00"),
                lpa_basis_amount=Decimal("70000000.00"),
                write_down_amount=Decimal("10000000.00"),
            )
        ],
        traps=AdversarialTrapChecks(apply_write_down_step_down=True),
    )
    # Post step-down basis = $70M - $10M = $60M ($30M/LP) @ 1.5% * 0.25 = $112,500/LP.
    # Erroneous notice still charges 2.0% on $50M commitments = $250,000/LP (+$137,500/LP overcharge).
    items = [
        NoticeLineItem(
            item_id="EIC-01",
            partner_id="LP-01",
            partner_name="Utility Corporate LP",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=Decimal("250000.00"),
            description="Post-commitment step-down and write-down omitted",
            source_ref=SourceCellRef(file_name="eic_q3_2022.xlsx", sheet_name="FeeNotice", cell_ref="D2", raw_value="250000.00"),
        ),
        NoticeLineItem(
            item_id="EIC-02",
            partner_id="LP-02",
            partner_name="Sovereign Energy LP",
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=Decimal("250000.00"),
            description="Post-commitment step-down and write-down omitted",
            source_ref=SourceCellRef(file_name="eic_q3_2022.xlsx", sheet_name="FeeNotice", cell_ref="D3", raw_value="250000.00"),
        ),
    ]
    return SECFixture(
        case_id="EIC_2022",
        title="Energy Innovation Capital",
        sec_order_ref="SEC Press Release 2022-154",
        order_date="2022-09",
        returned_to_lps_usd="$678,681 plus interest",
        penalty_usd="$175,000",
        error_summary="Failed to step down management fee basis after commitment period expiry and investment write-downs.",
        term_sheet=terms,
        notice_items=items,
    )


_FIXTURES: dict[str, SECFixture] = {
    "TZP_2025": _tzp_2025_fixture(),
    "INSIGHT_2023": _insight_2023_fixture(),
    "EIC_2022": _eic_2022_fixture(),
}
SEC_CASE_IDS = tuple(_FIXTURES.keys())


def get_sec_fixture(case_id: str) -> SECFixture:
    key = case_id.strip().upper()
    if key not in _FIXTURES:
        raise KeyError(f"Unknown SEC fixture {case_id!r}; expected one of {SEC_CASE_IDS}")
    return _FIXTURES[key]


def list_sec_fixtures() -> list[SECFixture]:
    return list(_FIXTURES.values())


def export_sec_fixture_xlsx(case_id: str, out_path: Path) -> Path:
    """Write a clean ILPA-style Excel notice file for an SEC fixture."""
    fx = get_sec_fixture(case_id)
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "FeeNotice"
    ws.append(["item_id", "partner_id", "partner_name", "category", "reported_amount", "description"])
    total = Decimal("0.00")
    for it in fx.notice_items:
        ws.append([it.item_id, it.partner_id, it.partner_name, it.category.value, it.reported_amount, it.description])
        total += it.reported_amount
    ws.append(["TOTAL", "TOTAL", "All Partners", "MANAGEMENT_FEE", total, "Stated notice subtotal"])
    wb.save(out)
    return out
