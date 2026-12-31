"""Auditor-ready Excel & PDF Fee Verification Exception Reports (CWE-1236, Multi-Currency, NDA Anonymization)."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from reportlab.lib import colors
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from pe_control_tower.core.fee_verifier import currency_symbol
from pe_control_tower.reporting.excel_workpaper import safe_excel_text
from pe_control_tower.schemas.verification import FeeVerificationReport


def _mask_partner(partner_id: str, anonymize: bool) -> str:
    return f"Redacted-{partner_id}" if anonymize else partner_id


def _mask_text(text: str, partner_id: str, anonymize: bool) -> str:
    if not anonymize:
        return text
    return text.replace(partner_id, f"Redacted-{partner_id}")


def build_fee_exception_excel(
    report: FeeVerificationReport,
    out_path: Path,
    *,
    anonymize: bool = False,
) -> Path:
    """Write a native-Decimal, CWE-1236-safe Excel Exception Report with ILPA v2.0 tab."""
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook()

    csym = currency_symbol(report.currency)
    fmt_curr = f'"{csym}"#,##0.00;("{csym}"#,##0.00);"-"'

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

    fund_label = "Confidential Private Fund (Anonymized)" if anonymize else report.fund_name
    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    ws1["A1"] = safe_excel_text(f"{fund_label} — Fee Verification Exception Report ({report.period_label})")
    ws1["A1"].font = title_font
    ws1["A2"] = safe_excel_text(report.non_reliance_notice)
    ws1["A3"] = safe_excel_text(
        f"Run ID: {report.run_id} | Currency: {report.currency} | Perspective: {report.perspective} | "
        f"Status: {report.verification_status.value} | Amendments: {report.amendment_status.value}"
    )
    ws1["A4"] = safe_excel_text(f"Generated: {generated_at} | Manifest SHA-256: {report.manifest_sha256}")

    last_item_row = max(len(report.items) + 1, 2)
    # Column N is 1, 0, or -1. SUMPRODUCT (comma form) is an ordinary formula:
    # blanks and text count as zero, and Excel does not need an array entry.
    signed_reported = (
        f"=SUMPRODUCT('2_Item_Exceptions'!D2:D{last_item_row},'2_Item_Exceptions'!N2:N{last_item_row})"
        if report.items
        else report.total_reported
    )
    signed_expected = (
        f"=SUMPRODUCT('2_Item_Exceptions'!E2:E{last_item_row},'2_Item_Exceptions'!N2:N{last_item_row})"
        if report.items
        else report.total_expected
    )
    if report.items and all(it.expected_amount is None for it in report.items):
        signed_expected = "Not known"
    summary_rows = [
        ("Items Checked", f"=COUNTA('2_Item_Exceptions'!A2:A{last_item_row})" if report.items else 0),
        ("VERIFIED_FULL", f"=COUNTIF('2_Item_Exceptions'!G2:G{last_item_row},\"VERIFIED_FULL\")" if report.items else 0),
        ("ROUNDING_CONVENTION_DELTA", f"=COUNTIF('2_Item_Exceptions'!H2:H{last_item_row},\"ROUNDING_CONVENTION_DELTA\")" if report.items else 0),
        ("DISAGREEMENT (Material)", f"=COUNTIF('2_Item_Exceptions'!G2:G{last_item_row},\"DISAGREEMENT\")" if report.items else 0),
        ("PARTIAL", f"=COUNTIF('2_Item_Exceptions'!G2:G{last_item_row},\"PARTIAL\")" if report.items else 0),
        ("NOT_EVALUATED", f"=COUNTIF('2_Item_Exceptions'!G2:G{last_item_row},\"NOT_EVALUATED\")" if report.items else 0),
        (f"Total Reported ({report.currency})", signed_reported),
        (f"Total Expected ({report.currency})", signed_expected),
        (f"Total Material Variance ({report.currency})", report.total_material_variance),
        (f"Total Rounding Delta ({report.currency})", report.total_rounding_delta),
        (f"Gross Material Variance - Abs ({report.currency})", report.total_abs_material_variance),
    ]
    for r_idx, (label, val) in enumerate(summary_rows, start=6):
        c1 = ws1.cell(row=r_idx, column=1, value=safe_excel_text(label))
        c1.font = Font(name="Calibri", size=10, bold=True)
        c1.border = thin
        c2 = ws1.cell(row=r_idx, column=2, value=val)
        c2.border = thin
        if f"({report.currency})" in label:
            c2.number_format = fmt_curr

    ws2 = wb.create_sheet("2_Item_Exceptions")
    headers = [
        "Item ID",
        "Partner ID",
        "Category",
        f"Reported ({report.currency})",
        f"Expected ({report.currency})",
        f"Variance ({report.currency})",
        "Coverage",
        "Bucket",
        "Blocking Flags",
        "LPA Clause",
        "Formula Tie-Out",
        "Source Cell",
        "Explanation",
        "Counts in total",
    ]
    for col_idx, h in enumerate(headers, start=1):
        c = ws2.cell(row=1, column=col_idx, value=safe_excel_text(h))
        c.fill = navy
        c.font = hdr_font
        c.alignment = Alignment(horizontal="center", vertical="center")
        c.border = thin

    for r_idx, it in enumerate(report.items, start=2):
        pid_disp = _mask_partner(it.partner_id, anonymize)
        var_formula = f"=ROUND(D{r_idx}-E{r_idx},2)" if it.expected_amount is not None else None
        tie_formula = f'=IF(E{r_idx}="","N/A",ROUND(D{r_idx}-E{r_idx}-F{r_idx},2))'
        vals = [
            safe_excel_text(it.item_id),
            safe_excel_text(pid_disp),
            safe_excel_text(it.category.value),
            it.reported_amount,
            it.expected_amount,
            var_formula,
            safe_excel_text(it.coverage_status.value),
            safe_excel_text(it.variance_bucket.value),
            safe_excel_text(", ".join(f.value for f in it.blocking_flags)),
            safe_excel_text(it.lpa_clause_ref),
            tie_formula,
            safe_excel_text(
                f"{it.source_ref.file_name}:{it.source_ref.sheet_name}!{it.source_ref.cell_ref}"
                if it.source_ref
                else ""
            ),
            safe_excel_text(_mask_text(it.explanation, it.partner_id, anonymize)),
            int(it.counts_in_total),
        ]
        for col_idx, v in enumerate(vals, start=1):
            c = ws2.cell(row=r_idx, column=col_idx, value=v)
            c.border = thin
            if col_idx in (4, 5, 6, 11) and v is not None:
                c.number_format = fmt_curr

    if report.items:
        tot_r = len(report.items) + 2
        ws2.cell(row=tot_r, column=1, value="TOTAL").font = Font(name="Calibri", size=10, bold=True)
        total_formulas = {
            4: f"=SUMPRODUCT(D2:D{tot_r - 1},N2:N{tot_r - 1})",
            5: f"=SUMPRODUCT(E2:E{tot_r - 1},N2:N{tot_r - 1})",
            6: f"=SUMPRODUCT(F2:F{tot_r - 1},N2:N{tot_r - 1})",
        }
        for col_idx, formula in total_formulas.items():
            tc = ws2.cell(row=tot_r, column=col_idx, value=formula)
            tc.font = Font(name="Calibri", size=10, bold=True)
            tc.number_format = fmt_curr
            tc.border = thin

    # Tab 3: ILPA v2.0 Aligned Live-Formula Fee & Offset Schedule
    ws3 = wb.create_sheet("3_ILPA_v2_Fee_Schedule")
    ilpa_headers = [
        "Partner ID",
        "Fee Basis Type",
        f"Fee Base ({report.currency})",
        "Effective Annual Rate",
        "Day Fraction",
        f"Gross Fee ({report.currency})",
        f"Current Offset Share ({report.currency})",
        f"Prior Offset CF ({report.currency})",
        f"Applied Offset ({report.currency})",
        f"Ending Offset CF ({report.currency})",
        f"Waiver ({report.currency})",
        f"True-Up ({report.currency})",
        f"Net Expected Fee ({report.currency})",
        f"Decimal Engine Expected ({report.currency})",
        f"Excel vs Engine Diff ({report.currency})",
    ]
    for col_idx, h in enumerate(ilpa_headers, start=1):
        c = ws3.cell(row=1, column=col_idx, value=safe_excel_text(h))
        c.fill = navy
        c.font = hdr_font
        c.border = thin

    r3 = 2
    seen_fee_partners: set[str] = set()
    for it in report.items:
        if it.calculation_proof is None:
            continue
        if it.category.value == "FEE_OFFSET" and (
            it.partner_id in seen_fee_partners
            or any(
                o.partner_id == it.partner_id and o.category.value == "MANAGEMENT_FEE"
                for o in report.items
            )
        ):
            continue
        if it.category.value == "MANAGEMENT_FEE":
            seen_fee_partners.add(it.partner_id)
        p = it.calculation_proof
        is_split = p.fee_basis_type.startswith("SPLIT")
        gross_cell = p.gross_fee if is_split else f"=ROUND(C{r3}*D{r3}*E{r3},2)"
        applied_cell = f"=MIN(F{r3},ROUND(G{r3}+H{r3},2))"
        ending_cf_cell = f"=MAX(0,ROUND(G{r3}+H{r3}-I{r3},2))"
        net_cell = f"=MAX(0,ROUND(F{r3}-I{r3}-K{r3}+L{r3},2))"
        engine_val = (
            p.applied_offset if it.category.value == "FEE_OFFSET" else it.expected_amount
        )
        diff_cell = (
            f"=ROUND(I{r3}-N{r3},2)"
            if it.category.value == "FEE_OFFSET"
            else f"=ROUND(M{r3}-N{r3},2)"
        )
        row_vals = [
            safe_excel_text(_mask_partner(it.partner_id, anonymize)),
            safe_excel_text(p.fee_basis_type),
            p.fee_base_amount,
            p.annual_rate,
            p.day_fraction,
            gross_cell,
            p.current_offset_share,
            p.prior_carryforward_in,
            applied_cell,
            ending_cf_cell,
            p.fee_waiver_applied,
            p.true_up_adjustment,
            net_cell,
            engine_val,
            diff_cell,
        ]
        for col_idx, v in enumerate(row_vals, start=1):
            c = ws3.cell(row=r3, column=col_idx, value=v)
            c.border = thin
            if col_idx in (3, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15) and v is not None:
                c.number_format = fmt_curr
        r3 += 1

    for ws in (ws1, ws2, ws3):
        for col in ws.columns:
            letter = get_column_letter(col[0].column)
            longest = max((len(str(cell.value or "")) for cell in col), default=10)
            ws.column_dimensions[letter].width = max(12, min(longest + 4, 48))

    wb.save(out)
    return out


def build_fee_exception_pdf(
    report: FeeVerificationReport,
    out_path: Path,
    *,
    anonymize: bool = False,
) -> Path:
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

    csym = currency_symbol(report.currency)
    fund_label = "Confidential Private Fund (Anonymized)" if anonymize else report.fund_name

    var_summary = (
        f"gross {csym}{report.total_abs_material_variance:,.2f} / net {csym}{report.total_material_variance:,.2f}"
        if report.total_abs_material_variance != abs(report.total_material_variance)
        else f"{csym}{report.total_material_variance:,.2f}"
    )
    story = [
        Paragraph(f"Fee Verification Exception Report — {fund_label} ({report.period_label})", h1),
        Paragraph(
            f"Run ID: {report.run_id} | Currency: {report.currency} | Perspective: {report.perspective} | "
            f"Amendment Status: {report.amendment_status.value} | Manifest SHA-256: {report.manifest_sha256[:20]}...",
            sub,
        ),
        Paragraph(f"<b>NON-RELIANCE OVERSIGHT EVIDENCE:</b> {report.non_reliance_notice}", warn),
        Paragraph(
            f"<b>Summary:</b> Checked {report.items_checked} items — "
            f"VERIFIED_FULL={report.verified_full_count}, "
            f"ROUNDING_DELTA={report.rounding_delta_count} ({csym}{report.total_rounding_delta:,.2f}), "
            f"DISAGREEMENT={report.disagreement_count} ({var_summary}), "
            f"NOT_EVALUATED={report.not_evaluated_count}.",
            body,
        ),
        Spacer(1, 6),
    ]

    table_data = [["Item", "Partner", "Reported", "Expected", "Variance", "Coverage / Bucket", "Notes"]]
    for it in report.items:
        exp_str = f"{csym}{it.expected_amount:,.2f}" if it.expected_amount is not None else "N/A"
        var_str = f"{csym}{it.variance:,.2f}" if it.variance is not None else "N/A"
        table_data.append([
            it.item_id,
            _mask_partner(it.partner_id, anonymize),
            f"{csym}{it.reported_amount:,.2f}",
            exp_str,
            var_str,
            f"{it.coverage_status.value} / {it.variance_bucket.value}",
            it.lpa_clause_ref[:34],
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
        story.append(Paragraph("<b>Pre-Drafted LP-to-GP Inquiry Memoranda</b>", body))
        for letter in report.audit_inquiry_letters:
            subj = _mask_text(letter.subject, letter.partner_id, anonymize)
            btext = _mask_text(letter.body_markdown, letter.partner_id, anonymize)
            story.append(
                Paragraph(
                    f"<b>{letter.inquiry_id} — {subj}</b> (Impact: {csym}{letter.dollar_impact:,.2f})<br/>"
                    + btext.replace("\n", "<br/>"),
                    body,
                )
            )

    doc.build(story)
    return out
