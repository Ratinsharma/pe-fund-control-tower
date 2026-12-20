"""Deterministic Excel (.xlsx), CSV, and PDF importer with multi-tab, wide-format, and EU/US locale support."""

from __future__ import annotations

import csv
import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.utils import get_column_letter

from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.core.notice_parser import extract_notice_from_pdf
from pe_control_tower.schemas.verification import ItemCategory, NoticeLineItem, SourceCellRef

_HEADER_HINTS = {
    "partner",
    "investor",
    "lp",
    "fee",
    "offset",
    "call",
    "amount",
    "commitment",
    "gross",
    "net",
    "category",
}
_EU_COMMA_RE = re.compile(r"^\s*[-+(€£$]?\s*\d{1,3}(?:\.\d{3})*,\d{1,2}\s*\)?\s*$")
_EU_SIMPLE_RE = re.compile(r"^\s*[-+(€£$]?\s*\d+,\d{1,2}\s*\)?\s*$")


@dataclass(frozen=True)
class ImportResult:
    detected_format: str
    items: list[NoticeLineItem]
    stated_subtotal: Decimal | None
    computed_subtotal: Decimal
    subtotal_tied: bool
    warnings: list[str]
    detected_locale: str = "US"
    header_row_used: int = 1
    sheet_used: str = ""


def detect_csv_delimiter(sample_text: str) -> str:
    """Detect whether a CSV uses ';', ',', or '\\t'."""
    first_lines = "\n".join(sample_text.splitlines()[:5])
    counts = {d: first_lines.count(d) for d in (";", ",", "\t")}
    best = max(counts, key=lambda k: counts[k])
    return best if counts[best] > 0 else ","


def parse_money_decimal(raw: object, locale: str = "US") -> Decimal:
    """Parse US (1,234.56) or EU (1.234,56 / 120,50) monetary values into pure Decimal."""
    if raw is None:
        raise ValueError("Empty numeric cell")
    if isinstance(raw, (int, Decimal)):
        return q_cents(Decimal(str(raw)))
    if isinstance(raw, float):
        return q_cents(Decimal(str(raw)))

    s = str(raw).strip()
    if not s or s in ("-", "—", "N/A"):
        raise ValueError(f"Non-numeric monetary cell: {raw!r}")

    negative = False
    if s.startswith("(") and s.endswith(")"):
        negative = True
        s = s[1:-1].strip()
    for sym in ("$", "€", "£", "USD", "EUR", "GBP", " "):
        s = s.replace(sym, "")

    loc = locale.strip().upper()
    if loc == "EU":
        s = s.replace(".", "").replace(",", ".")
    else:
        s = s.replace(",", "")

    try:
        val = Decimal(s)
    except InvalidOperation as exc:
        raise ValueError(f"Invalid monetary value {raw!r} for locale {locale}") from exc
    return q_cents(-val if negative else val)


def _normalize_category(raw: str) -> ItemCategory:
    val = raw.strip().upper().replace(" ", "_")
    if "EQUALIZATION" in val and "INTEREST" in val:
        return ItemCategory.EQUALIZATION_INTEREST
    if "EQUALIZATION" in val:
        return ItemCategory.EQUALIZATION_PRINCIPAL
    if "RECALLABLE" in val:
        return ItemCategory.RECALLABLE_DISTRIBUTION
    if "DISTRIB" in val:
        return ItemCategory.DISTRIBUTION
    if "OFFSET" in val or "CREDIT" in val:
        return ItemCategory.FEE_OFFSET
    if "CALL" in val or "CONTRIB" in val:
        return ItemCategory.CAPITAL_CALL
    return ItemCategory.MANAGEMENT_FEE


def detect_workbook_format(headers: list[str], sheet_names: list[str] | None = None) -> str:
    """Detect ILPA v2.0, ILPA v1.0, Audited FYE Anchor, Wide Notice, or 1-tab Quick-Start."""
    joined = " ".join(h.lower() for h in headers)
    sheets = " ".join(s.lower() for s in (sheet_names or []))
    if "ilpa_v2" in sheets or ("offset" in joined and ("partner_id" in joined or "investor" in joined)):
        return "ILPA_V2"
    if "fye" in sheets or "audited" in joined or "prior_offset_carryforward" in joined:
        return "AUDITED_FYE_ANCHOR"
    if "net_fee" in joined or "gross_fee" in joined or "capital_call" in joined:
        return "WIDE_GP_NOTICE"
    if "ilpa" in sheets or "management_fee" in joined:
        return "ILPA_V1"
    return "QUICK_START_1TAB"


