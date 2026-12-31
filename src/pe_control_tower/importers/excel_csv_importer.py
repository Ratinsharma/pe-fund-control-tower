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
    "entity",
    "account",
    "fee",
    "offset",
    "credit",
    "reduction",
    "call",
    "drawdown",
    "due",
    "payable",
    "wire",
    "amount",
    "commitment",
    "gross",
    "net",
    "category",
}
_TOTAL_ROW_RE = re.compile(r"^(?:GRAND\s+|FUND\s+)?(?:SUB)?TOTAL(?:\b|$)")
_AMOUNT_EXCLUDES = (
    "commitment",
    "unfunded",
    "nav",
    "balance",
    "gross",
    "capital account",
    "ownership",
    "share",
    "%",
)
_ACCOUNTING_DASHES = {"-", "—", "–", "$-", "€-", "£-", "$ -", "€ -", "£ -"}
_FOOTNOTE_PREFIXES = ("note", "footnote", "prepared by", "confidential", "wire ")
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
    if s in _ACCOUNTING_DASHES:
        return ZERO
    if not s or s.upper() == "N/A":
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

    def _find(*candidates: str, excludes: tuple[str, ...] = ()) -> str | None:
        for cand in candidates:
            if cand in lower_map and not any(ex in cand for ex in excludes):
                return lower_map[cand]
        for cand in candidates:
            for h_low, h_orig in lower_map.items():
                if any(ex in h_low for ex in excludes):
                    continue
                if cand in h_low:
                    return h_orig
        return None

    pid = _find(
        "partner_id",
        "lp_id",
        "investor_id",
        "account_id",
        "account_number",
        "account_no",
        "partner",
        "limited partner",
        "investor",
        "entity",
    )
    pname = _find(
        "partner_name",
        "lp_name",
        "investor_name",
        "limited partner",
        "entity_name",
        "investor",
        "name",
    )
    amt = _find(
        "reported_amount",
        "reported amount",
        "expected_amount",
        "expected amount",
        "fee_amount",
        "fee amount",
        "call_amount",
        "call amount",
        "amount",
        excludes=_AMOUNT_EXCLUDES,
    )
    # Only allow exact single-amount labels (avoid unrelated columns like Commitment Amount)
    if amt is not None:
        amt_low = amt.lower().strip()
        if amt_low not in (
            "reported_amount",
            "reported amount",
            "expected_amount",
            "expected amount",
            "fee_amount",
            "fee amount",
            "call_amount",
            "call amount",
            "amount",
        ):
            amt = None
    net_fee = _find(
        "net_fee",
        "net_management_fee",
        "net management fee",
        "management_fee_due",
        "management fee due",
        "quarterly management fee",
        "management_fee",
        "management fee",
        "mgmt fee",
        "fee payable",
        "net fee due",
    )
    offset = _find(
        "fee_offset",
        "fee offset",
        "fee_offset_applied",
        "fee offset credit",
        "monitoring_offset",
        "monitoring fee offset",
        "transaction fee offset",
        "offset_applied",
        "offset credit",
        "offset",
        "fee reduction",
    )
    call_amt = _find(
        "capital_call",
        "capital call",
        "call_due",
        "total_call",
        "total call due",
        "capital contribution",
        "drawdown",
        "drawdown amount",
        "net wire due",
    )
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
            # Prefer a data/template sheet over guidance/revision/definition tabs
            _skip_sheets = ("suggested guidance", "summary of revisions", "definitions", "trans. types")
            active = sheet_name
            if not active:
                for kw in ("reporting template", "call & distribution", "fee", "notice", "ilpa", "call"):
                    for s in sheet_names:
                        sl = s.lower()
                        if any(sk in sl for sk in _skip_sheets):
                            continue
                        if kw in sl:
                            active = s
                            break
                    if active:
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


def _norm_label(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("\u2013", "-").replace("\u2014", "-")).strip().lower()


