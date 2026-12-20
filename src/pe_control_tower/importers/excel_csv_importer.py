"""Deterministic Excel (.xlsx) and CSV importer with strict subtotal gate."""

from __future__ import annotations

import csv
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path

import openpyxl
from openpyxl.utils import get_column_letter

from pe_control_tower.core.money import ZERO, D, q_cents
from pe_control_tower.schemas.verification import ItemCategory, NoticeLineItem, SourceCellRef


@dataclass(frozen=True)
class ImportResult:
    detected_format: str
    items: list[NoticeLineItem]
    stated_subtotal: Decimal | None
    computed_subtotal: Decimal
    subtotal_tied: bool
    warnings: list[str]


def _parse_decimal(raw: object) -> Decimal:
    if raw is None:
        raise ValueError("Empty numeric cell")
    if isinstance(raw, float):
        # Convert openpyxl numeric cell safely via str(raw) -> Decimal
        s = str(raw)
    else:
        s = str(raw).strip()
    cleaned = s.replace("$", "").replace(",", "").replace("(", "-").replace(")", "").strip()
    try:
        return q_cents(Decimal(cleaned))
    except InvalidOperation as exc:
        raise ValueError(f"Invalid monetary value {raw!r}") from exc


def _normalize_category(raw: str) -> ItemCategory:
    val = raw.strip().upper().replace(" ", "_")
    if "OFFSET" in val or "CREDIT" in val:
        return ItemCategory.FEE_OFFSET
    if "CALL" in val or "CONTRIB" in val:
        return ItemCategory.CAPITAL_CALL
    return ItemCategory.MANAGEMENT_FEE


def detect_workbook_format(headers: list[str], sheet_names: list[str] | None = None) -> str:
    """Detect ILPA v2.0, ILPA v1.0, Audited FYE Anchor, or 1-tab Quick-Start."""
    joined = " ".join(h.lower() for h in headers)
    sheets = " ".join(s.lower() for s in (sheet_names or []))
    if "ilpa_v2" in sheets or ("offset" in joined and "partner_id" in joined and "deal_id" in joined):
        return "ILPA_V2"
    if "fye" in sheets or "audited" in joined or "prior_offset_carryforward" in joined:
        return "AUDITED_FYE_ANCHOR"
    if "ilpa" in sheets or "management_fee" in joined:
        return "ILPA_V1"
    return "QUICK_START_1TAB"


def _rows_from_csv(path: Path) -> tuple[list[str], list[list[tuple[str, str]]]]:
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = list(csv.reader(f))
    if not reader:
        raise ValueError(f"CSV file is empty: {path}")
    headers = [h.strip() for h in reader[0]]
    rows: list[list[tuple[str, str]]] = []
    for r_idx, row in enumerate(reader[1:], start=2):
        if not any(cell.strip() for cell in row):
            continue
        tagged = [
            (f"{get_column_letter(c_idx)}{r_idx}", row[c_idx - 1].strip() if c_idx - 1 < len(row) else "")
            for c_idx in range(1, len(headers) + 1)
        ]
        rows.append(tagged)
    return headers, rows


def _rows_from_xlsx(path: Path, sheet_name: str | None = None) -> tuple[str, list[str], list[list[tuple[str, str]]], list[str]]:
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    try:
        target_sheet = sheet_name or wb.sheetnames[0]
        if target_sheet not in wb.sheetnames:
            raise ValueError(f"Sheet {target_sheet!r} not found in {path.name}")
        ws = wb[target_sheet]
        all_rows = list(ws.iter_rows(values_only=False))
        if not all_rows:
            raise ValueError(f"Workbook sheet {target_sheet!r} is empty")
        headers = [str(c.value or "").strip() for c in all_rows[0]]
        rows: list[list[tuple[str, str]]] = []
        for r_idx, row in enumerate(all_rows[1:], start=2):
            vals = [("" if c.value is None else str(c.value).strip()) for c in row[: len(headers)]]
            if not any(vals):
                continue
            tagged = [
                (f"{get_column_letter(c_idx)}{r_idx}", vals[c_idx - 1] if c_idx - 1 < len(vals) else "")
                for c_idx in range(1, len(headers) + 1)
            ]
            rows.append(tagged)
        return target_sheet, headers, rows, list(wb.sheetnames)
    finally:
        wb.close()


