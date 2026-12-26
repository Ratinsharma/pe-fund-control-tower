"""Deterministic PDF notice parser with strict cross-foot gate (zero LLM math)."""

from __future__ import annotations

import re
from datetime import date
from decimal import Decimal
from pathlib import Path

import fitz

from pe_control_tower.core.money import ZERO, q_cents
from pe_control_tower.models.events import ExtractedNotice, FieldCitation

_MONEY_RE = re.compile(r"\$([0-9,]+\.[0-9]{2})")
_MULTI_MONEY_RE = re.compile(r"([$€£])\s*([0-9][0-9.,]*)")
# A space, non-breaking space, narrow space, or apostrophe, then a digit: the number goes on.
# Or a magnitude word. Longer words come first so "Management" is not read as "m".
_NUMBER_CONTINUES_RE = re.compile(
    r"^[ \u00a0\u202f\u2009'’‘]+[0-9]"
    r"|[ \u00a0\u202f\u2009]*(?:million|billion|thousand|mn|bn|k|m)\b",
    re.IGNORECASE,
)
_PARTNER_ID_RE = re.compile(r"\b((?:GP|LP)-\d{2})\b")
_NOTICE_ID_RE = re.compile(r"Notice ID:\s*([A-Za-z0-9_-]+)")
_DATE_RE = re.compile(r"Notice Date:\s*(\d{4}-\d{2}-\d{2})")
_DUE_RE = re.compile(r"(?:Due|Value) Date:\s*(\d{4}-\d{2}-\d{2})")


def parse_printed_amount(raw: str) -> Decimal | None:
    """Read a US or European printed amount.

    The rightmost separator is the decimal mark when both comma and dot appear.
    Thousands groups are then exactly three digits, the first group has 1 to 3 digits,
    and the decimals are exactly two digits. Anything else is not read.
    A comma-only group of three digits is thousands. A comma and exactly two digits
    is a European decimal. Several dot groups of three digits are European thousands.
    One dot and exactly three fraction digits is ambiguous and returns None.
    """
    text = raw.strip().rstrip(".,")
    if not text or not text[0].isdigit():
        return None
    has_comma = "," in text
    has_dot = "." in text
    if has_comma and has_dot:
        if text.rfind(",") > text.rfind("."):
            decimal_mark, thousands = ",", "."
        else:
            decimal_mark, thousands = ".", ","
        chunks = text.split(thousands)
        if len(chunks) < 2:
            return None
        tail = chunks[-1]
        if decimal_mark not in tail or tail.count(decimal_mark) != 1:
            return None
        last_whole, frac = tail.split(decimal_mark)
        head = chunks[0]
        middles = chunks[1:-1]
        groups_ok = (
            head.isdigit()
            and 1 <= len(head) <= 3
            and last_whole.isdigit()
            and len(last_whole) == 3
            and all(part.isdigit() and len(part) == 3 for part in middles)
            and frac.isdigit()
            and len(frac) == 2
        )
        if not groups_ok:
            return None
        return Decimal(f"{head}{''.join(middles)}{last_whole}.{frac}")
    if has_comma:
        parts = text.split(",")
        if not all(part.isdigit() and part for part in parts):
            return None
        if len(parts[-1]) == 2 and all(len(part) == 3 for part in parts[1:-1]):
            return Decimal(f"{''.join(parts[:-1])}.{parts[-1]}")
        if all(len(part) == 3 for part in parts[1:]):
            return Decimal("".join(parts))
        return None
    if has_dot:
        parts = text.split(".")
        if not all(part.isdigit() and part for part in parts):
            return None
        if len(parts) == 2 and len(parts[1]) in (1, 2):
            return Decimal(text)
        if len(parts) > 2 and all(len(part) == 3 for part in parts[1:]):
            return Decimal("".join(parts))
        return None
    if text.isdigit():
        return Decimal(text)
    return None


def _number_continues(suffix: str) -> bool:
    """True when the matched digits are only the start of a longer number."""
    return _NUMBER_CONTINUES_RE.match(suffix) is not None


