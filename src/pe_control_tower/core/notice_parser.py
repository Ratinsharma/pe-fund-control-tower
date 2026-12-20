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
_PARTNER_ID_RE = re.compile(r"\b((?:GP|LP)-\d{2})\b")
_NOTICE_ID_RE = re.compile(r"Notice ID:\s*([A-Za-z0-9_-]+)")
_DATE_RE = re.compile(r"Notice Date:\s*(\d{4}-\d{2}-\d{2})")
_DUE_RE = re.compile(r"(?:Due|Value) Date:\s*(\d{4}-\d{2}-\d{2})")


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