def _suggest_header_row(raw_rows: list[list[str]]) -> int:
    """Return 1-based row index most likely to be the table header."""
    best_row = 1
    best_score = -1
    for idx, row in enumerate(raw_rows[:25], start=1):
        non_empty = [c.strip().lower() for c in row if str(c).strip()]
        if len(non_empty) < 2:
            continue
        score = 0
        for cell in non_empty:
            if any(h in cell for h in _HEADER_HINTS):
                score += 2
        if score > best_score:
            best_score = score
            best_row = idx
    return best_row


def _suggest_locale(raw_rows: list[list[str]]) -> str:
    eu_hits = 0
    us_hits = 0
    for row in raw_rows[:30]:
        for cell in row:
            s = str(cell).strip()
            if _EU_COMMA_RE.match(s) or _EU_SIMPLE_RE.match(s):
                eu_hits += 1
            elif re.match(r"^\s*[-+(€£$]?\s*\d{1,3}(?:,\d{3})*\.\d{1,2}\s*\)?\s*$", s):
                us_hits += 1
    return "EU" if eu_hits > us_hits else "US"


def _suggest_column_mapping(headers: list[str]) -> dict[str, str]:
    lower_map = {h.lower(): h for h in headers if h}
    mapping: dict[str, str] = {}

    def _find(*candidates: str) -> str | None:
        for cand in candidates:
            if cand in lower_map:
                return lower_map[cand]
        for h_low, h_orig in lower_map.items():
            if any(cand in h_low for cand in candidates):
                return h_orig
        return None

    pid = _find("partner_id", "lp_id", "investor_id", "partner", "investor")
    pname = _find("partner_name", "lp_name", "investor_name", "name")
    amt = _find("reported_amount", "amount", "fee_amount", "call_amount")
    net_fee = _find("net_fee", "net_management_fee", "management_fee")
    offset = _find("fee_offset", "offset", "fee_offset_applied", "monitoring_offset")
    call_amt = _find("capital_call", "call_due", "total_call")
    cat = _find("category", "item_type", "type")
    item_id = _find("item_id", "line_id")
    deal_id = _find("deal_id", "investment_id")
    desc = _find("description", "notes", "memo")

    if pid:
        mapping["partner_id"] = pid
    if pname:
        mapping["partner_name"] = pname
    if amt:
        mapping["reported_amount"] = amt
    if net_fee:
        mapping["net_fee"] = net_fee
    if offset:
        mapping["fee_offset"] = offset
    if call_amt:
        mapping["capital_call"] = call_amt
    if cat:
        mapping["category"] = cat
    if item_id:
        mapping["item_id"] = item_id
    if deal_id:
        mapping["deal_id"] = deal_id
    if desc:
        mapping["description"] = desc
    return mapping


def _load_raw_grid(
    path: Path,
    sheet_name: str | None = None,
) -> tuple[str, list[str], list[list[str]], str, str]:
    """Load raw 2D grid from CSV or XLSX without assuming Row 1 is header."""
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Notice file does not exist: {p}")

    if p.suffix.lower() == ".csv":
        text = p.read_text(encoding="utf-8-sig")
        if not text.strip():
            raise ValueError(f"CSV file is empty: {p}")
        delim = detect_csv_delimiter(text)
        rows = [[c.strip() for c in row] for row in csv.reader(text.splitlines(), delimiter=delim)]
        return "CSV", ["CSV"], rows, "CSV", delim

    if p.suffix.lower() in (".xlsx", ".xlsm"):
        wb = openpyxl.load_workbook(p, data_only=True, read_only=True)
        try:
            sheet_names = list(wb.sheetnames)
            # Prefer a sheet with fee/notice/ilpa in name if sheet_name not explicitly passed
            active = sheet_name
            if not active:
                for s in sheet_names:
                    if any(k in s.lower() for k in ("fee", "notice", "ilpa", "call")):
                        active = s
                        break
                if not active:
                    active = sheet_names[0]
            if active not in sheet_names:
                raise ValueError(f"Sheet {active!r} not found in {p.name}")
            ws = wb[active]
            rows = [
                [("" if c is None else str(c).strip()) for c in row]
                for row in ws.iter_rows(values_only=True)
            ]
            # Trim trailing empty columns per row
            return active, sheet_names, rows, "XLSX", ""
        finally:
            wb.close()

    raise ValueError(f"Unsupported notice file format: {p.suffix}")