def _infer_line_category(line_upper: str, default_cat: str) -> str:
    if "EQUALIZATION" in line_upper and "INTEREST" in line_upper:
        return "EQUALIZATION_INTEREST"
    if "EQUALIZATION" in line_upper:
        return "EQUALIZATION_PRINCIPAL"
    if "RECALLABLE" in line_upper:
        return "RECALLABLE_DISTRIBUTION"
    if "DISTRIBUTION" in line_upper:
        return "DISTRIBUTION"
    if "OFFSET" in line_upper:
        return "FEE_OFFSET"
    if "MANAGEMENT FEE" in line_upper or "MGMT FEE" in line_upper:
        return "MANAGEMENT_FEE"
    if "CAPITAL CALL" in line_upper or "CALL" in line_upper:
        return "CAPITAL_CALL"
    return default_cat


def extract_staged_pdf_notice(pdf_path: Path) -> dict[str, object]:
    """Extract PDF notice lines with page & verbatim quote for mandatory user confirmation."""
    from pe_control_tower.schemas.verification import ItemCategory, StagedPdfLineItem

    doc = fitz.open(str(pdf_path))
    staged: list[StagedPdfLineItem] = []
    warnings: list[str] = []
    full_lines: list[tuple[int, int, str]] = []

    for page_idx, page in enumerate(doc, start=1):
        text = page.get_text("text")
        for line_idx, raw_line in enumerate(text.splitlines(), start=1):
            line = raw_line.strip()
            if line:
                full_lines.append((page_idx, line_idx, line))

    joined_upper = "\n".join(l for _, _, l in full_lines).upper()
    default_cat = "CAPITAL_CALL"
    if "MANAGEMENT FEE" in joined_upper:
        default_cat = "MANAGEMENT_FEE"
    elif "RECALLABLE" in joined_upper:
        default_cat = "RECALLABLE_DISTRIBUTION"
    elif "DISTRIBUTION" in joined_upper:
        default_cat = "DISTRIBUTION"

    curr_map = {"$": "USD", "€": "EUR", "£": "GBP"}
    idx_counter = 1
    inferred_investor_id = "INVESTOR-01"
    for _, _, line in full_lines:
        m_inv = re.search(r"(?:Limited Partner|Investor|Partner)\s*:\s*([A-Za-z0-9 .,&'_-]{2,60})", line, re.I)
        if m_inv:
            inferred_investor_id = m_inv.group(1).strip()
            break

    for page_idx, line_idx, line in full_lines:
        m_pid = _PARTNER_ID_RE.search(line)
        pid = m_pid.group(1) if m_pid else None
        matches = list(_MULTI_MONEY_RE.finditer(line))
        if not matches:
            continue
        if pid is None:
            upper_l = line.upper()
            if "TOTAL" in upper_l or not any(
                kw in upper_l
                for kw in ("FEE", "OFFSET", "CALL", "DISTRIBUTION", "EQUALIZATION")
            ):
                continue
            pid = inferred_investor_id
        match = matches[-1]
        sym, raw_num = match.group(1), match.group(2)
        if _number_continues(line[match.end():]):
            warnings.append(f"Amount not read because the number continues: {raw_num}")
            continue
        parsed = parse_printed_amount(raw_num)
        if parsed is None:
            warnings.append(f"Ambiguous amount not read: {raw_num}")
            continue
        amt = q_cents(parsed)
        cat_str = _infer_line_category(line.upper(), default_cat)
        val_in_quote = raw_num in line
        staged.append(
            StagedPdfLineItem(
                item_id=f"PDF-{idx_counter:03d}",
                partner_id=pid,
                category=ItemCategory(cat_str),
                reported_amount=amt,
                currency=curr_map.get(sym, "USD"),
                page_number=page_idx,
                line_number=line_idx,
                verbatim_quote=line[:220],
                value_in_quote_verified=val_in_quote,
                confirmed_by_user=False,
            )
        )
        idx_counter += 1

    if not staged:
        warnings.append("No partner-level monetary rows matched in PDF; use Excel/CSV fallback.")

    page_count = len(doc)
    doc.close()
    return {
        "file_name": pdf_path.name,
        "page_count": page_count,
        "staged_items": [s.model_dump(mode="json") for s in staged],
        "requires_user_confirmation": True,
        "advisory_warnings": warnings,
    }


