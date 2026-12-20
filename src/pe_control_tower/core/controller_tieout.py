"""Pure-Decimal Controller Sign-Off Tie-Out & Live-Formula Excel Verification (zero float)."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any

import openpyxl

from pe_control_tower.core.fee_verifier import (
    _build_unique_partner_lookup,
    _resolve_partner_id,
)
from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.importers.excel_csv_importer import import_notice_file
from pe_control_tower.schemas.fee_terms import FeeTermSheet
from pe_control_tower.schemas.verification import FeeVerificationReport, ItemCategory


@dataclass(frozen=True)
class ControllerTieOutLine:
    partner_id: str
    category: str
    caliper_expected: str
    controller_expected: str
    diff: str
    tied: bool


@dataclass(frozen=True)
class ControllerTieOutResult:
    fund_id: str
    period_label: str
    currency: str
    run_id: str
    workpaper_path: str
    excel_formula_checks_passed: bool
    excel_formula_max_diff: str
    lines_compared: int
    tied_count: int
    mismatch_count: int
    max_abs_diff: str
    status: str
    lines: list[ControllerTieOutLine]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _to_dec(val: Any) -> Decimal:
    if val is None or str(val).strip() == "":
        return ZERO
    return Decimal(str(val))


def load_controller_signoff_sheet(
    path: Path,
    *,
    locale: str | None = None,
) -> list[tuple[str, str, ItemCategory, Decimal]]:
    """Load controller sign-off rows as (partner_id, partner_name, category, expected_amount)."""
    imp = import_notice_file(path, locale=locale, enforce_subtotal_gate=False)
    return [
        (it.partner_id, it.partner_name, it.category, q_cents(it.reported_amount))
        for it in imp.items
    ]


def verify_excel_workpaper_formulas(
    workpaper_path: Path,
    report: FeeVerificationReport,
) -> tuple[bool, Decimal]:
    """Verify every row of 3_ILPA_v2_Fee_Schedule contains live formulas & ties to Decimal kernel."""
    p = Path(workpaper_path)
    if not p.exists():
        return False, ZERO

    wb = openpyxl.load_workbook(p, data_only=False)
    try:
        if "3_ILPA_v2_Fee_Schedule" not in wb.sheetnames:
            return False, ZERO
        ws = wb["3_ILPA_v2_Fee_Schedule"]
        data_rows = ws.max_row - 1
        if data_rows <= 0:
            return True, ZERO

        all_ok = True
        max_diff = ZERO
        for row_idx in range(2, 2 + data_rows):
            basis_type = str(ws.cell(row=row_idx, column=2).value or "")
            fee_base = _to_dec(ws.cell(row=row_idx, column=3).value)
            ann_rate = _to_dec(ws.cell(row=row_idx, column=4).value)
            day_frac = _to_dec(ws.cell(row=row_idx, column=5).value)
            gross_cell = ws.cell(row=row_idx, column=6).value
            curr_off = _to_dec(ws.cell(row=row_idx, column=7).value)
            prior_cf = _to_dec(ws.cell(row=row_idx, column=8).value)
            applied_cell = str(ws.cell(row=row_idx, column=9).value or "")
            ending_cell = str(ws.cell(row=row_idx, column=10).value or "")
            waiver = _to_dec(ws.cell(row=row_idx, column=11).value)
            true_up = _to_dec(ws.cell(row=row_idx, column=12).value)
            net_cell = str(ws.cell(row=row_idx, column=13).value or "")
            engine_expected = q_cents(_to_dec(ws.cell(row=row_idx, column=14).value))
            diff_cell = str(ws.cell(row=row_idx, column=15).value or "")

            is_split = basis_type.startswith("SPLIT")
            if not is_split:
                if str(gross_cell) != f"=ROUND(C{row_idx}*D{row_idx}*E{row_idx},2)":
                    all_ok = False
                gross_val = q_cents(fee_base * ann_rate * day_frac)
            else:
                gross_val = q_cents(_to_dec(gross_cell))

            if applied_cell != f"=MIN(F{row_idx},ROUND(G{row_idx}+H{row_idx},2))":
                all_ok = False
            if ending_cell != f"=MAX(0,ROUND(G{row_idx}+H{row_idx}-I{row_idx},2))":
                all_ok = False
            if net_cell != f"=MAX(0,ROUND(F{row_idx}-I{row_idx}-K{row_idx}+L{row_idx},2))":
                all_ok = False

            applied_val = min(gross_val, q_cents(curr_off + prior_cf))
            net_val = max(ZERO, q_cents(gross_val - applied_val - waiver + true_up))
            if diff_cell == f"=ROUND(I{row_idx}-N{row_idx},2)":
                row_diff = abs(q_cents(applied_val - engine_expected))
            elif diff_cell == f"=ROUND(M{row_idx}-N{row_idx},2)":
                row_diff = abs(q_cents(net_val - engine_expected))
            else:
                all_ok = False
                row_diff = abs(q_cents(net_val - engine_expected))
            if row_diff > max_diff:
                max_diff = row_diff
            if row_diff != ZERO:
                all_ok = False

        return all_ok, max_diff
    finally:
        wb.close()


def reconcile_against_controller_signoff(
    terms: FeeTermSheet,
    report: FeeVerificationReport,
    signoff_path: Path,
    workpaper_path: Path,
    *,
    tolerance: Decimal = ZERO,
    locale: str | None = None,
) -> ControllerTieOutResult:
    """Reconcile Caliper expected values and live-formula .xlsx against a controller sign-off sheet."""
    partner_map = {p.partner_id: p for p in terms.partners}
    partner_lookup = _build_unique_partner_lookup(terms)

    caliper_map: dict[tuple[str, ItemCategory], Decimal] = {}
    for it in report.items:
        if it.expected_amount is not None:
            caliper_map[(it.partner_id, it.category)] = q_cents(it.expected_amount)

    raw_rows = load_controller_signoff_sheet(signoff_path, locale=locale)
    lines: list[ControllerTieOutLine] = []
    tied_cnt = 0
    mismatch_cnt = 0
    max_abs = ZERO

    for raw_pid, raw_name, cat, ctrl_amt in raw_rows:
        canon_pid = _resolve_partner_id(raw_pid, raw_name, partner_map, partner_lookup)
        if canon_pid is None or (canon_pid, cat) not in caliper_map:
            mismatch_cnt += 1
            lines.append(
                ControllerTieOutLine(
                    partner_id=raw_pid,
                    category=cat.value,
                    caliper_expected="MISSING",
                    controller_expected=str(ctrl_amt),
                    diff="UNMATCHED",
                    tied=False,
                )
            )
            continue

        cal_amt = caliper_map[(canon_pid, cat)]
        diff = q_cents(ctrl_amt - cal_amt)
        abs_diff = abs(diff)
        if abs_diff > max_abs:
            max_abs = abs_diff
        is_tied = abs_diff <= tolerance
        if is_tied:
            tied_cnt += 1
        else:
            mismatch_cnt += 1
        lines.append(
            ControllerTieOutLine(
                partner_id=canon_pid,
                category=cat.value,
                caliper_expected=str(cal_amt),
                controller_expected=str(ctrl_amt),
                diff=str(diff),
                tied=is_tied,
            )
        )

    xl_ok, xl_max_diff = verify_excel_workpaper_formulas(workpaper_path, report)
    status = (
        "TIED_TO_PENNY"
        if (mismatch_cnt == 0 and xl_ok and len(lines) > 0)
        else "MISMATCH_FOUND"
    )
    return ControllerTieOutResult(
        fund_id=report.fund_id,
        period_label=report.period_label,
        currency=report.currency,
        run_id=report.run_id,
        workpaper_path=str(workpaper_path),
        excel_formula_checks_passed=xl_ok,
        excel_formula_max_diff=str(xl_max_diff),
        lines_compared=len(lines),
        tied_count=tied_cnt,
        mismatch_count=mismatch_cnt,
        max_abs_diff=str(max_abs),
        status=status,
        lines=lines,
    )
