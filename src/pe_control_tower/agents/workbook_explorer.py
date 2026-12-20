"""Agent 1: Schema-Adaptive Workbook Explorer (no LLM math, deterministic profiling)."""

from __future__ import annotations

import csv
from dataclasses import dataclass
from pathlib import Path

import openpyxl

from pe_control_tower.importers.excel_csv_importer import detect_workbook_format


@dataclass(frozen=True)
class WorkbookProfile:
    file_name: str
    file_type: str
    sheet_names: list[str]
    primary_sheet: str
    detected_format: str
    headers: list[str]
    row_count: int
    suggested_mapping: dict[str, str]
    confidence: str


def explore_workbook(path: Path, sheet_name: str | None = None) -> WorkbookProfile:
    """Inspect an Excel or CSV workbook and propose deterministic column mappings."""
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Workbook not found: {p}")

    if p.suffix.lower() == ".csv":
        with p.open("r", encoding="utf-8-sig", newline="") as f:
            rows = list(csv.reader(f))
        if not rows:
            raise ValueError(f"Empty CSV: {p}")
        headers = [h.strip() for h in rows[0]]
        sheet_names = ["CSV"]
        primary_sheet = "CSV"
        row_count = max(len(rows) - 1, 0)
        ftype = "CSV"
    elif p.suffix.lower() in (".xlsx", ".xlsm"):
        wb = openpyxl.load_workbook(p, data_only=True, read_only=True)
        try:
            sheet_names = list(wb.sheetnames)
            primary_sheet = sheet_name or sheet_names[0]
            ws = wb[primary_sheet]
            all_rows = list(ws.iter_rows(values_only=True))
            if not all_rows:
                raise ValueError(f"Empty sheet {primary_sheet!r} in {p.name}")
            headers = [str(c or "").strip() for c in all_rows[0]]
            row_count = max(len(all_rows) - 1, 0)
            ftype = "XLSX"
        finally:
            wb.close()
    else:
        raise ValueError(f"Unsupported file type: {p.suffix}")

    fmt = detect_workbook_format(headers, sheet_names)
    lower_map = {h.lower(): h for h in headers}
    mapping: dict[str, str] = {}

    for target, candidates in (
        ("partner_id", ("partner_id", "lp_id", "partner")),
        ("partner_name", ("partner_name", "lp_name", "name")),
        ("reported_amount", ("reported_amount", "amount", "net_fee", "fee_amount", "call_amount")),
        ("category", ("category", "item_type", "type")),
        ("deal_id", ("deal_id", "investment_id")),
        ("description", ("description", "notes", "memo")),
    ):
        for cand in candidates:
            if cand in lower_map:
                mapping[target] = lower_map[cand]
                break

    conf = "HIGH" if ("partner_id" in mapping and "reported_amount" in mapping) else "LOW"
    return WorkbookProfile(
        file_name=p.name,
        file_type=ftype,
        sheet_names=sheet_names,
        primary_sheet=primary_sheet,
        detected_format=fmt,
        headers=headers,
        row_count=row_count,
        suggested_mapping=mapping,
        confidence=conf,
    )