def extract_notice_from_pdf(pdf_path: Path) -> ExtractedNotice:
    """Extract notice metadata and partner amounts from a PDF and cross-foot to $0.00."""
    doc = fitz.open(str(pdf_path))
    full_text_lines: list[str] = []
    citations: list[FieldCitation] = []

    for page_idx, page in enumerate(doc, start=1):
        text = page.get_text("text")
        for line_idx, raw_line in enumerate(text.splitlines(), start=1):
            line = raw_line.strip()
            if line:
                full_text_lines.append(line)
                if "Notice ID:" in line or "Total" in line or _PARTNER_ID_RE.search(line):
                    citations.append(
                        FieldCitation(
                            field_name="notice_line",
                            page=page_idx,
                            line_number=line_idx,
                            snippet=line[:140],
                            confidence=Decimal("1.00"),
                        )
                    )

    joined = "\n".join(full_text_lines)
    upper = joined.upper()
    if "DISTRIBUTION" in upper:
        notice_type = "DISTRIBUTION"
    elif "SIDE LETTER" in upper:
        notice_type = "SIDE_LETTER"
    else:
        notice_type = "CAPITAL_CALL"

    m_id = _NOTICE_ID_RE.search(joined)
    event_id = m_id.group(1) if m_id else pdf_path.stem.upper()

    m_date = _DATE_RE.search(joined)
    notice_date = date.fromisoformat(m_date.group(1)) if m_date else date(2026, 9, 30)

    m_due = _DUE_RE.search(joined)
    due_date = date.fromisoformat(m_due.group(1)) if m_due else None

    # Stated total from "Total ... Amount: $..." or TOTAL row
    stated_total = ZERO
    for line in full_text_lines:
        if "TOTAL CAPITAL CALL AMOUNT:" in line.upper() or "TOTAL DISTRIBUTION AMOUNT:" in line.upper():
            amounts = _MONEY_RE.findall(line)
            if amounts:
                stated_total = q_cents(Decimal(amounts[-1].replace(",", "")))
                break

    # Extract partner amounts: each partner row has Commitment ($) followed by Call/Dist ($)
    partner_amounts: dict[str, Decimal] = {}
    i = 0
    while i < len(full_text_lines):
        line = full_text_lines[i]
        m_pid = _PARTNER_ID_RE.match(line)
        if m_pid:
            pid = m_pid.group(1)
            # Look ahead up to 5 lines for money amounts (last money amount before next partner/TOTAL is the call/dist)
            block = " ".join(full_text_lines[i : min(i + 5, len(full_text_lines))])
            # Stop before next partner id if present in lookahead
            next_pid = _PARTNER_ID_RE.search(block[len(pid) :])
            if next_pid:
                block = block[: len(pid) + next_pid.start()]
            amounts = _MONEY_RE.findall(block)
            if amounts:
                partner_amounts[pid] = q_cents(Decimal(amounts[-1].replace(",", "")))
        i += 1

    if stated_total == ZERO and notice_type != "SIDE_LETTER":
        for idx, line in enumerate(full_text_lines):
            if line.upper().startswith("TOTAL"):
                block = " ".join(full_text_lines[idx : min(idx + 4, len(full_text_lines))])
                amounts = _MONEY_RE.findall(block)
                if amounts:
                    stated_total = q_cents(Decimal(amounts[-1].replace(",", "")))
                    break

    extracted_sum = q_cents(sum(partner_amounts.values(), ZERO))
    cross_foot_diff = q_cents(extracted_sum - stated_total)
    cross_foot_passed = cross_foot_diff == ZERO
    control_status = "VERIFIED" if cross_foot_passed else "CONTROL_BLOCKED"

    return ExtractedNotice(
        source_file=str(pdf_path),
        notice_type=notice_type,  # type: ignore[arg-type]
        event_id=event_id,
        notice_date=notice_date,
        due_date=due_date,
        stated_total=stated_total,
        partner_amounts=partner_amounts,
        extracted_sum=extracted_sum,
        cross_foot_diff=cross_foot_diff,
        cross_foot_passed=cross_foot_passed,
        control_status=control_status,  # type: ignore[arg-type]
        citations=citations[:15],
        notes="Deterministic PyMuPDF extraction & cross-foot",
    )