def inspect_raw_workbook(
    path: Path,
    *,
    sheet_name: str | None = None,
    max_rows: int = 25,
) -> dict[str, Any]:
    """Inspect an Excel, CSV, or PDF notice for interactive HITL column mapping."""
    p = Path(path)
    if p.suffix.lower() == ".pdf":
        extracted = extract_notice_from_pdf(p)
        preview = [["partner_id", "category", "reported_amount"]]
        for pid, amt in extracted.partner_amounts.items():
            preview.append([pid, extracted.notice_type, str(amt)])
        return {
            "file_name": p.name,
            "file_type": "PDF",
            "sheet_names": ["PDF Page 1"],
            "active_sheet": "PDF Page 1",
            "detected_delimiter": "",
            "suggested_header_row": 1,
            "suggested_locale": "US",
            "headers": preview[0],
            "raw_rows": preview[:max_rows],
            "suggested_mapping": {
                "partner_id": "partner_id",
                "category": "category",
                "reported_amount": "reported_amount",
            },
            "detected_format": f"PDF_{extracted.notice_type}",
            "confidence": "HIGH" if extracted.partner_amounts else "LOW",
        }

    active_sheet, sheet_names, rows, ftype, delim = _load_raw_grid(p, sheet_name)
    non_empty_rows = [r for r in rows if any(c.strip() for c in r)]
    if not non_empty_rows:
        raise ValueError(f"Workbook {p.name} contains no data")

    hdr_row_idx = _suggest_header_row(rows)
    headers = [c.strip() for c in rows[hdr_row_idx - 1]] if hdr_row_idx - 1 < len(rows) else []
    locale = _suggest_locale(rows)
    mapping = _suggest_column_mapping(headers)
    fmt = detect_workbook_format(headers, sheet_names)
    has_partner = "partner_id" in mapping or "partner_name" in mapping
    has_money = any(k in mapping for k in ("reported_amount", "net_fee", "capital_call", "fee_offset"))
    conf = "HIGH" if (has_partner and has_money) else "LOW"

    return {
        "file_name": p.name,
        "file_type": ftype,
        "sheet_names": sheet_names,
        "active_sheet": active_sheet,
        "detected_delimiter": delim,
        "suggested_header_row": hdr_row_idx,
        "suggested_locale": locale,
        "headers": headers,
        "raw_rows": rows[:max_rows],
        "suggested_mapping": mapping,
        "detected_format": fmt,
        "confidence": conf,
    }