def import_notice_file(
    path: Path,
    *,
    sheet_name: str | None = None,
    enforce_subtotal_gate: bool = True,
) -> ImportResult:
    """Import an Excel/CSV fee or capital-call notice and verify subtotal tie-out."""
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Notice file does not exist: {p}")

    if p.suffix.lower() == ".csv":
        active_sheet = "CSV"
        headers, rows = _rows_from_csv(p)
        sheet_names = ["CSV"]
    elif p.suffix.lower() in (".xlsx", ".xlsm"):
        active_sheet, headers, rows, sheet_names = _rows_from_xlsx(p, sheet_name)
    else:
        raise ValueError(f"Unsupported notice file format: {p.suffix}")

    fmt = detect_workbook_format(headers, sheet_names)
    col_map = {h.lower(): idx for idx, h in enumerate(headers)}

    def _idx(*candidates: str) -> int | None:
        for cand in candidates:
            if cand in col_map:
                return col_map[cand]
        return None

    pid_idx = _idx("partner_id", "lp_id", "partner")
    amt_idx = _idx("reported_amount", "amount", "net_fee", "fee_amount", "call_amount")
    if pid_idx is None or amt_idx is None:
        raise ValueError(f"Missing required partner_id/amount columns in {p.name}; got {headers}")

    item_idx = _idx("item_id", "line_id")
    name_idx = _idx("partner_name", "lp_name", "name")
    cat_idx = _idx("category", "item_type", "type")
    deal_idx = _idx("deal_id", "investment_id")
    desc_idx = _idx("description", "notes", "memo")

    items: list[NoticeLineItem] = []
    stated_subtotal: Decimal | None = None
    warnings: list[str] = []

    for row_num, tagged in enumerate(rows, start=1):
        pid_val = tagged[pid_idx][1]
        amt_cell_ref, amt_raw = tagged[amt_idx]
        if pid_val.upper() in ("TOTAL", "SUBTOTAL", "FUND TOTAL"):
            stated_subtotal = _parse_decimal(amt_raw)
            continue

        amount = _parse_decimal(amt_raw)
        item_id = tagged[item_idx][1] if item_idx is not None and tagged[item_idx][1] else f"LINE-{row_num:03d}"
        pname = tagged[name_idx][1] if name_idx is not None else ""
        cat = _normalize_category(tagged[cat_idx][1]) if cat_idx is not None and tagged[cat_idx][1] else ItemCategory.MANAGEMENT_FEE
        deal_id = tagged[deal_idx][1] if deal_idx is not None else ""
        desc = tagged[desc_idx][1] if desc_idx is not None else ""

        items.append(
            NoticeLineItem(
                item_id=item_id,
                partner_id=pid_val,
                partner_name=pname,
                category=cat,
                reported_amount=amount,
                deal_id=deal_id,
                description=desc,
                source_ref=SourceCellRef(
                    file_name=p.name,
                    sheet_name=active_sheet,
                    cell_ref=amt_cell_ref,
                    raw_value=amt_raw,
                ),
            )
        )

    if not items:
        raise ValueError(f"No line items found in {p.name} (fail-closed)")

    computed_subtotal = q_cents(sum((it.reported_amount for it in items), ZERO))
    subtotal_tied = stated_subtotal is None or stated_subtotal == computed_subtotal
    if enforce_subtotal_gate and not subtotal_tied:
        raise ValueError(
            f"Subtotal tie-out failed in {p.name}: stated={stated_subtotal}, computed={computed_subtotal}"
        )

    return ImportResult(
        detected_format=fmt,
        items=items,
        stated_subtotal=stated_subtotal,
        computed_subtotal=computed_subtotal,
        subtotal_tied=subtotal_tied,
        warnings=warnings,
    )
