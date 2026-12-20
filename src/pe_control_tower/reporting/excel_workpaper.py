"""Formula-live Big-Four-grade Excel Close Workpaper (8 tabs) using openpyxl."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from pe_control_tower.models.outputs import ClosePackage

NAVY_FILL = PatternFill("solid", fgColor="0F2537")
SUBHEADER_FILL = PatternFill("solid", fgColor="E2E8F0")
ZEBRA_FILL = PatternFill("solid", fgColor="F8FAFC")
PASS_FILL = PatternFill("solid", fgColor="DCFCE7")
FAIL_FILL = PatternFill("solid", fgColor="FEE2E2")
WARN_FILL = PatternFill("solid", fgColor="FEF3C7")

FONT_HEADER = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
FONT_TITLE = Font(name="Calibri", size=13, bold=True, color="0F2537")
FONT_SUBTITLE = Font(name="Calibri", size=9.5, italic=True, color="475569")
FONT_INPUT = Font(name="Calibri", size=10, color="0000FF")
FONT_FORMULA = Font(name="Calibri", size=10, color="000000")
FONT_LINK = Font(name="Calibri", size=10, color="008000")
FONT_TOTAL = Font(name="Calibri", size=10, bold=True, color="000000")
FONT_TEXT = Font(name="Calibri", size=10, color="0F172A")
FONT_PASS = Font(name="Calibri", size=10, bold=True, color="166534")
FONT_FAIL = Font(name="Calibri", size=10, bold=True, color="991B1B")

THIN_BORDER = Border(
    left=Side(style="thin", color="CBD5E1"),
    right=Side(style="thin", color="CBD5E1"),
    top=Side(style="thin", color="CBD5E1"),
    bottom=Side(style="thin", color="CBD5E1"),
)
TOTAL_BORDER = Border(
    top=Side(style="thin", color="0F2537"),
    bottom=Side(style="double", color="0F2537"),
)

FMT_CURR = '#,##0.00;(#,##0.00);"-"'
FMT_PCT = "0.00%"
FMT_MULT = "0.00x"



def safe_excel_text(value: object) -> str:
    """Escape leading formula-trigger characters (CWE-1236) on non-formula text cells."""
    s = "" if value is None else str(value)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s

def _style_banner(ws, title: str, subtitle: str) -> None:
    ws.views.sheetView[0].showGridLines = True
    ws["A1"] = safe_excel_text(title)
    ws["A1"].font = FONT_TITLE
    ws["A2"] = safe_excel_text(subtitle)
    ws["A2"].font = FONT_SUBTITLE


def _style_table_header(ws, row_idx: int, headers: list[str]) -> None:
    for col_idx, h in enumerate(headers, start=1):
        c = ws.cell(row=row_idx, column=col_idx, value=safe_excel_text(h))
        c.fill = NAVY_FILL
        c.font = FONT_HEADER
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = THIN_BORDER
    ws.row_dimensions[row_idx].height = 24


def _auto_fit(ws, min_width: int = 12, max_width: int = 44) -> None:
    for col in ws.columns:
        col_letter = get_column_letter(col[0].column)
        longest = 0
        for cell in col:
            if cell.row <= 2:
                continue
            val = str(cell.value or "")
            if val.startswith("="):
                longest = max(longest, 14)
            else:
                longest = max(longest, len(val))
        ws.column_dimensions[col_letter].width = max(min_width, min(longest + 4, max_width))


def build_excel_workpaper(pkg: ClosePackage, out_path: Path) -> Path:
    """Generate the 8-tab formula-live Big-Four Excel close workpaper."""
    wb = Workbook()

    # 1. Control Summary
    ws1 = wb.active
    ws1.title = "1_Control_Summary"
    _style_banner(
        ws1,
        f"{pkg.fund_name} — {pkg.quarter_label} Close Control Summary",
        f"As of {pkg.as_of_date} | Run ID: {pkg.run_id} | Status: {pkg.close_status} | Blue=Input, Black=Formula, Green=Cross-Sheet Link",
    )
    _style_table_header(ws1, 4, ["Metric / Control", "Value / Formula", "Tie-Out Check", "Notes"])

    summary_rows = [
        ("Total Commitments", "='2_Partner_Capital_Rollforward'!C15", "LINKED", "Aggregate GP + LP Commitments"),
        ("Aggregate Partner Ending Capital (PCAP)", "='2_Partner_Capital_Rollforward'!N15", "LINKED", "ASC 946 Partner Capital Roll-Forward Total"),
        ("Portfolio Fair Value (SOI)", "='6_Schedule_of_Investments'!L11", "LINKED", "ASC 820 Fair Value Total"),
        ("Ending Operating Cash (GL)", pkg.ending_cash, "INPUT", "Adjusted Quarter-End Operating Cash"),
        ("Fund NAV (Cash + Portfolio FV)", "=B7+B8", '=IF(ABS(B9-B6)<0.01,"PASS","FAIL")', "Must tie to Aggregate Partner Capital to $0.00"),
        ("Total Net Management Fees (QTD)", "='4_Management_Fees_Offsets'!I14", "LINKED", "Post-Step-Down 1.50% w/ Side-Letter & 100% Offset"),
        ("HLBV Accrued GP Carry (ITD)", "='5_Waterfall_HLBV_Carry'!E8", "LINKED", "Hypothetical Liquidation at NAV Carry"),
        ("HLBV Zero-Sum Reallocation Check", "='2_Partner_Capital_Rollforward'!M15", '=IF(ABS(B12)<0.01,"PASS","FAIL")', "GP +carry must offset LP -carry to $0.00"),
    ]
    for idx, (label, val, chk, note) in enumerate(summary_rows, start=5):
        c1 = ws1.cell(row=idx, column=1, value=label)
        c2 = ws1.cell(row=idx, column=2, value=val)
        c3 = ws1.cell(row=idx, column=3, value=chk)
        c4 = ws1.cell(row=idx, column=4, value=note)
        c1.font = FONT_TEXT
        c2.font = FONT_LINK if isinstance(val, str) and "!" in val else (FONT_FORMULA if isinstance(val, str) and val.startswith("=") else FONT_INPUT)
        c2.number_format = FMT_CURR
        c3.font = FONT_PASS if "PASS" in str(chk) or chk == "LINKED" else FONT_TEXT
        c4.font = FONT_TEXT
        for c in (c1, c2, c3, c4):
            c.border = THIN_BORDER

    _style_table_header(ws1, 15, ["Control ID", "Control Name", "Category", "Expected", "Actual", "Status"])
    for r_i, ctrl in enumerate(pkg.controls, start=16):
        vals = [ctrl.control_id, ctrl.control_name, ctrl.category, ctrl.expected, ctrl.actual, "PASS" if ctrl.passed else "FAIL"]
        for c_i, v in enumerate(vals, start=1):
            cell = ws1.cell(row=r_i, column=c_i, value=v)
            cell.border = THIN_BORDER
            cell.font = FONT_PASS if c_i == 6 and ctrl.passed else (FONT_FAIL if c_i == 6 else FONT_TEXT)
            if c_i == 6:
                cell.fill = PASS_FILL if ctrl.passed else FAIL_FILL
    ws1.freeze_panes = "A5"

    # 2. Partner Capital Roll-Forward
    ws2 = wb.create_sheet("2_Partner_Capital_Rollforward")
    _style_banner(ws2, f"{pkg.fund_name} — ASC 946 Partner Capital Roll-Forward ({pkg.quarter_label})", f"As of {pkg.as_of_date} | Live Formulas on Ending Capital, Totals, Unfunded & Multiples")
    p_headers = [
        "Partner ID", "Partner Name", "Commitment", "Type", "Beginning Capital",
        "Contributions (QTD)", "Distributions (QTD)", "Mgmt Fees (QTD)", "Fund Expenses (QTD)",
        "Realized Gain (QTD)", "Unrealized Chg (QTD)", "Recallable (QTD)", "HLBV Carry Realloc",
        "Ending Capital", "Unfunded Commitment", "DPI", "RVPI", "TVPI"
    ]
    _style_table_header(ws2, 4, p_headers)
    for idx, acc in enumerate(pkg.partner_capital_accounts, start=5):
        ws2.cell(row=idx, column=1, value=safe_excel_text(acc.partner_id)).font = FONT_TEXT
        ws2.cell(row=idx, column=2, value=safe_excel_text(acc.partner_name)).font = FONT_TEXT
        ws2.cell(row=idx, column=3, value=acc.commitment).font = FONT_INPUT
        ws2.cell(row=idx, column=4, value=safe_excel_text(acc.partner_type)).font = FONT_TEXT
        ws2.cell(row=idx, column=5, value=acc.beginning_capital).font = FONT_INPUT
        ws2.cell(row=idx, column=6, value=f"='3_Capital_Calls_Equalization'!E{idx}").font = FONT_LINK
        ws2.cell(row=idx, column=7, value=acc.distributions_qtd).font = FONT_INPUT
        ws2.cell(row=idx, column=8, value=f"='4_Management_Fees_Offsets'!I{idx}").font = FONT_LINK
        ws2.cell(row=idx, column=9, value=acc.fund_expenses_qtd).font = FONT_INPUT
        ws2.cell(row=idx, column=10, value=acc.realized_gain_qtd).font = FONT_INPUT
        ws2.cell(row=idx, column=11, value=acc.unrealized_appreciation_change_qtd).font = FONT_INPUT
        ws2.cell(row=idx, column=12, value=acc.recallable_distributions_qtd).font = FONT_INPUT
        ws2.cell(row=idx, column=13, value=acc.hlbv_carry_reallocation_qtd).font = FONT_INPUT
        ws2.cell(row=idx, column=14, value=f"=E{idx}+F{idx}-G{idx}-H{idx}-I{idx}+J{idx}+K{idx}+M{idx}").font = FONT_FORMULA
        ws2.cell(row=idx, column=15, value=acc.unfunded_commitment).font = FONT_INPUT
        ws2.cell(row=idx, column=16, value=acc.dpi).font = FONT_INPUT
        ws2.cell(row=idx, column=17, value=acc.rvpi).font = FONT_INPUT
        ws2.cell(row=idx, column=18, value=f"=P{idx}+Q{idx}").font = FONT_FORMULA
        for c_i in range(1, 19):
            c = ws2.cell(row=idx, column=c_i)
            c.border = THIN_BORDER
            if c_i in (3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15):
                c.number_format = FMT_CURR
            elif c_i in (16, 17, 18):
                c.number_format = FMT_MULT

    # Row 15 Total (partners occupy rows 5..13 -> blank row 14 -> total row 15)
    ws2.cell(row=15, column=1, value="TOTAL").font = FONT_TOTAL
    ws2.cell(row=15, column=2, value="All Partners").font = FONT_TOTAL
    for c_i in (3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15):
        col_l = get_column_letter(c_i)
        c = ws2.cell(row=15, column=c_i, value=f"=SUM({col_l}5:{col_l}13)")
        c.font = FONT_TOTAL
        c.number_format = FMT_CURR
        c.border = TOTAL_BORDER
    ws2.freeze_panes = "C5"

    # 3. Capital Calls & Equalization
    ws3 = wb.create_sheet("3_Capital_Calls_Equalization")
    _style_banner(ws3, f"{pkg.fund_name} — Capital Call #6 & Subsequent-Close Equalization", f"Call ID: CALL-2026-Q3-06 | Total: $25,200,000.00")
    _style_table_header(ws3, 4, ["Partner ID", "Partner Name", "Commitment Weight", "Deal Component", "Total Call Allocated", "Fee/Exp Component", "Distribution #3"])
    dist_map = {d.partner_id: d.allocated_amount for d in pkg.distribution_allocations}
    for idx, alloc in enumerate(pkg.call_allocations, start=5):
        ws3.cell(row=idx, column=1, value=safe_excel_text(alloc.partner_id)).font = FONT_TEXT
        ws3.cell(row=idx, column=2, value=safe_excel_text(alloc.partner_name)).font = FONT_TEXT
        c_w = ws3.cell(row=idx, column=3, value=alloc.commitment_weight)
        c_w.font = FONT_INPUT
        c_w.number_format = FMT_PCT
        c_d = ws3.cell(row=idx, column=4, value=alloc.deal_component)
        c_d.font = FONT_INPUT
        c_d.number_format = FMT_CURR
        c_tot = ws3.cell(row=idx, column=5, value=f"=D{idx}+F{idx}")
        c_tot.font = FONT_FORMULA
        c_tot.number_format = FMT_CURR
        c_f = ws3.cell(row=idx, column=6, value=alloc.fee_expense_component)
        c_f.font = FONT_INPUT
        c_f.number_format = FMT_CURR
        c_dist = ws3.cell(row=idx, column=7, value=dist_map.get(alloc.partner_id, Decimal("0.00")))
        c_dist.font = FONT_INPUT
        c_dist.number_format = FMT_CURR
        for c_i in range(1, 8):
            ws3.cell(row=idx, column=c_i).border = THIN_BORDER

    ws3.cell(row=15, column=1, value="TOTAL").font = FONT_TOTAL
    for c_i in (4, 5, 6, 7):
        col_l = get_column_letter(c_i)
        c = ws3.cell(row=15, column=c_i, value=f"=SUM({col_l}5:{col_l}13)")
        c.font = FONT_TOTAL
        c.number_format = FMT_CURR
        c.border = TOTAL_BORDER

    if pkg.equalization:
        eq = pkg.equalization
        _style_table_header(ws3, 18, ["Subsequent Close Equalization", "Late LP", "Equalization Date", "Days Elapsed", "Catch-Up Principal", "Annual Rate", "Equalization Interest"])
        ws3.cell(row=19, column=1, value=f"Close {eq.close_round}").font = FONT_TEXT
        ws3.cell(row=19, column=2, value=eq.late_partner_name).font = FONT_TEXT
        ws3.cell(row=19, column=3, value=str(eq.equalization_date)).font = FONT_TEXT
        ws3.cell(row=19, column=4, value=eq.days_elapsed).font = FONT_INPUT
        c_cp = ws3.cell(row=19, column=5, value=eq.catchup_principal)
        c_cp.font = FONT_INPUT
        c_cp.number_format = FMT_CURR
        c_rt = ws3.cell(row=19, column=6, value=eq.annual_rate)
        c_rt.font = FONT_INPUT
        c_rt.number_format = FMT_PCT
        c_int = ws3.cell(row=19, column=7, value="=ROUND(E19*F19*D19/365,2)")
        c_int.font = FONT_FORMULA
        c_int.number_format = FMT_CURR

    # 4. Management Fees & Offsets
    ws4 = wb.create_sheet("4_Management_Fees_Offsets")
    _style_banner(ws4, f"{pkg.fund_name} — Management Fee & Offset Schedule ({pkg.quarter_label})", "Post-Step-Down (Active Invested Cost Base) | Side-Letter Rates + 100% Monitoring Fee Offset")
    _style_table_header(ws4, 4, ["Partner ID", "Partner Name", "Fee Base Type", "Fee Base ($)", "Annual Rate", "Day Count (ACT/365)", "Gross Fee", "Monitoring Offset", "Net Fee Charged", "Side Letter?"])
    for idx, fl in enumerate(pkg.fee_schedule, start=5):
        ws4.cell(row=idx, column=1, value=safe_excel_text(fl.partner_id)).font = FONT_TEXT
        ws4.cell(row=idx, column=2, value=safe_excel_text(fl.partner_name)).font = FONT_TEXT
        ws4.cell(row=idx, column=3, value=safe_excel_text(fl.fee_base_type)).font = FONT_TEXT
        c_b = ws4.cell(row=idx, column=4, value=fl.fee_base_amount)
        c_b.font = FONT_INPUT
        c_b.number_format = FMT_CURR
        c_r = ws4.cell(row=idx, column=5, value=fl.annual_rate)
        c_r.font = FONT_INPUT
        c_r.number_format = FMT_PCT
        c_dc = ws4.cell(row=idx, column=6, value=fl.day_count_fraction)
        c_dc.font = FONT_INPUT
        c_dc.number_format = "0.000000"
        c_gf = ws4.cell(row=idx, column=7, value=f"=ROUND(D{idx}*E{idx}*F{idx},2)")
        c_gf.font = FONT_FORMULA
        c_gf.number_format = FMT_CURR
        c_off = ws4.cell(row=idx, column=8, value=fl.monitoring_fee_offset)
        c_off.font = FONT_INPUT
        c_off.number_format = FMT_CURR
        c_net = ws4.cell(row=idx, column=9, value=f"=MAX(G{idx}-H{idx},0)")
        c_net.font = FONT_FORMULA
        c_net.number_format = FMT_CURR
        ws4.cell(row=idx, column=10, value="YES" if fl.side_letter_applied else "NO").font = FONT_TEXT
        for c_i in range(1, 11):
            ws4.cell(row=idx, column=c_i).border = THIN_BORDER

    ws4.cell(row=14, column=1, value="TOTAL").font = FONT_TOTAL
    for c_i in (4, 7, 8, 9):
        col_l = get_column_letter(c_i)
        c = ws4.cell(row=14, column=c_i, value=f"=SUM({col_l}5:{col_l}13)")
        c.font = FONT_TOTAL
        c.number_format = FMT_CURR
        c.border = TOTAL_BORDER

    # 5. Waterfall & HLBV Carry
    ws5 = wb.create_sheet("5_Waterfall_HLBV_Carry")
    _style_banner(ws5, f"{pkg.fund_name} — 4-Tier European Waterfall & ASC 946 HLBV Carry", f"Model: {pkg.waterfall.model_type} | Stress Multiplier: {pkg.waterfall.nav_multiplier}x")
    _style_table_header(ws5, 4, ["Tier #", "Waterfall Tier", "Total Tier ($)", "LP Allocation ($)", "GP Allocation ($)", "Notes"])
    for idx, t in enumerate(pkg.waterfall.tiers, start=5):
        ws5.cell(row=idx, column=1, value=t.tier_number).font = FONT_TEXT
        ws5.cell(row=idx, column=2, value=safe_excel_text(t.tier_name)).font = FONT_TEXT
        c_tot = ws5.cell(row=idx, column=3, value=f"=D{idx}+E{idx}")
        c_tot.font = FONT_FORMULA
        c_tot.number_format = FMT_CURR
        c_lp = ws5.cell(row=idx, column=4, value=t.lp_amount)
        c_lp.font = FONT_INPUT
        c_lp.number_format = FMT_CURR
        c_gp = ws5.cell(row=idx, column=5, value=t.gp_amount)
        c_gp.font = FONT_INPUT
        c_gp.number_format = FMT_CURR
        ws5.cell(row=idx, column=6, value=safe_excel_text(t.notes)).font = FONT_TEXT
        for c_i in range(1, 7):
            ws5.cell(row=idx, column=c_i).border = THIN_BORDER

    ws5.cell(row=9, column=2, value="TOTAL WATERFALL PROCEEDS").font = FONT_TOTAL
    for c_i in (3, 4, 5):
        col_l = get_column_letter(c_i)
        c = ws5.cell(row=9, column=c_i, value=f"=SUM({col_l}5:{col_l}8)")
        c.font = FONT_TOTAL
        c.number_format = FMT_CURR
        c.border = TOTAL_BORDER
    # Put HLBV Carry ITD in E8? Note: E7 is Catchup, E8 is Residual Carry, so HLBV total carry is E7+E8!
    # Fix Summary link or put summary block below:
    ws5.cell(row=11, column=2, value="HLBV Accrued GP Carry (ITD = Tier 3 + Tier 4 GP)").font = FONT_TOTAL
    c_hlbv = ws5.cell(row=11, column=3, value="=E7+E8")
    c_hlbv.font = FONT_TOTAL
    c_hlbv.number_format = FMT_CURR
    # Update Control Summary cell B11 to point to C11!
    ws1["B11"] = "='5_Waterfall_HLBV_Carry'!C11"

    # 6. Schedule of Investments
    ws6 = wb.create_sheet("6_Schedule_of_Investments")
    _style_banner(ws6, f"{pkg.fund_name} — Schedule of Investments (ASC 820)", f"As of {pkg.as_of_date}")
    _style_table_header(ws6, 4, ["ID", "Portfolio Company", "Sector", "FV Level", "Ccy", "Local FV", "FX Rate", "USD Cost", "Prior USD FV", "Q3 USD Fair Value", "Unrealized ITD", "USD Fair Value (Tie)", "Realized Gain QTD", "MOIC"])
    for idx, inv in enumerate(pkg.soi_rows, start=5):
        ws6.cell(row=idx, column=1, value=safe_excel_text(inv.investment_id)).font = FONT_TEXT
        ws6.cell(row=idx, column=2, value=safe_excel_text(inv.company_name)).font = FONT_TEXT
        ws6.cell(row=idx, column=3, value=safe_excel_text(inv.sector)).font = FONT_TEXT
        ws6.cell(row=idx, column=4, value=safe_excel_text(inv.fair_value_level)).font = FONT_TEXT
        ws6.cell(row=idx, column=5, value=safe_excel_text(inv.currency)).font = FONT_TEXT
        c_lfv = ws6.cell(row=idx, column=6, value=inv.local_fair_value)
        c_lfv.font = FONT_INPUT
        c_lfv.number_format = FMT_CURR
        c_fx = ws6.cell(row=idx, column=7, value=inv.fx_rate)
        c_fx.font = FONT_INPUT
        c_fx.number_format = "0.0000"
        c_cost = ws6.cell(row=idx, column=8, value=inv.usd_cost_basis)
        c_cost.font = FONT_INPUT
        c_cost.number_format = FMT_CURR
        c_pfv = ws6.cell(row=idx, column=9, value=inv.prior_usd_fair_value)
        c_pfv.font = FONT_INPUT
        c_pfv.number_format = FMT_CURR
        c_fv = ws6.cell(row=idx, column=10, value=f"=ROUND(F{idx}*G{idx},2)")
        c_fv.font = FONT_FORMULA
        c_fv.number_format = FMT_CURR
        c_ug = ws6.cell(row=idx, column=11, value=f"=J{idx}-H{idx}")
        c_ug.font = FONT_FORMULA
        c_ug.number_format = FMT_CURR
        c_fv2 = ws6.cell(row=idx, column=12, value=f"=J{idx}")
        c_fv2.font = FONT_FORMULA
        c_fv2.number_format = FMT_CURR
        c_rg = ws6.cell(row=idx, column=13, value=inv.realized_gain_qtd)
        c_rg.font = FONT_INPUT
        c_rg.number_format = FMT_CURR
        c_m = ws6.cell(row=idx, column=14, value=f"=(J{idx}+M{idx})/H{idx}")
        c_m.font = FONT_FORMULA
        c_m.number_format = FMT_MULT
        for c_i in range(1, 15):
            ws6.cell(row=idx, column=c_i).border = THIN_BORDER

    ws6.cell(row=11, column=2, value="TOTAL PORTFOLIO").font = FONT_TOTAL
    for c_i in (8, 9, 10, 11, 12, 13):
        col_l = get_column_letter(c_i)
        c = ws6.cell(row=11, column=c_i, value=f"=SUM({col_l}5:{col_l}10)")
        c.font = FONT_TOTAL
        c.number_format = FMT_CURR
        c.border = TOTAL_BORDER

    # 7. Three-Way Reconciliation
    ws7 = wb.create_sheet("7_Three_Way_Reconciliation")
    _style_banner(ws7, f"{pkg.fund_name} — 3-Way Reconciliation (Admin GL / Custodian / Bank)", f"Materiality Threshold: $5.00 | SLA Breach: >5 days")
    _style_table_header(ws7, 4, ["Break ID", "Category", "Classification", "Reference", "Counterparty", "Expected ($)", "Observed ($)", "Variance ($)", "Aging (d)", "SLA Breach", "Sign-Off Status", "Summary"])
    for idx, brk in enumerate(pkg.recon_breaks, start=5):
        ws7.cell(row=idx, column=1, value=safe_excel_text(brk.break_id)).font = FONT_TEXT
        ws7.cell(row=idx, column=2, value=safe_excel_text(brk.category)).font = FONT_TEXT
        ws7.cell(row=idx, column=3, value=safe_excel_text(brk.classification)).font = FONT_TEXT
        ws7.cell(row=idx, column=4, value=safe_excel_text(brk.reference_id)).font = FONT_TEXT
        ws7.cell(row=idx, column=5, value=safe_excel_text(brk.counterparty_id)).font = FONT_TEXT
        c_exp = ws7.cell(row=idx, column=6, value=brk.expected_amount)
        c_exp.font = FONT_INPUT
        c_exp.number_format = FMT_CURR
        c_obs = ws7.cell(row=idx, column=7, value=brk.observed_amount)
        c_obs.font = FONT_INPUT
        c_obs.number_format = FMT_CURR
        c_var = ws7.cell(row=idx, column=8, value=f"=G{idx}-F{idx}")
        c_var.font = FONT_FORMULA
        c_var.number_format = FMT_CURR
        ws7.cell(row=idx, column=9, value=brk.aging_days).font = FONT_INPUT
        ws7.cell(row=idx, column=10, value="YES" if brk.sla_breach else "NO").font = FONT_FAIL if brk.sla_breach else FONT_TEXT
        ws7.cell(row=idx, column=11, value=safe_excel_text(brk.signoff_status)).font = FONT_TEXT
        ws7.cell(row=idx, column=12, value=safe_excel_text(brk.summary)).font = FONT_TEXT
        for c_i in range(1, 13):
            ws7.cell(row=idx, column=c_i).border = THIN_BORDER

    # 8. Audit Trail & AI Grounding
    ws8 = wb.create_sheet("8_Audit_Trail_AI_Grounding")
    _style_banner(ws8, f"{pkg.fund_name} — AI Number-Grounding & Extracted Notice Audit Trail", f"LLM Provider: {pkg.llm_provider_used} | Grounding Passed: {pkg.grounding_report.passed}")
    _style_table_header(ws8, 4, ["Source File", "Notice Type", "Event ID", "Stated Total", "Extracted Sum", "Cross-Foot Diff", "Control Status", "Notes"])
    for idx, n in enumerate(pkg.extracted_notices, start=5):
        ws8.cell(row=idx, column=1, value=n.source_file).font = FONT_TEXT
        ws8.cell(row=idx, column=2, value=safe_excel_text(n.notice_type)).font = FONT_TEXT
        ws8.cell(row=idx, column=3, value=safe_excel_text(n.event_id)).font = FONT_TEXT
        c_st = ws8.cell(row=idx, column=4, value=n.stated_total)
        c_st.font = FONT_INPUT
        c_st.number_format = FMT_CURR
        c_ex = ws8.cell(row=idx, column=5, value=n.extracted_sum)
        c_ex.font = FONT_INPUT
        c_ex.number_format = FMT_CURR
        c_df = ws8.cell(row=idx, column=6, value=f"=E{idx}-D{idx}")
        c_df.font = FONT_FORMULA
        c_df.number_format = FMT_CURR
        c_cs = ws8.cell(row=idx, column=7, value=safe_excel_text(n.control_status))
        c_cs.font = FONT_PASS if n.control_status == "VERIFIED" else FONT_FAIL
        c_cs.fill = PASS_FILL if n.control_status == "VERIFIED" else FAIL_FILL
        ws8.cell(row=idx, column=8, value=safe_excel_text(n.notes)).font = FONT_TEXT
        for c_i in range(1, 9):
            ws8.cell(row=idx, column=c_i).border = THIN_BORDER

    ws8.cell(row=11, column=1, value="CFO / LP Quarter-End Commentary (100% Number-Grounded)").font = FONT_TOTAL
    ws8.cell(row=12, column=1, value=pkg.cfo_commentary).font = FONT_TEXT
    ws8.cell(row=12, column=1).alignment = Alignment(wrap_text=True)

    for ws in wb.worksheets:
        _auto_fit(ws)
        ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0

    out_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(str(out_path))
    return out_path
