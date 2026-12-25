"""Synthetic Q3 2026 data pack generator for Meridian Buyout Fund IV, L.P."""

from __future__ import annotations

import csv
from datetime import date
from decimal import Decimal
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from pe_control_tower.core.money import D, largest_remainder_allocate, q_cents
from pe_control_tower.models.events import BankWireRow, CapitalEvent, CustodianRow, LedgerRow
from pe_control_tower.models.fund import (
    FairValueLevel,
    FundSnapshot,
    LPATerms,
    Partner,
    PortfolioInvestment,
    SideLetter,
)


def build_synthetic_fund_snapshot() -> tuple[FundSnapshot, list[CapitalEvent]]:
    """Create the internally consistent Meridian Buyout Fund IV, L.P. Q3 2026 snapshot."""
    lpa = LPATerms(
        fund_id="MBF-IV",
        fund_name="Meridian Buyout Fund IV, L.P.",
        legal_domicile="Delaware, USA",
        accounting_standard="US GAAP (ASC 946)",
        vintage_year=2023,
        total_target_commitment=Decimal("250000000.00"),
        investment_period_start=date(2023, 1, 15),
        investment_period_end=date(2026, 6, 30),  # Q3 2026 is first post-step-down quarter
        fund_term_years=10,
        mgmt_fee_rate_investment=Decimal("0.0200"),
        mgmt_fee_rate_post_step_down=Decimal("0.0150"),
        monitoring_fee_offset_pct=Decimal("1.00"),
        org_expense_cap=Decimal("1500000.00"),
        preferred_return_rate=Decimal("0.08"),
        carry_rate=Decimal("0.20"),
        gp_catchup_pct=Decimal("1.00"),
        equalization_interest_rate=Decimal("0.08"),
        waterfall_model="EUROPEAN_WHOLE_FUND",
    )

    partner_specs = [
        ("GP-01", "Meridian Capital Partners IV GP, LLC", "GP", "General Partner", Decimal("5000000.00"), 1, date(2023, 1, 15), True, True),
        ("LP-01", "Sample Public Retirement Fund", "LP", "Public Pension", Decimal("50000000.00"), 1, date(2023, 1, 15), False, False),
        ("LP-02", "Nordic Sovereign Pension Fund", "LP", "Sovereign Wealth", Decimal("45000000.00"), 1, date(2023, 1, 15), False, False),
        ("LP-03", "Sample College Endowment", "LP", "Endowment", Decimal("35000000.00"), 1, date(2023, 1, 15), False, False),
        ("LP-04", "Sample Private Wealth FoF", "LP", "Fund of Funds", Decimal("30000000.00"), 1, date(2023, 1, 15), False, False),
        ("LP-05", "Sample Teachers Pension Trust", "LP", "Public Pension", Decimal("30000000.00"), 1, date(2023, 1, 15), False, False),
        ("LP-06", "Bavaria Insurance Group", "LP", "Insurance", Decimal("25000000.00"), 1, date(2023, 1, 15), False, False),
        ("LP-07", "Kestrel Family Office Partners", "LP", "Family Office", Decimal("15000000.00"), 1, date(2023, 1, 15), False, False),
        ("LP-08", "Apex Global Multi-Asset LP", "LP", "Asset Manager", Decimal("15000000.00"), 2, date(2023, 7, 15), False, False),
    ]

    weights = {spec[0]: spec[4] for spec in partner_specs}
    # Prior cumulative contributions = $168,000,000; prior distributions = $18,000,000
    prior_contrib_alloc = largest_remainder_allocate(Decimal("168000000.00"), weights)
    prior_dist_alloc = largest_remainder_allocate(Decimal("18000000.00"), weights)
    # Beginning NAV = Beginning Cash ($4,850,000) + Prior Portfolio FV ($221,000,000) = $225,850,000
    prior_nav_alloc = largest_remainder_allocate(Decimal("225850000.00"), weights)
    lp_fee_weights = {spec[0]: spec[4] for spec in partner_specs if not spec[7]}
    prior_fee_alloc = largest_remainder_allocate(Decimal("12600000.00"), lp_fee_weights)
    prior_fee_alloc["GP-01"] = Decimal("0.00")
    prior_exp_alloc = largest_remainder_allocate(Decimal("2150000.00"), weights)
    prior_rg_alloc = largest_remainder_allocate(Decimal("8400000.00"), weights)
    prior_ug_alloc = largest_remainder_allocate(Decimal("60600000.00"), weights)

    partners = [
        Partner(
            partner_id=pid,
            name=name,
            partner_type=ptype,  # type: ignore[arg-type]
            investor_category=cat,
            commitment=comm,
            close_round=cround,
            close_date=cdate,
            is_fee_exempt=fex,
            is_carry_exempt=cex,
            prior_contributions=prior_contrib_alloc[pid],
            prior_distributions=prior_dist_alloc[pid],
            prior_recallable_distributions=Decimal("0.00"),
            prior_ending_capital=prior_nav_alloc[pid],
            prior_management_fees=prior_fee_alloc[pid],
            prior_fund_expenses=prior_exp_alloc[pid],
            prior_realized_gain=prior_rg_alloc[pid],
            prior_unrealized_appreciation=prior_ug_alloc[pid],
            prior_hlbv_carry_reallocation=Decimal("0.00"),
        )
        for pid, name, ptype, cat, comm, cround, cdate, fex, cex in partner_specs
    ]

    side_letters = [
        SideLetter(
            partner_id="LP-01",
            investment_period_fee_rate=Decimal("0.0150"),
            post_step_down_fee_rate=Decimal("0.0125"),
            notes="Anchor LP fee tier: 1.50% investment period / 1.25% post-step-down",
        ),
        SideLetter(
            partner_id="LP-02",
            excused_investments=["INV-04"],
            notes="ESG policy excuse right excluding defense manufacturing investments",
        ),
        SideLetter(
            partner_id="LP-05",
            investment_period_fee_rate=Decimal("0.0175"),
            post_step_down_fee_rate=Decimal("0.0140"),
            notes="Strategic pension discount: 1.75% investment period / 1.40% post-step-down",
        ),
    ]

    investments = [
        PortfolioInvestment(
            investment_id="INV-01",
            company_name="Helios Cloud Infrastructure",
            sector="Enterprise Software",
            geography="United States",
            fair_value_level=FairValueLevel.LEVEL_3,
            valuation_methodology="EV/EBITDA Market Multiples + DCF",
            acquisition_date=date(2023, 5, 10),
            currency="USD",
            local_cost_basis=Decimal("28000000.00"),
            usd_cost_basis=Decimal("28000000.00"),
            prior_usd_cost_basis=Decimal("34000000.00"),
            prior_usd_fair_value=Decimal("49000000.00"),
            local_fair_value=Decimal("51500000.00"),
            fx_rate_to_usd=Decimal("1.0000"),
            usd_fair_value=Decimal("51500000.00"),
            realized_proceeds_qtd=Decimal("12000000.00"),
            realized_gain_qtd=Decimal("6000000.00"),
        ),
        PortfolioInvestment(
            investment_id="INV-02",
            company_name="MedAxis Diagnostics",
            sector="Healthcare Services",
            geography="United States",
            fair_value_level=FairValueLevel.LEVEL_3,
            valuation_methodology="Comparable Transaction Multiples",
            acquisition_date=date(2023, 11, 20),
            currency="USD",
            local_cost_basis=Decimal("38000000.00"),
            usd_cost_basis=Decimal("38000000.00"),
            prior_usd_cost_basis=Decimal("38000000.00"),
            prior_usd_fair_value=Decimal("51000000.00"),
            local_fair_value=Decimal("54200000.00"),
            fx_rate_to_usd=Decimal("1.0000"),
            usd_fair_value=Decimal("54200000.00"),
        ),
        PortfolioInvestment(
            investment_id="INV-03",
            company_name="NordLink Industrial Robotics",
            sector="Industrial Automation",
            geography="Germany (EUR)",
            fair_value_level=FairValueLevel.LEVEL_3,
            valuation_methodology="DCF & Public Peer EV/EBIT (EUR/USD 1.1050)",
            acquisition_date=date(2024, 4, 15),
            currency="EUR",
            local_cost_basis=Decimal("30000000.00"),
            usd_cost_basis=Decimal("32400000.00"),
            prior_usd_cost_basis=Decimal("32400000.00"),
            prior_usd_fair_value=Decimal("40500000.00"),
            local_fair_value=Decimal("38500000.00"),
            fx_rate_to_usd=Decimal("1.1050"),
            usd_fair_value=Decimal("42542500.00"),
        ),
        PortfolioInvestment(
            investment_id="INV-04",
            company_name="Vanguard Defense Systems",
            sector="Aerospace & Defense",
            geography="United States",
            fair_value_level=FairValueLevel.LEVEL_3,
            valuation_methodology="EV/EBITDA Comparable Multiples",
            acquisition_date=date(2024, 9, 5),
            currency="USD",
            local_cost_basis=Decimal("36000000.00"),
            usd_cost_basis=Decimal("36000000.00"),
            prior_usd_cost_basis=Decimal("36000000.00"),
            prior_usd_fair_value=Decimal("44500000.00"),
            local_fair_value=Decimal("46800000.00"),
            fx_rate_to_usd=Decimal("1.0000"),
            usd_fair_value=Decimal("46800000.00"),
            excused_partner_ids=["LP-02"],
        ),
        PortfolioInvestment(
            investment_id="INV-05",
            company_name="Veridian Grid Storage",
            sector="Energy Transition",
            geography="United States",
            fair_value_level=FairValueLevel.LEVEL_1,
            valuation_methodology="NASDAQ Closing Price (Unadjusted Quote)",
            acquisition_date=date(2025, 2, 12),
            currency="USD",
            local_cost_basis=Decimal("26000000.00"),
            usd_cost_basis=Decimal("26000000.00"),
            prior_usd_cost_basis=Decimal("32000000.00"),
            prior_usd_fair_value=Decimal("36000000.00"),
            local_fair_value=Decimal("34900000.00"),
            fx_rate_to_usd=Decimal("1.0000"),
            usd_fair_value=Decimal("34900000.00"),
            realized_proceeds_qtd=Decimal("6000000.00"),
            recallable_distribution_qtd=Decimal("6000000.00"),
        ),
        PortfolioInvestment(
            investment_id="INV-06",
            company_name="Apex Freight Logistics",
            sector="Supply Chain & Logistics",
            geography="United States",
            fair_value_level=FairValueLevel.LEVEL_2,
            valuation_methodology="Recent Transaction Price (Calibrated Entry)",
            acquisition_date=date(2026, 8, 1),
            currency="USD",
            local_cost_basis=Decimal("24000000.00"),
            usd_cost_basis=Decimal("24000000.00"),
            prior_usd_cost_basis=Decimal("0.00"),
            prior_usd_fair_value=Decimal("0.00"),
            local_fair_value=Decimal("24000000.00"),
            fx_rate_to_usd=Decimal("1.0000"),
            usd_fair_value=Decimal("24000000.00"),
        ),
    ]

    snapshot = FundSnapshot(
        as_of_date=date(2026, 9, 30),
        quarter_start_date=date(2026, 7, 1),
        quarter_label="Q3 2026",
        lpa=lpa,
        partners=partners,
        side_letters=side_letters,
        investments=investments,
        beginning_cash=Decimal("4850000.00"),
        ending_cash_gl=Decimal("12050000.00"),  # Updated consistently in pipeline after fees/expenses
        fund_expenses_qtd=Decimal("215000.00"),
        interest_income_qtd=Decimal("41250.00"),
        broken_deal_expense_unbooked=Decimal("87500.00"),
        monitoring_fees_qtd=Decimal("420000.00"),
        prior_fee_offset_carryforward=Decimal("0.00"),
        org_expenses_itd=Decimal("1420000.00"),
        liabilities_gl=Decimal("0.00"),
        prior_cumulative_distributions_to_lps=Decimal("17640000.00"),
        prior_realized_carry_distributed=Decimal("0.00"),
    )

    events = [
        CapitalEvent(
            event_id="CALL-2026-Q3-06",
            event_type="CALL",
            event_date=date(2026, 7, 20),
            due_date=date(2026, 8, 1),
            investment_id="INV-06",
            deal_amount=Decimal("24000000.00"),
            fee_and_expense_amount=Decimal("1200000.00"),
            total_amount=Decimal("25200000.00"),
            description="Capital Call #6 — Acquisition of Apex Freight Logistics + Q3 Fund Fees & Expenses",
        ),
        CapitalEvent(
            event_id="DIST-2026-Q3-03",
            event_type="DISTRIBUTION",
            event_date=date(2026, 9, 10),
            due_date=date(2026, 9, 15),
            investment_id="INV-01",
            total_amount=Decimal("18000000.00"),
            return_of_capital_amount=Decimal("12000000.00"),
            realized_gain_amount=Decimal("6000000.00"),
            is_recallable=True,  # $6,000,000 recallable portion tracked on INV-05
            description="Distribution #3 — Helios Cloud Partial Realization & Veridian Recallable Proceeds",
        ),
    ]

    return snapshot, events


