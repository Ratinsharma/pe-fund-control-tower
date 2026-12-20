"""Auditor-ready Excel & PDF Fee Verification Exception Reports (CWE-1236 safe, native Decimal)."""

from __future__ import annotations

from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from reportlab.lib import colors
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from pe_control_tower.reporting.excel_workpaper import safe_excel_text
from pe_control_tower.schemas.verification import FeeVerificationReport


def build_fee_exception_excel(report: FeeVerificationReport, out_path: Path) -> Path:
    """Write a native-Decimal, CWE-1236-safe Excel Exception Report."""
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook()

    ws1 = wb.active
    ws1.title = "1_Executive_Summary"
    navy = PatternFill("solid", fgColor="0F2537")
    hdr_font = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
    title_font = Font(name="Calibri", size=13, bold=True, color="0F2537")
    thin = Border(
        left=Side(style="thin", color="CBD5E1"),
        right=Side(style="thin", color="CBD5E1"),
        top=Side(style="thin", color="CBD5E1"),
        bottom=Side(style="thin", color="CBD5E1"),
    )
    fmt_curr = '#,##0.00;(#,##0.00);"-"'

    ws1["A1"] = safe_excel_text(f"{report.fund_name} — Fee Verification Exception Report ({report.period_label})")
    ws1["A1"].font = title_font
    ws1["A2"] = safe_excel_text(report.non_reliance_notice)
    ws1["A3"] = safe_excel_text(f"Run ID: {report.run_id} | Perspective: {report.perspective} | Amendment Status: {report.amendment_status.value}")
    ws1["A4"] = safe_excel_text(f"Manifest SHA-256: {report.manifest_sha256}")

    summary_rows = [
        ("Items Checked", report.items_checked),
        ("VERIFIED_FULL", report.verified_full_count),
        ("ROUNDING_CONVENTION_DELTA", report.rounding_delta_count),
        ("DISAGREEMENT (Material)", report.disagreement_count),
        ("PARTIAL", report.partial_count),
        ("NOT_EVALUATED", report.not_evaluated_count),
        ("Total Reported ($)", report.total_reported),
        ("Total Expected ($)", report.total_expected),
        ("Total Material Variance ($)", report.total_material_variance),
        ("Total Rounding Delta ($)", report.total_rounding_delta),
    ]
    for r_idx, (label, val) in enumerate(summary_rows, start=6):
        c1 = ws1.cell(row=r_idx, column=1, value=safe_excel_text(label))
        c1.font = Font(name="Calibri", size=10, bold=True)
        c1.border = thin
        c2 = ws1.cell(row=r_idx, column=2, value=val)
        c2.border = thin
        if "$" in label:
            c2.number_format = fmt_curr

    ws2 = wb.create_sheet("2_Item_Exceptions")
    headers = [
        "Item ID",
        "Partner ID",
        "Category",
        "Reported ($)",
        "Expected ($)",
        "Variance ($)",
        "Coverage",
        "Bucket",
        "Blocking Flags",
        "LPA Clause",
        "SEC Pattern",
        "Source Cell",
        "Explanation",
    ]
    for col_idx, h in enumerate(headers, start=1):
        c = ws2.cell(row=1, column=col_idx, value=safe_excel_text(h))
        c.fill = navy
        c.font = hdr_font
        c.alignment = Alignment(horizontal="center", vertical="center")
        c.border = thin

    for r_idx, it in enumerate(report.items, start=2):
        vals = [
            safe_excel_text(it.item_id),
            safe_excel_text(it.partner_id),
            safe_excel_text(it.category.value),
            it.reported_amount,
            it.expected_amount,
            it.variance,
            safe_excel_text(it.coverage_status.value),
            safe_excel_text(it.variance_bucket.value),
            safe_excel_text(", ".join(f.value for f in it.blocking_flags)),
            safe_excel_text(it.lpa_clause_ref),
            safe_excel_text(it.sec_pattern_tag or ""),
            safe_excel_text(
                f"{it.source_ref.file_name}:{it.source_ref.sheet_name}!{it.source_ref.cell_ref}"
                if it.source_ref
                else ""
            ),
            safe_excel_text(it.explanation),
        ]
        for col_idx, v in enumerate(vals, start=1):
            c = ws2.cell(row=r_idx, column=col_idx, value=v)
            c.border = thin
            if col_idx in (4, 5, 6) and v is not None:
                c.number_format = fmt_curr

    for ws in (ws1, ws2):
        for col in ws.columns:
            letter = get_column_letter(col[0].column)
            longest = max((len(str(cell.value or "")) for cell in col), default=10)
            ws.column_dimensions[letter].width = max(12, min(longest + 4, 48))

    wb.save(out)
    return out


