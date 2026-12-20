"""Agent 1: Schema-Adaptive Workbook Explorer (no LLM math, deterministic profiling)."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from pe_control_tower.importers.excel_csv_importer import inspect_raw_workbook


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
    suggested_header_row: int = 1
    suggested_locale: str = "US"


def explore_workbook(path: Path, sheet_name: str | None = None) -> WorkbookProfile:
    """Inspect an Excel, CSV, or PDF notice and propose deterministic column mappings."""
    info = inspect_raw_workbook(path, sheet_name=sheet_name)
    raw_rows = info["raw_rows"]
    hdr_row = info["suggested_header_row"]
    row_count = max(len(raw_rows) - hdr_row, 0)
    return WorkbookProfile(
        file_name=info["file_name"],
        file_type=info["file_type"],
        sheet_names=info["sheet_names"],
        primary_sheet=info["active_sheet"],
        detected_format=info["detected_format"],
        headers=info["headers"],
        row_count=row_count,
        suggested_mapping=info["suggested_mapping"],
        confidence=info["confidence"],
        suggested_header_row=hdr_row,
        suggested_locale=info["suggested_locale"],
    )
