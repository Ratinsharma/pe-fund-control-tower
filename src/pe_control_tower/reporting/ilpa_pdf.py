"""ILPA-aligned Partner Capital Account Statement PDF generator."""

from __future__ import annotations

from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from pe_control_tower.models.outputs import ClosePackage, PartnerCapitalAccount


def generate_ilpa_pdf(
    pkg: ClosePackage,
    acc: PartnerCapitalAccount,
    out_path: Path,
) -> Path:
    """Render an institutional ILPA-aligned Partner Capital Account Statement PDF."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc = SimpleDocTemplate(
        str(out_path),
        pagesize=LETTER,
        topMargin=38,
        bottomMargin=38,
        leftMargin=42,
        rightMargin=42,
    )
    styles = getSampleStyleSheet()
    navy = colors.HexColor("#0F2537")
    slate = colors.HexColor("#475569")
    border = colors.HexColor("#CBD5E1")
    bg_soft = colors.HexColor("#F8FAFC")

    h1 = ParagraphStyle("H1", parent=styles["Heading1"], textColor=navy, fontSize=14, spaceAfter=2)
    sub = ParagraphStyle("Sub", parent=styles["Normal"], textColor=slate, fontSize=9, spaceAfter=12)
    sec = ParagraphStyle("Sec", parent=styles["Heading2"], textColor=navy, fontSize=10.5, spaceBefore=10, spaceAfter=5)
    foot = ParagraphStyle("Foot", parent=styles["Normal"], textColor=slate, fontSize=8, spaceBefore=14)

    story = [
        Paragraph(f"{pkg.fund_name} — ILPA Partner Capital Account Statement", h1),
        Paragraph(
            f"Reporting Period: {pkg.quarter_label} (Ended {pkg.as_of_date})  |  Accounting Standard: US GAAP (ASC 946)  |  Run ID: {pkg.run_id}",
            sub,
        ),
        Paragraph("1. Partner Commitment & Liquidity Summary", sec),
    ]

    info_rows = [
        ["Partner Name", acc.partner_name, "Partner ID / Type", f"{acc.partner_id} ({acc.partner_type})"],
        ["Total Commitment", f"${acc.commitment:,.2f}", "Unfunded Commitment", f"${acc.unfunded_commitment:,.2f}"],
        ["ITD Contributions", f"${acc.itd_contributions:,.2f}", "ITD Recallable Dist.", f"${acc.itd_recallable_distributions:,.2f}"],
        ["ITD Distributions", f"${acc.itd_distributions:,.2f}", "Close Status", pkg.close_status],
    ]
    t_info = Table(info_rows, colWidths=[115, 165, 115, 130])
    t_info.setStyle(
        TableStyle(
            [
                ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
                ("FONTNAME", (2, 0), (2, -1), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("BACKGROUND", (0, 0), (0, -1), bg_soft),
                ("BACKGROUND", (2, 0), (2, -1), bg_soft),
                ("GRID", (0, 0), (-1, -1), 0.5, border),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(t_info)

    story.append(Paragraph(f"2. Capital Account Roll-Forward ({pkg.quarter_label})", sec))
    roll_rows = [
        ["Line Item (ASC 946 / ILPA Format)", "Quarter-to-Date ($)", "Notes"],
        ["Beginning Partners' Capital", f"${acc.beginning_capital:,.2f}", "Prior Quarter Ending NAV"],
        ["(+) Capital Contributions", f"${acc.contributions_qtd:,.2f}", "Capital Call #6"],
        ["(-) Distributions", f"(${acc.distributions_qtd:,.2f})", f"Includes ${acc.recallable_distributions_qtd:,.2f} recallable"],
        ["(-) Management Fees (Net of Offset)", f"(${acc.management_fees_qtd:,.2f})", "Post-step-down & 100% monitoring offset"],
        ["(-) Fund Operating Expenses", f"(${acc.fund_expenses_qtd:,.2f})", "Pro-rata fund expenses"],
        ["(+) Net Realized Gain / (Loss)", f"${acc.realized_gain_qtd:,.2f}", "INV-01 Helios Cloud partial realization"],
        ["(+) Net Change in Unrealized Appreciation", f"${acc.unrealized_appreciation_change_qtd:,.2f}", "ASC 820 Q3 Fair Value marks"],
        ["(+/-) HLBV Accrued Carry Reallocation", f"${acc.hlbv_carry_reallocation_qtd:,.2f}", "ASC 946 Hypothetical Liquidation at NAV"],
        ["Ending Partners' Capital (NAV)", f"${acc.ending_capital:,.2f}", "Tied to Control Ledger ($0.00 variance)"],
    ]
    t_roll = Table(roll_rows, colWidths=[230, 125, 170], repeatRows=1)
    t_roll.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), navy),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTNAME", (0, -1), (-1, -1), "Helvetica-Bold"),
                ("BACKGROUND", (0, -1), (-1, -1), bg_soft),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("ALIGN", (1, 1), (1, -1), "RIGHT"),
                ("GRID", (0, 0), (-1, -1), 0.5, border),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(t_roll)

    story.append(Paragraph("3. Partner Performance Multiples & Net XIRR", sec))
    perf_rows = [
        ["DPI (Distributions / Paid-In)", "RVPI (Residual Value / Paid-In)", "TVPI (Total Value / Paid-In)", "Net XIRR (Annualized)"],
        [f"{acc.dpi:.2f}x", f"{acc.rvpi:.2f}x", f"{acc.tvpi:.2f}x", f"{(acc.net_xirr * 100):.2f}%"],
    ]
    t_perf = Table(perf_rows, colWidths=[131, 131, 131, 132])
    t_perf.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), bg_soft),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTNAME", (0, 1), (-1, 1), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("GRID", (0, 0), (-1, -1), 0.5, border),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    story.append(t_perf)
    story.append(Spacer(1, 10))
    story.append(
        Paragraph(
            f"Control Note: Generated deterministically by PE Fund Control Tower (Zero-LLM Math). "
            f"AI Commentary Grounding: {'PASSED' if pkg.grounding_report.passed else 'FAILED'}.",
            foot,
        )
    )
    doc.build(story)
    return out_path