def _map_ilpa_transaction_type(tx_type: str) -> ItemCategory:
    t = _norm_label(tx_type)
    if "management fee" in t:
        return ItemCategory.MANAGEMENT_FEE
    if "offset" in t or "rebate" in t:
        return ItemCategory.FEE_OFFSET
    if "recallable" in t:
        return ItemCategory.RECALLABLE_DISTRIBUTION
    if "distribution" in t:
        return ItemCategory.DISTRIBUTION
    if "interest" in t:
        return ItemCategory.EQUALIZATION_INTEREST
    return ItemCategory.CAPITAL_CALL


def _find_ilpa_v2_reporting_column(rows: list[list[str]], lp_id: str) -> int | None:
    lp_low = lp_id.lower().strip()
    alloc_row_idx: int | None = None
    alloc_col_idx: int | None = None
    for r_idx, row in enumerate(rows[:20]):
        for c_idx, cell in enumerate(row):
            cl = _norm_label(cell)
            if not cl:
                continue
            if (lp_low and f"{lp_low}'s allocation" in cl) or (
                "allocation of total fund" in cl
                and "total fund (incl" not in cl
                and "gp's allocation" not in cl
                and "gp allocation" not in cl
            ):
                alloc_row_idx = r_idx
                alloc_col_idx = c_idx
                break
        if alloc_col_idx is not None:
            break
    if alloc_col_idx is None:
        return None
    # Verify QTD period column at or just right of alloc_col_idx in rows above
    for r_idx in range(0, alloc_row_idx or 0):
        row = rows[r_idx]
        if alloc_col_idx < len(row) and _norm_label(row[alloc_col_idx]) == "qtd":
            return alloc_col_idx
        for c_idx in range(alloc_col_idx, min(len(row), alloc_col_idx + 3)):
            if _norm_label(row[c_idx]) == "qtd":
                return c_idx
    return alloc_col_idx