def import_notice_file(
    path: Path,
    *,
    sheet_name: str | None = None,
    header_row: int | None = None,
    column_mapping: dict[str, str] | None = None,
    locale: str | None = None,
    enforce_subtotal_gate: bool = True,
) -> ImportResult:
    """Import an Excel, CSV, or PDF notice (long or wide format) with strict subtotal gate."""
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Notice file does not exist: {p}")

    if p.suffix.lower() == ".pdf":
        extracted = extract_notice_from_pdf(p)
        cat = (
            ItemCategory.CAPITAL_CALL
            if extracted.notice_type == "CAPITAL_CALL"
            else ItemCategory.MANAGEMENT_FEE
        )
        items = [
            NoticeLineItem(
                item_id=f"PDF-{idx:03d}",
                partner_id=pid,
                category=cat,
                reported_amount=amt,
                deal_id=extracted.event_id,
                description=f"Extracted from {p.name}",
                source_ref=SourceCellRef(
                    file_name=p.name,
                    sheet_name="PDF",
                    cell_ref="Page 1",
                    page_number=1,
                    raw_value=str(amt),
                ),
            )
            for idx, (pid, amt) in enumerate(extracted.partner_amounts.items(), start=1)
        ]
        if not items:
            raise ValueError(f"No partner line items found in PDF {p.name}")
        computed_sub = q_cents(sum((i.reported_amount for i in items), ZERO))
        tied = extracted.stated_total == ZERO or extracted.stated_total == computed_sub
        if enforce_subtotal_gate and not tied:
            raise ValueError(
                f"PDF subtotal tie-out failed in {p.name}: stated={extracted.stated_total}, computed={computed_sub}"
            )
        return ImportResult(
            detected_format=f"PDF_{extracted.notice_type}",
            items=items,
            stated_subtotal=extracted.stated_total if extracted.stated_total != ZERO else None,
            computed_subtotal=computed_sub,
            subtotal_tied=tied,
            warnings=[],
            detected_locale="US",
            header_row_used=1,
            sheet_used="PDF",
        )

    active_sheet, sheet_names, rows, _, _ = _load_raw_grid(p, sheet_name)
    if not rows:
        raise ValueError(f"Workbook {p.name} is empty")

    hdr_idx = header_row if header_row is not None else _suggest_header_row(rows)
    if hdr_idx < 1 or hdr_idx > len(rows):
        raise ValueError(f"Invalid header_row={hdr_idx} for {p.name}")

    headers = [c.strip() for c in rows[hdr_idx - 1]]
    loc = (locale or _suggest_locale(rows)).strip().upper()
    fmt = detect_workbook_format(headers, sheet_names)
    col_map = {h.lower(): idx for idx, h in enumerate(headers) if h}
    mapping = dict(_suggest_column_mapping(headers))
    if column_mapping:
        mapping.update({k: v for k, v in column_mapping.items() if v})

    def _col_idx(role: str) -> int | None:
        col_name = mapping.get(role)
        if col_name and col_name.lower() in col_map:
            return col_map[col_name.lower()]
        return None

    pid_idx = _col_idx("partner_id")
    pname_idx = _col_idx("partner_name")
    if pid_idx is None and pname_idx is None:
        raise ValueError(f"Missing required partner_id/investor column in {p.name}; got {headers}")

    amt_idx = _col_idx("reported_amount")
    net_fee_idx = _col_idx("net_fee")
    offset_idx = _col_idx("fee_offset")
    call_idx = _col_idx("capital_call")
    cat_idx = _col_idx("category")
    item_idx = _col_idx("item_id")
    deal_idx = _col_idx("deal_id")
    desc_idx = _col_idx("description")

    # Wide-format mode if no single reported_amount column OR multiple wide fee/call columns exist
    wide_columns: list[tuple[int, ItemCategory, str]] = []
    if amt_idx is None:
        if net_fee_idx is not None:
            wide_columns.append((net_fee_idx, ItemCategory.MANAGEMENT_FEE, "Management Fee"))
        if offset_idx is not None:
            wide_columns.append((offset_idx, ItemCategory.FEE_OFFSET, "Fee Offset"))
        if call_idx is not None:
            wide_columns.append((call_idx, ItemCategory.CAPITAL_CALL, "Capital Call"))
    if amt_idx is None and not wide_columns:
        raise ValueError(f"Missing amount/fee/call column in {p.name}; got {headers}")

    items: list[NoticeLineItem] = []
    stated_subtotal: Decimal | None = None
    warnings: list[str] = []

    for r_offset, row in enumerate(rows[hdr_idx:], start=hdr_idx + 1):
        padded = row + [""] * max(0, len(headers) - len(row))
        if not any(c.strip() for c in padded):
            continue

        pid_raw = padded[pid_idx].strip() if pid_idx is not None else padded[pname_idx].strip()  # type: ignore[index]
        pname_raw = padded[pname_idx].strip() if pname_idx is not None else ""
        if not pid_raw:
            continue

        if pid_raw.upper() in ("TOTAL", "SUBTOTAL", "FUND TOTAL", "GRAND TOTAL"):
            target_idx = amt_idx if amt_idx is not None else wide_columns[0][0]
            try:
                stated_subtotal = parse_money_decimal(padded[target_idx], loc)
            except ValueError:
                pass
            continue

        deal_id = padded[deal_idx].strip() if deal_idx is not None else ""
        desc = padded[desc_idx].strip() if desc_idx is not None else ""

        if amt_idx is not None:
            raw_val = padded[amt_idx]
            amount = parse_money_decimal(raw_val, loc)
            cell_ref = f"{get_column_letter(amt_idx + 1)}{r_offset}"
            item_id = (
                padded[item_idx].strip()
                if item_idx is not None and padded[item_idx].strip()
                else f"LINE-{len(items) + 1:03d}"
            )
            cat = (
                _normalize_category(padded[cat_idx])
                if cat_idx is not None and padded[cat_idx].strip()
                else ItemCategory.MANAGEMENT_FEE
            )
            items.append(
                NoticeLineItem(
                    item_id=item_id,
                    partner_id=pid_raw,
                    partner_name=pname_raw,
                    category=cat,
                    reported_amount=amount,
                    deal_id=deal_id,
                    description=desc,
                    source_ref=SourceCellRef(
                        file_name=p.name,
                        sheet_name=active_sheet,
                        cell_ref=cell_ref,
                        raw_value=raw_val,
                    ),
                )
            )
        else:
            for w_idx, w_cat, w_label in wide_columns:
                raw_val = padded[w_idx]
                if not raw_val.strip():
                    continue
                amount = parse_money_decimal(raw_val, loc)
                cell_ref = f"{get_column_letter(w_idx + 1)}{r_offset}"
                items.append(
                    NoticeLineItem(
                        item_id=f"{pid_raw}-{w_cat.value[:3]}-{r_offset}",
                        partner_id=pid_raw,
                        partner_name=pname_raw,
                        category=w_cat,
                        reported_amount=amount,
                        deal_id=deal_id,
                        description=desc or w_label,
                        source_ref=SourceCellRef(
                            file_name=p.name,
                            sheet_name=active_sheet,
                            cell_ref=cell_ref,
                            raw_value=raw_val,
                        ),
                    )
                )

    if not items:
        raise ValueError(f"No line items found in {p.name} (fail-closed)")

    if amt_idx is not None:
        computed_subtotal = q_cents(sum((it.reported_amount for it in items), ZERO))
    else:
        first_cat = wide_columns[0][1]
        computed_subtotal = q_cents(
            sum((it.reported_amount for it in items if it.category == first_cat), ZERO)
        )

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
        detected_locale=loc,
        header_row_used=hdr_idx,
        sheet_used=active_sheet,
    )