def build_fee_exception_pdf(report: FeeVerificationReport, out_path: Path) -> Path:
    """Render an auditor-ready PDF Exception Report with Non-Reliance banner & SHA-256."""
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    doc = SimpleDocTemplate(
        str(out), pagesize=LETTER, topMargin=36, bottomMargin=36, leftMargin=40, rightMargin=40
    )
    styles = getSampleStyleSheet()
    h1 = ParagraphStyle("H1", parent=styles["Heading1"], textColor=colors.HexColor("#0F2537"), fontSize=14, spaceAfter=4)
    sub = ParagraphStyle("Sub", parent=styles["Normal"], textColor=colors.HexColor("#475569"), fontSize=8.5, spaceAfter=8)
    warn = ParagraphStyle(
        "Warn",
        parent=styles["Normal"],
        backColor=colors.HexColor("#FEF3C7"),
        borderColor=colors.HexColor("#D97706"),
        borderWidth=0.75,
        borderPadding=6,
        textColor=colors.HexColor("#78350F"),
        fontSize=8.5,
        spaceAfter=10,
    )
    body = ParagraphStyle("Body", parent=styles["Normal"], fontSize=8.5, leading=12, spaceAfter=6)

    story = [
        Paragraph(f"Fee Verification Exception Report — {report.fund_name} ({report.period_label})", h1),
        Paragraph(
            f"Run ID: {report.run_id} | Perspective: {report.perspective} | "
            f"Amendment Status: {report.amendment_status.value} | Manifest SHA-256: {report.manifest_sha256[:20]}...",
            sub,
        ),
        Paragraph(f"<b>NON-RELIANCE OVERSIGHT EVIDENCE:</b> {report.non_reliance_notice}", warn),
        Paragraph(
            f"<b>Summary:</b> Checked {report.items_checked} items — "
            f"VERIFIED_FULL={report.verified_full_count}, "
            f"ROUNDING_DELTA={report.rounding_delta_count} (${report.total_rounding_delta:,.2f}), "
            f"DISAGREEMENT={report.disagreement_count} (${report.total_material_variance:,.2f}), "
            f"NOT_EVALUATED={report.not_evaluated_count}.",
            body,
        ),
        Spacer(1, 6),
    ]

    table_data = [["Item", "Partner", "Reported", "Expected", "Variance", "Coverage / Bucket", "SEC Tag"]]
    for it in report.items:
        exp_str = f"${it.expected_amount:,.2f}" if it.expected_amount is not None else "N/A"
        var_str = f"${it.variance:,.2f}" if it.variance is not None else "N/A"
        table_data.append([
            it.item_id,
            it.partner_id,
            f"${it.reported_amount:,.2f}",
            exp_str,
            var_str,
            f"{it.coverage_status.value} / {it.variance_bucket.value}",
            it.sec_pattern_tag or "-",
        ])

    tbl = Table(table_data, repeatRows=1)
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0F2537")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 7.5),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                ("ALIGN", (2, 1), (4, -1), "RIGHT"),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(tbl)

    if report.audit_inquiry_letters:
        story.append(Spacer(1, 12))
        story.append(Paragraph("<b>Pre-Drafted LP-to-GP Audit Inquiry Letters</b>", body))
        for letter in report.audit_inquiry_letters:
            story.append(
                Paragraph(
                    f"<b>{letter.inquiry_id} — {letter.subject}</b> (Impact: ${letter.dollar_impact:,.2f})<br/>"
                    + letter.body_markdown.replace("\n", "<br/>"),
                    body,
                )
            )

    doc.build(story)
    return out
