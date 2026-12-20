"""Wild-format fund-administrator notice fixtures for real-world intake & tie-out validation.

Simulates Citco, SS&C, Alter Domus, and Juniper Square notices with:
- Multi-tab offset headers and disclaimer/wire-instruction footers below TOTAL rows
- Real legal entity names (zero LP-01 tokens) mapped unambiguously to canonical partner_ids
- Accounting zero dashes ("-", "€ -"), US & EU decimal formatting, and multi-currency USD/EUR/GBP
- Side-letter fee_discount_pct errors, REDUCE_DEAL_BASIS excuse reallocation errors, and omitted offsets
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from pathlib import Path

import fitz
import openpyxl

from pe_control_tower.core.money import ZERO
from pe_control_tower.schemas.fee_terms import (
    DayCountConvention,
    ExcuseAllocationMode,
    FeeBasisType,
    FeeTermSheet,
    PartnerFeeOverride,
    PortfolioCompanyFeeInput,
    StepDownTrigger,
    VerificationPerspective,
)
from pe_control_tower.schemas.verification import VerificationStatus


@dataclass(frozen=True)
class WildAdminCase:
    case_id: str
    administrator: str
    description: str
    term_sheet: FeeTermSheet
    notice_filename: str
    expected_status: VerificationStatus
    expected_disagreements: int
    expected_variance: Decimal
    expected_abs_variance: Decimal


def _build_citco_case(out_dir: Path) -> tuple[WildAdminCase, Path]:
    # Northstar Buyout IV: $120M LP commitments (60M/40M/20M), 2% p.a. quarterly (1/4) -> gross $600k
    # 100% monitoring offset pool = $60k (CalPERS 30k, HMC 20k, NSP 10k)
    # Expected net fees: CalPERS 270,000 | HMC 180,000 | NSP 90,000 (total 540,000)
    # Citco bug: only $18k offset credited (9k/6k/3k) -> net fees 291,000 / 194,000 / 97,000 (total 582,000)
    # Expected material variance = +$42,000.00 on MANAGEMENT_FEE + -$42,000.00 on FEE_OFFSET?
    # Note: keep offset in separate column and compare expected variance across all lines cleanly:
    #   CalPERS: MGMT +21,000.00, OFFSET -21,000.00
    #   HMC:     MGMT +14,000.00, OFFSET -14,000.00
    #   NSP:     MGMT  +7,000.00, OFFSET  -7,000.00
    #   Total net material variance on report = $0.00 when signed (+42k + -42k), wait!
    #   To make signed material variance non-zero and crystal-clear in reports, include only
    #   Net Management Fee + Gross Mgmt Fee + Commitment Amount (or verify exact disagreement count & abs sum).
    #   Even better: Citco's wide schedule shows ["Investor Name", "Commitment Amount", "Gross Mgmt Fee", "Fee Offset Credit", "Net Management Fee"],
    #   so both MANAGEMENT_FEE (3 lines, +$42,000.00 total) and FEE_OFFSET (3 lines, -$42,000.00 total) are imported.
    #   We put expected_disagreements=6 and check exact per-category variance OR omit offset column?
    #   Actually keeping Fee Offset Credit in the Excel workbook exercises wide-format multi-column parsing,
    #   accounting dash zero "-", AND collision avoidance against "Commitment Amount"!
    terms = FeeTermSheet(
        fund_id="NORTHSTAR-IV",
        fund_name="Northstar Buyout Fund IV, L.P.",
        currency="USD",
        perspective=VerificationPerspective.GP_PRE_RELEASE,
        period_label="Q3 2026",
        period_start=date(2026, 7, 1),
        period_end=date(2026, 9, 30),
        day_count=DayCountConvention.QUARTERLY_1_4,
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0200"),
        step_down_trigger=StepDownTrigger.NONE,
        offset_percentage=Decimal("1.00"),
        partners=[
            PartnerFeeOverride(
                partner_id="ACCT-GP",
                partner_name="Northstar GP LLC",
                commitment_usd=Decimal("5000000.00"),
                is_gp=True,
                fee_exempt=True,
            ),
            PartnerFeeOverride(
                partner_id="ACCT-CALPERS",
                partner_name="California Public Employees' Retirement System",
                commitment_usd=Decimal("60000000.00"),
            ),
            PartnerFeeOverride(
                partner_id="ACCT-HMC",
                partner_name="Harvard Management Company",
                commitment_usd=Decimal("40000000.00"),
            ),
            PartnerFeeOverride(
                partner_id="ACCT-NSP",
                partner_name="Nordic Sovereign Pension",
                commitment_usd=Decimal("20000000.00"),
            ),
        ],
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="MON-1",
                portfolio_company="Apex Logistics Holdco",
                fee_type="MONITORING",
                gross_amount=Decimal("60000.00"),
            )
        ],
    )

    path = out_dir / "Citco_Northstar_Buyout_IV_Q3_2026.xlsx"
    wb = openpyxl.Workbook()
    ws_cover = wb.active
    ws_cover.title = "Cover_Page"
    ws_cover.append(["CITCO FUND SERVICES (CAYMAN) LIMITED"])
    ws_cover.append(["Northstar Buyout Fund IV, L.P. — Q3 2026 Fee Package"])
    ws_cover.append(["Status: Draft for GP Controller Sign-Off"])

    ws = wb.create_sheet("Fee_Allocation_Schedule")
    ws.append(["CONFIDENTIAL — GP PRE-RELEASE MANAGEMENT FEE ALLOCATION"])
    ws.append(["Fund: Northstar Buyout Fund IV, L.P."])
    ws.append(["Period: Q3 2026 (2026-07-01 to 2026-09-30)", "Currency: USD"])
    ws.append([])
    ws.append(["Investor Name", "Commitment Amount", "Gross Mgmt Fee", "Fee Offset Credit", "Net Management Fee"])
    ws.append(["Northstar GP LLC", Decimal("5000000.00"), "-", "-", "-"])
    ws.append(["California Public Employees' Retirement System", Decimal("60000000.00"), Decimal("300000.00"), Decimal("9000.00"), Decimal("291000.00")])
    ws.append(["Harvard Management Company", Decimal("40000000.00"), Decimal("200000.00"), Decimal("6000.00"), Decimal("194000.00")])
    ws.append(["Nordic Sovereign Pension", Decimal("20000000.00"), Decimal("100000.00"), Decimal("3000.00"), Decimal("97000.00")])
    ws.append(["Total All Partners", Decimal("125000000.00"), Decimal("600000.00"), Decimal("18000.00"), Decimal("582000.00")])
    ws.append([])
    ws.append(["Note 1: Wire instructions provided separately in portal."])
    ws.append(["Prepared by Citco Investor Operations — Do not distribute."])
    ws.append(["Confidential: Subject to LPA confidentiality restrictions."])
    wb.save(path)

    return (
        WildAdminCase(
            case_id="CITCO_BUYOUT_IV",
            administrator="Citco",
            description="Multi-tab offset-header Excel, real legal names, Commitment Amount collision guard, dash zeros, footnotes below Total All Partners, omitted $42k monitoring offset.",
            term_sheet=terms,
            notice_filename=path.name,
            expected_status=VerificationStatus.DISAGREEMENTS_FOUND,
            expected_disagreements=6,
            expected_variance=ZERO,
            expected_abs_variance=Decimal("84000.00"),
        ),
        path,
    )


def _build_ssc_eu_case(out_dir: Path) -> tuple[WildAdminCase, Path]:
    # Europa Credit II (EUR, semicolon CSV, EU decimal format)
    # Allianz 50M with 10% side-letter discount on 2% -> 1.8% * 0.25 = 225,000.00 (SS&C billed 250,000.00 -> +25,000.00)
    # APG 50M at 2% -> 250,000.00 (clean)
    terms = FeeTermSheet(
        fund_id="EUROPA-II",
        fund_name="Europa Credit Opportunities II SCSp",
        currency="EUR",
        perspective=VerificationPerspective.GP_PRE_RELEASE,
        period_label="Q3 2026",
        period_start=date(2026, 7, 1),
        period_end=date(2026, 9, 30),
        day_count=DayCountConvention.QUARTERLY_1_4,
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0200"),
        step_down_trigger=StepDownTrigger.NONE,
        offset_percentage=Decimal("0.00"),
        partners=[
            PartnerFeeOverride(
                partner_id="EU-GP",
                partner_name="Europa GP S.a r.l.",
                commitment_usd=Decimal("2000000.00"),
                is_gp=True,
                fee_exempt=True,
            ),
            PartnerFeeOverride(
                partner_id="EU-ALLIANZ",
                partner_name="Allianz Private Debt GmbH",
                commitment_usd=Decimal("50000000.00"),
                fee_discount_pct=Decimal("0.10"),
            ),
            PartnerFeeOverride(
                partner_id="EU-APG",
                partner_name="APG Asset Management N.V.",
                commitment_usd=Decimal("50000000.00"),
            ),
        ],
    )

    path = out_dir / "SSC_Europa_Credit_II_Q3_2026.csv"
    path.write_text(
        "SS&C Technologies — Luxembourg Fund Services;;;\n"
        "Europa Credit Opportunities II SCSp — Q3 2026 (EUR);;;\n"
        "Investor;Commitment Amount;Net Management Fee;Description\n"
        "Europa GP S.a r.l.;2.000.000,00;€ -;GP exempt\n"
        "Allianz Private Debt GmbH;50.000.000,00;250.000,00;Q3 Fee\n"
        "APG Asset Management N.V.;50.000.000,00;250.000,00;Q3 Fee\n"
        "Subtotal Limited Partners;102.000.000,00;500.000,00;\n"
        "Note: Payable within 10 business days via TARGET2.;;;\n",
        encoding="utf-8",
    )

    return (
        WildAdminCase(
            case_id="SSC_EUROPA_EU",
            administrator="SS&C",
            description="Semicolon-delimited EU-locale CSV with € dash zero, legal entity names, trailing TARGET2 note, and missed 10% side-letter fee discount (€25,000.00).",
            term_sheet=terms,
            notice_filename=path.name,
            expected_status=VerificationStatus.DISAGREEMENTS_FOUND,
            expected_disagreements=1,
            expected_variance=Decimal("25000.00"),
            expected_abs_variance=Decimal("25000.00"),
        ),
        path,
    )


def _build_alter_domus_gbp_case(out_dir: Path) -> tuple[WildAdminCase, Path]:
    # Meridian UK Buyout (GBP, post-step-down, INVESTED_CAPITAL, REDUCE_DEAL_BASIS)
    # Total LP comm £100M: USS £50M, Border to Coast £30M, UK Rail £20M (excused from Deal-DefenseCo £10M basis)
    # Under REDUCE_DEAL_BASIS at 1.50% quarterly (1/4):
    #   USS expected = £5,000,000 * 1.5% * 0.25 = £18,750.00
    #   Border expected = £3,000,000 * 1.5% * 0.25 = £11,250.00
    #   UK Rail expected = £0.00
    # Alter Domus error: reallocated excused £2M onto USS (£6.25M -> £23,437.50) and Border (£3.75M -> £14,062.50)
    # Total variance = £4,687.50 + £2,812.50 = £7,500.00
    terms = FeeTermSheet(
        fund_id="MERIDIAN-UK-GBP",
        fund_name="Meridian UK Buyout Partners, L.P.",
        currency="GBP",
        perspective=VerificationPerspective.GP_PRE_RELEASE,
        period_label="Q3 2026",
        period_start=date(2026, 7, 1),
        period_end=date(2026, 9, 30),
        day_count=DayCountConvention.QUARTERLY_1_4,
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        fee_basis_post_step_down=FeeBasisType.INVESTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0200"),
        annual_fee_rate_post=Decimal("0.0150"),
        step_down_trigger=StepDownTrigger.INVESTMENT_PERIOD_END,
        step_down_date=date(2025, 12, 31),
        excuse_allocation_mode=ExcuseAllocationMode.REDUCE_DEAL_BASIS,
        offset_percentage=Decimal("0.00"),
        partners=[
            PartnerFeeOverride(
                partner_id="UK-USS",
                partner_name="Universities Superannuation Scheme",
                commitment_usd=Decimal("50000000.00"),
            ),
            PartnerFeeOverride(
                partner_id="UK-B2C",
                partner_name="Border to Coast Pensions",
                commitment_usd=Decimal("30000000.00"),
            ),
            PartnerFeeOverride(
                partner_id="UK-RAIL",
                partner_name="UK Rail Pension Trust",
                commitment_usd=Decimal("20000000.00"),
                excused_deal_ids=["DEAL-DEFENSE"],
            ),
        ],
        portfolio_fee_items=[
            PortfolioCompanyFeeInput(
                item_id="INV-DEF",
                deal_id="DEAL-DEFENSE",
                portfolio_company="DefenseCo Ltd",
                fee_type="OTHER",
                gross_amount=ZERO,
                lpa_basis_amount=Decimal("10000000.00"),
            )
        ],
    )

    path = out_dir / "AlterDomus_Meridian_GBP_Q3_2026.xlsx"
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Management_Fee_Notice"
    ws.append(["ALTER DOMUS (UK) LIMITED — FEE SCHEDULE"])
    ws.append(["Entity Name", "Commitment Amount", "Fee Payable"])
    ws.append(["Universities Superannuation Scheme", Decimal("50000000.00"), Decimal("23437.50")])
    ws.append(["Border to Coast Pensions", Decimal("30000000.00"), Decimal("14062.50")])
    ws.append(["UK Rail Pension Trust", Decimal("20000000.00"), "£ -"])
    ws.append(["Grand Total", Decimal("100000000.00"), Decimal("37500.00")])
    ws.append(["Prepared by Alter Domus London."])
    wb.save(path)

    return (
        WildAdminCase(
            case_id="ALTER_DOMUS_GBP_EXCUSED",
            administrator="Alter Domus",
            description="GBP post-step-down Excel with £ dash zero, Grand Total boundary, and erroneous excuse reallocation (+£7,500.00).",
            term_sheet=terms,
            notice_filename=path.name,
            expected_status=VerificationStatus.DISAGREEMENTS_FOUND,
            expected_disagreements=2,
            expected_variance=Decimal("7500.00"),
            expected_abs_variance=Decimal("7500.00"),
        ),
        path,
    )


def _build_juniper_pdf_case(out_dir: Path) -> tuple[WildAdminCase, Path]:
    # Single-LP notice addressed to CalSTRS (no peer LPs, no LP-01 token)
    terms = FeeTermSheet(
        fund_id="CALSTRS-SINGLE-LP",
        fund_name="Cascade Growth Fund III, L.P.",
        currency="USD",
        perspective=VerificationPerspective.LP_ONLY,
        period_label="Q3 2026",
        period_start=date(2026, 7, 1),
        period_end=date(2026, 9, 30),
        day_count=DayCountConvention.QUARTERLY_1_4,
        fee_basis_pre_step_down=FeeBasisType.COMMITTED_CAPITAL,
        annual_fee_rate_pre=Decimal("0.0200"),
        step_down_trigger=StepDownTrigger.NONE,
        offset_percentage=Decimal("0.00"),
        partners=[
            PartnerFeeOverride(
                partner_id="LP-CALSTRS",
                partner_name="CalSTRS",
                commitment_usd=Decimal("50000000.00"),
            )
        ],
    )

    path = out_dir / "JuniperSquare_CalSTRS_Q3_2026.pdf"
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text(
        (72, 72),
        "Cascade Growth Fund III, L.P.\n"
        "Quarterly Fee Notice — Q3 2026\n"
        "Limited Partner: CalSTRS\n"
        "Quarterly Management Fee Due: $250,000.00\n",
    )
    doc.save(str(path))
    doc.close()

    return (
        WildAdminCase(
            case_id="JUNIPER_SINGLE_LP_PDF",
            administrator="Juniper Square",
            description="Single-investor LP PDF notice (CalSTRS, zero LP-01 tokens) verified cleanly to $0.00.",
            term_sheet=terms,
            notice_filename=path.name,
            expected_status=VerificationStatus.VERIFIED,
            expected_disagreements=0,
            expected_variance=ZERO,
            expected_abs_variance=ZERO,
        ),
        path,
    )


def generate_wild_admin_cases(target_dir: Path) -> list[tuple[WildAdminCase, Path]]:
    """Write all 4 realistic wild-format admin notices into target_dir."""
    out = Path(target_dir)
    out.mkdir(parents=True, exist_ok=True)
    return [
        _build_citco_case(out),
        _build_ssc_eu_case(out),
        _build_alter_domus_gbp_case(out),
        _build_juniper_pdf_case(out),
    ]