def _try_parse_ilpa_v2_reporting_template(
    p: Path,
    active_sheet: str,
    rows: list[list[str]],
    locale: str,
    enforce_subtotal_gate: bool,
) -> ImportResult | None:
    """Parse official ILPA Reporting Template v2.0 layout (Section A.1 vertical NAV/fee statement)."""
    sheet_low = _norm_label(active_sheet)
    top_text = " ".join(_norm_label(c) for row in rows[:20] for c in row if c)
    is_reporting_sheet = "reporting template" in sheet_low or (
        "a.1 nav reconciliation" in top_text or "capital account statement for" in top_text
    )
    if not is_reporting_sheet:
        return None

    has_net_mgmt_row = any(
        any("management fees" in _norm_label(c) and "net of offsets" in _norm_label(c) for c in row[:4])
        for row in rows[:60]
    )
    if not has_net_mgmt_row:
        return None

    lp_id = "LP-UNKNOWN"
    for row in rows[:20]:
        for cell in row:
            m = re.search(r"capital account statement for\s+(.+)$", cell.strip(), flags=re.IGNORECASE)
            if m:
                lp_id = m.group(1).strip()
                break
            m2 = re.search(r"^(LP\s*#?\s*\w+)'s allocation", cell.strip(), flags=re.IGNORECASE)
            if m2:
                lp_id = m2.group(1).strip()
                break
        if lp_id != "LP-UNKNOWN":
            break

    qtd_col = _find_ilpa_v2_reporting_column(rows, lp_id)
    if qtd_col is None:
        return None

    gross_val: Decimal | None = None
    rebate_val: Decimal = ZERO
    waiver_val: Decimal = ZERO
    offset_row: tuple[int, str, Decimal] | None = None
    net_row: tuple[int, str, Decimal] | None = None

    for r_num, row in enumerate(rows[:80], start=1):
        label = next((_norm_label(c) for c in row[:4] if _norm_label(c)), "")
        if not label or qtd_col >= len(row):
            continue
        raw_cell = row[qtd_col].strip()
        if not raw_cell:
            continue
        if "management fees" in label and "gross of offsets" in label:
            try:
                gross_val = parse_money_decimal(raw_cell, locale)
            except ValueError:
                pass
        elif "less management fee rebate" in label:
            try:
                rebate_val = parse_money_decimal(raw_cell, locale)
            except ValueError:
                pass
        elif "less fee waivers" in label:
            try:
                waiver_val = parse_money_decimal(raw_cell, locale)
            except ValueError:
                pass
        elif "less offsets to management fees" in label:
            try:
                offset_row = (r_num, raw_cell, parse_money_decimal(raw_cell, locale))
            except ValueError:
                pass
        elif "management fees" in label and "net of offsets" in label:
            try:
                net_row = (r_num, raw_cell, parse_money_decimal(raw_cell, locale))
            except ValueError:
                pass

    if net_row is None:
        return None

    items: list[NoticeLineItem] = []
    warnings: list[str] = []
    net_r_num, net_raw, net_signed = net_row
    net_abs = q_cents(abs(net_signed))
    col_letter = get_column_letter(qtd_col + 1)

    items.append(
        NoticeLineItem(
            item_id="ILPA-RPT-MF-001",
            partner_id=lp_id,
            partner_name=lp_id,
            category=ItemCategory.MANAGEMENT_FEE,
            reported_amount=net_abs,
            description="ILPA v2.0 Management Fees (Net of Offsets, Waivers & Rebates)",
            source_ref=SourceCellRef(
                file_name=p.name,
                sheet_name=active_sheet,
                cell_ref=f"{col_letter}{net_r_num}",
                raw_value=net_raw,
            ),
        )
    )

    if offset_row is not None and abs(offset_row[2]) > ZERO:
        off_r_num, off_raw, off_signed = offset_row
        items.append(
            NoticeLineItem(
                item_id="ILPA-RPT-OFF-001",
                partner_id=lp_id,
                partner_name=lp_id,
                category=ItemCategory.FEE_OFFSET,
                reported_amount=q_cents(abs(off_signed)),
                description="ILPA v2.0 Offsets to Management Fees (Applied During Period)",
                source_ref=SourceCellRef(
                    file_name=p.name,
                    sheet_name=active_sheet,
                    cell_ref=f"{col_letter}{off_r_num}",
                    raw_value=off_raw,
                ),
            )
        )

    computed_subtotal = net_abs
    subtotal_tied = True
    if gross_val is not None:
        off_signed_val = offset_row[2] if offset_row is not None else ZERO
        comp_net = q_cents(gross_val + rebate_val + waiver_val + off_signed_val)
        computed_subtotal = q_cents(abs(comp_net))
        subtotal_tied = comp_net == net_signed
        if not subtotal_tied:
            warnings.append(
                f"ILPA A.1 management fee roll-forward mismatch: components={comp_net}, reported_net={net_signed}."
            )
            if enforce_subtotal_gate:
                raise ValueError(
                    f"ILPA v2.0 Reporting Template tie-out failed in {p.name}: "
                    f"stated_net={net_abs}, computed_net={computed_subtotal}"
                )

    return ImportResult(
        detected_format="ILPA_V2_REPORTING_TEMPLATE",
        items=items,
        stated_subtotal=net_abs,
        computed_subtotal=computed_subtotal,
        subtotal_tied=subtotal_tied,
        warnings=warnings,
        detected_locale=locale,
        header_row_used=net_r_num,
        sheet_used=active_sheet,
    )