def _write_pdf(path: Path, title: str, subtitle: str, paragraphs: list[str], table_rows: list[list[str]] | None = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    doc = SimpleDocTemplate(str(path), pagesize=LETTER, topMargin=40, bottomMargin=40, leftMargin=45, rightMargin=45)
    styles = getSampleStyleSheet()
    h1 = ParagraphStyle("H1", parent=styles["Heading1"], textColor=colors.HexColor("#0F2537"), fontSize=15, spaceAfter=4)
    sub = ParagraphStyle("Sub", parent=styles["Normal"], textColor=colors.HexColor("#475569"), fontSize=9.5, spaceAfter=12)
    body = ParagraphStyle("Body", parent=styles["Normal"], fontSize=9.5, leading=13, spaceAfter=6)

    story = [Paragraph(title, h1), Paragraph(subtitle, sub)]
    for text in paragraphs:
        story.append(Paragraph(text, body))
    if table_rows:
        story.append(Spacer(1, 8))
        tbl = Table(table_rows, repeatRows=1)
        tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0F2537")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                    ("ALIGN", (-1, 1), (-1, -1), "RIGHT"),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                ]
            )
        )
        story.append(tbl)
    doc.build(story)


def generate_synthetic_artifacts(
    data_dir: Path,
    snapshot: FundSnapshot,
    events: list[CapitalEvent],
) -> dict[str, Path]:
    """Generate synthetic PDF notices and 3-way reconciliation CSV feeds."""
    notices_dir = data_dir / "notices"
    feeds_dir = data_dir / "feeds"
    notices_dir.mkdir(parents=True, exist_ok=True)
    feeds_dir.mkdir(parents=True, exist_ok=True)

    weights = {p.partner_id: p.commitment for p in snapshot.partners}
    call_event = events[0]
    dist_event = events[1]
    call_allocs = largest_remainder_allocate(call_event.total_amount, weights)
    dist_allocs = largest_remainder_allocate(dist_event.total_amount, weights)

    call_pdf = notices_dir / "capital_call_06_q3_2026.pdf"
    call_rows = [["Partner ID", "Partner Name", "Commitment ($)", "Call Amount ($)"]]
    for p in snapshot.partners:
        call_rows.append([p.partner_id, p.name, f"${p.commitment:,.2f}", f"${call_allocs[p.partner_id]:,.2f}"])
    call_rows.append(["TOTAL", "All Partners", f"${snapshot.lpa.total_target_commitment:,.2f}", f"${call_event.total_amount:,.2f}"])
    _write_pdf(
        call_pdf,
        "CAPITAL CALL NOTICE #6 — MERIDIAN BUYOUT FUND IV, L.P.",
        f"Notice ID: {call_event.event_id}  |  Notice Date: {call_event.event_date}  |  Due Date: {call_event.due_date}",
        [
            "Total Capital Call Amount: $25,200,000.00",
            "Purpose: Acquisition of Apex Freight Logistics (INV-06) ($24,000,000.00) and Q3 Fund Fees & Expenses ($1,200,000.00).",
            "Wire Instructions: JPMorgan Chase Bank, N.A., ABA 021000021, Account: Meridian Buyout Fund IV Collection.",
        ],
        call_rows,
    )

    dist_pdf = notices_dir / "distribution_03_q3_2026.pdf"
    dist_rows = [["Partner ID", "Partner Name", "Commitment ($)", "Distribution ($)"]]
    for p in snapshot.partners:
        dist_rows.append([p.partner_id, p.name, f"${p.commitment:,.2f}", f"${dist_allocs[p.partner_id]:,.2f}"])
    dist_rows.append(["TOTAL", "All Partners", f"${snapshot.lpa.total_target_commitment:,.2f}", f"${dist_event.total_amount:,.2f}"])
    _write_pdf(
        dist_pdf,
        "DISTRIBUTION NOTICE #3 — MERIDIAN BUYOUT FUND IV, L.P.",
        f"Notice ID: {dist_event.event_id}  |  Notice Date: {dist_event.event_date}  |  Value Date: {dist_event.due_date}",
        [
            "Total Distribution Amount: $18,000,000.00",
            "Composition: $12,000,000.00 Return of Capital ($6,000,000.00 Recallable from Veridian Grid Storage INV-05) and $6,000,000.00 Realized Gain from Helios Cloud (INV-01).",
        ],
        dist_rows,
    )

    sl_pdf = notices_dir / "side_letter_excerpts.pdf"
    _write_pdf(
        sl_pdf,
        "SIDE LETTER COMPLIANCE SUMMARY — MERIDIAN BUYOUT FUND IV, L.P.",
        "Effective Q3 2026 (Post-Step-Down Period)",
        [
            "LP-01 (Sample Public Retirement Fund): Management fee reduced to 1.50% during Investment Period and 1.25% post-step-down.",
            "LP-02 (Nordic Sovereign Pension Fund): Excuse right exercised on INV-04 (Vanguard Defense Systems) under ESG Defense Exclusion.",
            "LP-05 (Sample Teachers Pension Trust): Management fee reduced to 1.75% during Investment Period and 1.40% post-step-down.",
        ],
    )

    # Adversarial Trap PDF: partner table sums $10,000 less than stated $25,200,000.00 total
    trap_pdf = notices_dir / "capital_call_corrupted_trap.pdf"
    trap_rows = [["Partner ID", "Partner Name", "Commitment ($)", "Call Amount ($)"]]
    for p in snapshot.partners:
        amt = call_allocs[p.partner_id] - (Decimal("10000.00") if p.partner_id == "LP-01" else Decimal("0.00"))
        trap_rows.append([p.partner_id, p.name, f"${p.commitment:,.2f}", f"${amt:,.2f}"])
    trap_rows.append(["TOTAL", "Printed Total (Corrupted OCR)", f"${snapshot.lpa.total_target_commitment:,.2f}", "$25,200,000.00"])
    _write_pdf(
        trap_pdf,
        "CAPITAL CALL NOTICE #6 (CORRUPTED OCR TRAP) — MERIDIAN BUYOUT FUND IV, L.P.",
        f"Notice ID: CALL-2026-Q3-TRAP  |  Notice Date: {call_event.event_date}  |  Due Date: {call_event.due_date}",
        [
            "Total Capital Call Amount: $25,200,000.00",
            "Adversarial Test Notice: LP-01 line amount intentionally understated by $10,000.00 to test cross-foot control.",
        ],
        trap_rows,
    )

    # Generate 3-way reconciliation CSV feeds
    ledger_rows: list[LedgerRow] = []
    bank_rows: list[BankWireRow] = []
    for p in snapshot.partners:
        expected = call_allocs[p.partner_id]
        ledger_rows.append(
            LedgerRow(
                entry_id=f"GL-CALL-{p.partner_id}",
                posting_date=date(2026, 8, 1),
                account_code="1010-CASH",
                account_name="Fund Operating Cash",
                reference_id=call_event.event_id,
                counterparty_id=p.partner_id,
                amount=expected,
                description=f"Capital Call #6 receivable settled - {p.name}",
            )
        )
        if p.partner_id == "LP-01":
            # Split wire: two same-day wires summing to exact $5,040,000.00
            w1 = Decimal("3000000.00")
            w2 = expected - w1
            bank_rows.append(
                BankWireRow(
                    wire_id="BW-LP01-A",
                    initiated_date=date(2026, 8, 1),
                    value_date=date(2026, 8, 1),
                    counterparty_id="LP-01",
                    counterparty_name=p.name,
                    reference_id=call_event.event_id,
                    direction="INFLOW",
                    amount=w1,
                    bank_memo="Sample Retirement Fund Wire Tranche 1/2 CALL-2026-Q3-06",
                )
            )
            bank_rows.append(
                BankWireRow(
                    wire_id="BW-LP01-B",
                    initiated_date=date(2026, 8, 1),
                    value_date=date(2026, 8, 1),
                    counterparty_id="LP-01",
                    counterparty_name=p.name,
                    reference_id=call_event.event_id,
                    direction="INFLOW",
                    amount=w2,
                    bank_memo="Sample Retirement Fund Wire Tranche 2/2 CALL-2026-Q3-06",
                )
            )
        elif p.partner_id == "LP-04":
            # BRK-001: $35 intermediary bank wire fee short-pay
            bank_rows.append(
                BankWireRow(
                    wire_id="BW-LP04",
                    initiated_date=date(2026, 8, 1),
                    value_date=date(2026, 8, 1),
                    counterparty_id="LP-04",
                    counterparty_name=p.name,
                    reference_id=call_event.event_id,
                    direction="INFLOW",
                    amount=expected - Decimal("35.00"),
                    bank_memo="Zurich FoF Wire less $35.00 correspondent fee",
                )
            )
        elif p.partner_id == "LP-07":
            # BRK-002: T+1 Timing difference across quarter-end
            bank_rows.append(
                BankWireRow(
                    wire_id="BW-LP07",
                    initiated_date=date(2026, 9, 30),
                    value_date=date(2026, 10, 1),
                    counterparty_id="LP-07",
                    counterparty_name=p.name,
                    reference_id=call_event.event_id,
                    direction="INFLOW",
                    amount=expected,
                    bank_memo="Kestrel FO Wire initiated 2026-09-30 value 2026-10-01",
                )
            )
        elif p.partner_id == "LP-08":
            # BRK-003: $125,000 short-pay overdue > 5 days (SLA breach)
            bank_rows.append(
                BankWireRow(
                    wire_id="BW-LP08",
                    initiated_date=date(2026, 9, 22),
                    value_date=date(2026, 9, 22),
                    counterparty_id="LP-08",
                    counterparty_name=p.name,
                    reference_id=call_event.event_id,
                    direction="INFLOW",
                    amount=expected - Decimal("125000.00"),
                    bank_memo="Apex Multi-Asset partial settlement (-$125,000 shortfall)",
                )
            )
        else:
            bank_rows.append(
                BankWireRow(
                    wire_id=f"BW-{p.partner_id}",
                    initiated_date=date(2026, 8, 1),
                    value_date=date(2026, 8, 1),
                    counterparty_id=p.partner_id,
                    counterparty_name=p.name,
                    reference_id=call_event.event_id,
                    direction="INFLOW",
                    amount=expected,
                    bank_memo=f"{p.name} Call #6 settlement",
                )
            )

    # BRK-004: Unbooked broken-deal legal wire $87,500 in Bank, missing from Admin GL
    bank_rows.append(
        BankWireRow(
            wire_id="BW-BROKEN-DEAL-01",
            initiated_date=date(2026, 9, 28),
            value_date=date(2026, 9, 28),
            counterparty_id="VENDOR-ST",
            counterparty_name="Simpson Thacher LLP",
            reference_id="EXP-BROKEN-DEAL-Q3",
            direction="OUTFLOW",
            amount=Decimal("87500.00"),
            bank_memo="Project Atlas broken-deal legal diligence invoice #ST-9941",
        )
    )

    # BRK-006: Immaterial rounding difference $2.40 (<= $5.00 threshold)
    ledger_rows.append(
        LedgerRow(
            entry_id="GL-INT-Q3",
            posting_date=date(2026, 9, 30),
            account_code="4050-INT",
            account_name="Money Market Interest Income",
            reference_id="INT-MM-Q3-2026",
            counterparty_id="BANK-JPM",
            amount=Decimal("41250.00"),
            description="Q3 Money Market sweep interest accrual",
        )
    )
    bank_rows.append(
        BankWireRow(
            wire_id="BW-INT-Q3",
            initiated_date=date(2026, 9, 30),
            value_date=date(2026, 9, 30),
            counterparty_id="BANK-JPM",
            counterparty_name="JPMorgan Sweep Account",
            reference_id="INT-MM-Q3-2026",
            direction="INFLOW",
            amount=Decimal("41247.60"),
            bank_memo="JPM Money Market interest credit (rounding $2.40)",
        )
    )

    # Custodian positions (with BRK-005 stale EUR/USD FX on INV-03)
    custodian_rows: list[CustodianRow] = []
    for inv in snapshot.investments:
        if inv.investment_id == "INV-03":
            stale_fx = Decimal("1.0920")
            stale_usd = q_cents(inv.local_fair_value * stale_fx)
            custodian_rows.append(
                CustodianRow(
                    custodian_id="CUST-BNY",
                    as_of_date=snapshot.as_of_date,
                    asset_id=inv.investment_id,
                    asset_name=inv.company_name,
                    local_currency=inv.currency,
                    local_value=inv.local_fair_value,
                    fx_rate_used=stale_fx,
                    usd_value=stale_usd,
                    reference_id=f"POS-{inv.investment_id}",
                )
            )
        else:
            custodian_rows.append(
                CustodianRow(
                    custodian_id="CUST-BNY",
                    as_of_date=snapshot.as_of_date,
                    asset_id=inv.investment_id,
                    asset_name=inv.company_name,
                    local_currency=inv.currency,
                    local_value=inv.local_fair_value,
                    fx_rate_used=inv.fx_rate_to_usd,
                    usd_value=inv.usd_fair_value,
                    reference_id=f"POS-{inv.investment_id}",
                )
            )

    gl_path = feeds_dir / "admin_gl.csv"
    with gl_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(LedgerRow.model_fields.keys()))
        w.writeheader()
        for row in ledger_rows:
            w.writerow(row.model_dump(mode="json"))

    cust_path = feeds_dir / "custodian_positions.csv"
    with cust_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(CustodianRow.model_fields.keys()))
        w.writeheader()
        for row in custodian_rows:
            w.writerow(row.model_dump(mode="json"))

    bank_path = feeds_dir / "bank_wires.csv"
    with bank_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(BankWireRow.model_fields.keys()))
        w.writeheader()
        for row in bank_rows:
            w.writerow(row.model_dump(mode="json"))

    return {
        "call_pdf": call_pdf,
        "dist_pdf": dist_pdf,
        "side_letter_pdf": sl_pdf,
        "trap_pdf": trap_pdf,
        "admin_gl": gl_path,
        "custodian_positions": cust_path,
        "bank_wires": bank_path,
    }