def _try_parse_ilpa_v2_capital_call_template(
    p: Path,
    active_sheet: str,
    rows: list[list[str]],
    locale: str,
    enforce_subtotal_gate: bool,
) -> ImportResult | None:
    """Parse official ILPA Capital Call & Distribution Template v2.0 layout."""
    sheet_low = _norm_label(active_sheet)
    top_text = " ".join(_norm_label(c) for row in rows[:8] for c in row if c)
    if "call & distribution" not in sheet_low and "ilpa capital call & distribution template" not in top_text:
        return None

    tx_hdr_idx: int | None = None
    desc_col: int | None = None
    type_col: int | None = None
    lp_amt_col: int | None = None
    net_amt_col: int | None = None
    for r_idx, row in enumerate(rows[:40]):
        normed = [_norm_label(c) for c in row]
        if any("transaction description" in c for c in normed) and any("transaction type" in c for c in normed):
            tx_hdr_idx = r_idx
            for c_idx, cell in enumerate(normed):
                if "transaction description" in cell and desc_col is None:
                    desc_col = c_idx
                elif "transaction type" in cell and type_col is None:
                    type_col = c_idx
                elif "lp amount" in cell and lp_amt_col is None:
                    lp_amt_col = c_idx
                elif "net amount" in cell and net_amt_col is None:
                    net_amt_col = c_idx
            break

    if tx_hdr_idx is None or desc_col is None or type_col is None or (lp_amt_col is None and net_amt_col is None):
        return None

    lp_id = "LP-UNKNOWN"
    stated_total: Decimal | None = None
    for row in rows[:tx_hdr_idx]:
        for c_idx, cell in enumerate(row):
            cl = _norm_label(cell)
            if "lp / id number" in cl or cl == "lp / id":
                for nxt in row[c_idx + 1 : c_idx + 3]:
                    if nxt.strip():
                        lp_id = nxt.strip()
                        break
            elif "lp total net amount called" in cl:
                for nxt in row[c_idx + 1 : c_idx + 3]:
                    if nxt.strip():
                        try:
                            stated_total = parse_money_decimal(nxt.strip(), locale)
                        except ValueError:
                            pass
                        break

    items: list[NoticeLineItem] = []
    net_sum = ZERO
    warnings: list[str] = []
    amt_primary_col = lp_amt_col if lp_amt_col is not None else net_amt_col
    assert amt_primary_col is not None

    for r_num, row in enumerate(rows[tx_hdr_idx + 1 :], start=tx_hdr_idx + 2):
        desc = row[desc_col].strip() if desc_col < len(row) else ""
        tx_type = row[type_col].strip() if type_col < len(row) else ""
        if not desc and not tx_type:
            continue
        desc_low = _norm_label(desc)
        if desc_low.startswith(("supplemental calculations", "waterfall/carry calculation")):
            break
        if _TOTAL_ROW_RE.match(desc.upper()) or _TOTAL_ROW_RE.match(tx_type.upper()):
            break
        raw_val = row[amt_primary_col].strip() if amt_primary_col < len(row) else ""
        if not raw_val and net_amt_col is not None and net_amt_col < len(row):
            raw_val = row[net_amt_col].strip()
            used_col = net_amt_col
        else:
            used_col = amt_primary_col
        if not raw_val:
            continue
        try:
            amt = parse_money_decimal(raw_val, locale)
        except ValueError:
            warnings.append(f"Skipped non-numeric ILPA call row {r_num}: {raw_val!r}")
            continue
        cat = _map_ilpa_transaction_type(tx_type)
        items.append(
            NoticeLineItem(
                item_id=f"ILPA-CC-{len(items) + 1:03d}",
                partner_id=lp_id,
                partner_name=lp_id,
                category=cat,
                reported_amount=q_cents(abs(amt)),
                description=desc or tx_type,
                source_ref=SourceCellRef(
                    file_name=p.name,
                    sheet_name=active_sheet,
                    cell_ref=f"{get_column_letter(used_col + 1)}{r_num}",
                    raw_value=raw_val,
                ),
            )
        )
        if net_amt_col is not None and net_amt_col < len(row) and row[net_amt_col].strip():
            try:
                net_sum = q_cents(net_sum + parse_money_decimal(row[net_amt_col].strip(), locale))
            except ValueError:
                net_sum = q_cents(net_sum + amt)
        else:
            net_sum = q_cents(net_sum + amt)

    if not items:
        return None

    subtotal_tied = stated_total is None or net_sum == stated_total
    if enforce_subtotal_gate and not subtotal_tied:
        raise ValueError(
            f"ILPA v2.0 Capital Call & Distribution tie-out failed in {p.name}: "
            f"stated={stated_total}, computed={net_sum}"
        )

    return ImportResult(
        detected_format="ILPA_V2_CAPITAL_CALL_TEMPLATE",
        items=items,
        stated_subtotal=stated_total,
        computed_subtotal=net_sum,
        subtotal_tied=subtotal_tied,
        warnings=warnings,
        detected_locale=locale,
        header_row_used=tx_hdr_idx + 1,
        sheet_used=active_sheet,
    )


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

    locale = _suggest_locale(rows)
    for ilpa_parser in (_try_parse_ilpa_v2_reporting_template, _try_parse_ilpa_v2_capital_call_template):
        ilpa_res = ilpa_parser(p, active_sheet, rows, locale, False)
        if ilpa_res is not None:
            preview = [["partner_id", "category", "reported_amount", "source_cell", "description"]]
            for it in ilpa_res.items:
                cell_ref = it.source_ref.cell_ref if it.source_ref else ""
                preview.append([it.partner_id, it.category.value, str(it.reported_amount), cell_ref, it.description])
            return {
                "file_name": p.name,
                "file_type": ftype,
                "sheet_names": sheet_names,
                "active_sheet": active_sheet,
                "detected_delimiter": delim,
                "suggested_header_row": ilpa_res.header_row_used,
                "suggested_locale": ilpa_res.detected_locale,
                "headers": preview[0],
                "raw_rows": preview[:max_rows],
                "suggested_mapping": {
                    "partner_id": "partner_id",
                    "category": "category",
                    "reported_amount": "reported_amount",
                },
                "detected_format": ilpa_res.detected_format,
                "confidence": "HIGH",
            }

    hdr_row_idx = _suggest_header_row(rows)
    headers = [c.strip() for c in rows[hdr_row_idx - 1]] if hdr_row_idx - 1 < len(rows) else []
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

    loc = (locale or _suggest_locale(rows)).strip().upper()
    if column_mapping is None and header_row is None:
        for ilpa_parser in (_try_parse_ilpa_v2_reporting_template, _try_parse_ilpa_v2_capital_call_template):
            ilpa_res = ilpa_parser(p, active_sheet, rows, loc, enforce_subtotal_gate)
            if ilpa_res is not None:
                return ilpa_res

    hdr_idx = header_row if header_row is not None else _suggest_header_row(rows)
    if hdr_idx < 1 or hdr_idx > len(rows):
        raise ValueError(f"Invalid header_row={hdr_idx} for {p.name}")

    headers = [c.strip() for c in rows[hdr_idx - 1]]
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

        if _TOTAL_ROW_RE.match(pid_raw.upper()):
            target_idx = amt_idx if amt_idx is not None else wide_columns[0][0]
            try:
                stated_subtotal = parse_money_decimal(padded[target_idx], loc)
            except ValueError:
                pass
            break

        if pid_raw.lower().startswith(_FOOTNOTE_PREFIXES):
            check_cols = [amt_idx] if amt_idx is not None else [wc[0] for wc in wide_columns]
            has_num = False
            for c_idx in check_cols:
                if c_idx is None:
                    continue
                val_s = padded[c_idx].strip()
                if not val_s:
                    continue
                try:
                    parse_money_decimal(val_s, loc)
                    has_num = True
                    break
                except ValueError:
                    continue
            if not has_num:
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
                try:
                    amount = parse_money_decimal(raw_val, loc)
                except ValueError:
                    warnings.append(
                        f"Skipped non-numeric optional cell {get_column_letter(w_idx + 1)}{r_offset} ({raw_val!r}) for {pid_raw}."
                    )
                    continue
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
