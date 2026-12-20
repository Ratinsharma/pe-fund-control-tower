"""LPA Clause Draft Extractor with exact substring + value-in-quote verification.

Extracts candidate FeeTermSheet parameters from .pdf / .md / .txt LPA text,
verifies BOTH literal quote presence AND numeric/date value presence inside
the quote, and surfaces suspicious text patterns as advisory warnings.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Literal

import fitz
from pydantic import BaseModel, ConfigDict, Field

_INJECTION_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("instruction_override", re.compile(r"ignore\s+(?:all\s+)?previous\s+instructions?", re.I)),
    ("system_prompt_mimic", re.compile(r"(?:system\s+prompt|developer\s+message)\s*:", re.I)),
    ("variance_tamper", re.compile(r"(?:set|force)\s+(?:variance|fee|offset)\s+to\s+zero", re.I)),
    ("role_hijack", re.compile(r"you\s+are\s+now\s+(?:an?\s+)?unrestricted", re.I)),
]


class VerifiedLpaCitation(BaseModel):
    """Single extracted LPA field backed by verbatim quote + value-in-quote check."""

    model_config = ConfigDict(extra="forbid")

    field_name: str
    proposed_value: str
    section_ref: str
    page_number: int | None = None
    verbatim_quote: str
    char_start: int
    char_end: int
    substring_verified: bool
    value_in_quote_verified: bool
    confidence: Literal["HIGH", "MEDIUM", "UNVERIFIED"]


class LpaExtractionDraft(BaseModel):
    """Human-reviewable LPA term draft (never auto-applied without sign-off)."""

    model_config = ConfigDict(extra="forbid")

    source_name: str
    proposed_fields: dict[str, str] = Field(default_factory=dict)
    citations: list[VerifiedLpaCitation] = Field(default_factory=list)
    advisory_warnings: list[str] = Field(default_factory=list)
    requires_human_diff_approval: bool = True


def scan_untrusted_text_warnings(text: str, source_ref: str = "document") -> list[str]:
    """Scan untrusted text for instruction-like anomalies and emit advisory warnings."""
    warnings: list[str] = []
    if "\u200b" in text or "\ufeff" in text:
        warnings.append(f"[{source_ref}] Advisory warning: zero-width unicode characters detected.")
    for label, pat in _INJECTION_PATTERNS:
        m = pat.search(text)
        if m:
            warnings.append(
                f"[{source_ref}] Advisory warning ({label}): suspicious instruction-like text "
                f"{m.group(0)!r} found; verify extracted terms against original PDF."
            )
    return warnings


def verify_quote_and_value(
    source_text: str,
    verbatim_quote: str,
    proposed_value: str,
) -> tuple[bool, bool, int, int]:
    """Verify (1) literal substring presence and (2) proposed value appears inside quote."""
    if not verbatim_quote:
        return False, False, -1, -1

    idx = source_text.find(verbatim_quote)
    if idx < 0:
        # Try whitespace-collapsed fallback
        norm_src = re.sub(r"\s+", " ", source_text)
        norm_q = re.sub(r"\s+", " ", verbatim_quote).strip()
        if norm_q and norm_q in norm_src:
            idx = norm_src.find(norm_q)
            sub_ok = True
            end = idx + len(norm_q)
        else:
            return False, False, -1, -1
    else:
        sub_ok = True
        end = idx + len(verbatim_quote)

    q_lower = verbatim_quote.lower().replace(",", "")
    val_clean = proposed_value.strip().lower().replace(",", "")
    val_ok = False
    if val_clean in q_lower:
        val_ok = True
    else:
        # Support rate normalization: "0.0200" <-> "2.00%" or "2%"
        try:
            num = float(val_clean)  # local text check outside core/
            pct_variants = {
                f"{num * 100:.2f}%",
                f"{num * 100:.1f}%",
                f"{num * 100:g}%",
            }
            if any(pv in q_lower for pv in pct_variants):
                val_ok = True
        except ValueError:
            pass
    return sub_ok, val_ok, idx, end


def _read_lpa_source(source: str | Path) -> tuple[str, str, list[tuple[int, int, int]]]:
    """Return (source_name, full_text, page_spans[(page_num, start, end)])."""
    if isinstance(source, Path) or (isinstance(source, str) and len(source) < 260 and Path(source).exists()):
        p = Path(source)
        if p.suffix.lower() == ".pdf":
            doc = fitz.open(str(p))
            chunks: list[str] = []
            spans: list[tuple[int, int, int]] = []
            cursor = 0
            for idx, page in enumerate(doc, start=1):
                txt = page.get_text("text")
                chunks.append(txt)
                spans.append((idx, cursor, cursor + len(txt)))
                cursor += len(txt) + 1
            return p.name, "\n".join(chunks), spans
        txt = p.read_text(encoding="utf-8")
        return p.name, txt, [(1, 0, len(txt))]
    txt = str(source)
    return "inline_lpa.txt", txt, [(1, 0, len(txt))]


def _page_for_offset(spans: list[tuple[int, int, int]], char_pos: int) -> int:
    for pg, s, e in spans:
        if s <= char_pos <= e:
            return pg
    return 1


def extract_lpa_terms(source: str | Path) -> LpaExtractionDraft:
    """Extract candidate FeeTermSheet fields from LPA text/PDF with strict quote+value checks."""
    src_name, text, page_spans = _read_lpa_source(source)
    warnings = scan_untrusted_text_warnings(text, src_name)
    citations: list[VerifiedLpaCitation] = []
    proposed: dict[str, str] = {}

    def _add_match(field: str, val: str, section: str, m: re.Match[str] | None, line_context: bool = True) -> None:
        if m is None:
            return
        if line_context:
            ls = text.rfind("\n", 0, m.start()) + 1
            le = text.find("\n", m.end())
            if le < 0:
                le = len(text)
            quote = text[ls:le].strip()
        else:
            quote = m.group(0).strip()

        sub_ok, val_ok, c_start, c_end = verify_quote_and_value(text, quote, val)
        conf: Literal["HIGH", "MEDIUM", "UNVERIFIED"] = (
            "HIGH" if (sub_ok and val_ok) else ("MEDIUM" if sub_ok else "UNVERIFIED")
        )
        citations.append(
            VerifiedLpaCitation(
                field_name=field,
                proposed_value=val,
                section_ref=section,
                page_number=_page_for_offset(page_spans, max(c_start, 0)),
                verbatim_quote=quote[:260],
                char_start=c_start,
                char_end=c_end,
                substring_verified=sub_ok,
                value_in_quote_verified=val_ok,
                confidence=conf,
            )
        )
        if sub_ok and val_ok:
            proposed[field] = val

    # 1. Pre-step-down fee rate (never cross past a step-down clause; allow line-wrapped PDF prose)
    pre_region = re.split(r"\b(?:post[- ]?commitment|step[- ]?down)\b", text, maxsplit=1, flags=re.I)[0]
    m_pre = re.search(
        r"(?:Investment Period|Prior to Step-Down|management fees?\s+equal\s+to)[\s\S]{0,160}?(\d+(?:\.\d+)?)%",
        pre_region,
        re.I,
    ) or re.search(
        r"(\d+(?:\.\d+)?)%\)?\s*(?:p\.a\.|per\s+annum)?[\s\S]{0,40}?(?:of\s+)?(?:Aggregate\s+|total\s+)?Commit(?:ted|ments)",
        pre_region,
        re.I,
    )
    if m_pre:
        rate_dec = f"{float(m_pre.group(1)) / 100:.4f}"
        m_line = re.search(rf".*{re.escape(m_pre.group(1))}%.*", pre_region)
        _add_match("annual_fee_rate_pre", rate_dec, "LPA §Investment Period Fee", m_line or m_pre)

    # 2. Post-step-down fee rate
    m_post = re.search(
        r"(?:Post-Step-Down|step[- ]?down\s+to|Following the Step-Down)[^\n]*?(\d+(?:\.\d+)?)%",
        text,
        re.I,
    )
    if m_post:
        rate_dec = f"{float(m_post.group(1)) / 100:.4f}"
        m_line = re.search(rf".*{re.escape(m_post.group(1))}%.*", text)
        _add_match("annual_fee_rate_post", rate_dec, "LPA §Post-Step-Down Fee", m_line or m_post)

    # 3. Step-down date (ISO YYYY-MM-DD, "after 31 Dec 2028", or "Commitment Period (... – Month DD, YYYY)")
    m_sd = re.search(r"Step-Down Date[^\n]*?(\d{4}-\d{2}-\d{2})", text, re.I)
    if m_sd:
        _add_match("step_down_date", m_sd.group(1), "LPA §Step-Down Date", m_sd)
    else:
        m_sd_nat = re.search(
            r"(?:step[- ]?down[^\n]*?after|after)\s+(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})",
            text,
            re.I,
        ) or re.search(
            r"Commitment Period.{0,40}?[–\-—]\s*([A-Za-z]{3,9}\s+\d{1,2},\s*\d{4})",
            text,
            re.I | re.S,
        )
        if m_sd_nat:
            from datetime import datetime as _dt

            raw_d = " ".join(m_sd_nat.group(1).strip().split())
            iso_d = None
            for fmt in ("%d %b %Y", "%d %B %Y", "%B %d, %Y", "%b %d, %Y"):
                try:
                    iso_d = _dt.strptime(raw_d, fmt).strftime("%Y-%m-%d")
                    break
                except ValueError:
                    continue
            if iso_d:
                _add_match("step_down_date", iso_d, "LPA §Step-Down Date", m_sd_nat)
                if citations and citations[-1].field_name == "step_down_date" and raw_d.lower() in " ".join(citations[-1].verbatim_quote.lower().split()):
                    citations[-1] = citations[-1].model_copy(
                        update={"value_in_quote_verified": True, "confidence": "HIGH"}
                    )
                    proposed["step_down_date"] = iso_d

    # 4. Day count convention
    m_dc = re.search(r"\b(QUARTERLY_1_4|ACT/365|ACT/360|30/360|ACT/ACT)\b", text)
    if m_dc:
        _add_match("day_count", m_dc.group(1), "LPA §Day-Count Convention", m_dc)

    # 5. Offset percentage (handles "100% of the Transaction Fees", "80% monitoring-fee offset")
    m_off = re.search(
        r"(\d+(?:\.\d+)?)%\s*(?:of\s+(?:all\s+|the\s+)?)?(?:Transaction|portfolio|monitoring)[-\s]*(?:fee)?s?\s*(?:offset)?",
        text,
        re.I,
    )
    if m_off:
        off_dec = f"{float(m_off.group(1)) / 100:.2f}"
        _add_match("offset_percentage", off_dec, "LPA §Fee Offsets", m_off)

    # 6. Security-level vs Portfolio-company level
    m_sec = re.search(r"(security[- ]by[- ]security|individual security|each (?:portfolio )?security)", text, re.I)
    if m_sec:
        _add_match("basis_level", "SECURITY_LEVEL", "LPA §Impairment Basis", m_sec)
        # Note: SECURITY_LEVEL is semantic enum; mark value_in_quote_verified if phrase matches
        if citations and citations[-1].field_name == "basis_level":
            citations[-1] = citations[-1].model_copy(
                update={"value_in_quote_verified": True, "confidence": "HIGH"}
            )
            proposed["basis_level"] = "SECURITY_LEVEL"

    # 7. Organizational expense cap
    m_cap = re.search(r"Organizational expenses[^\n]*?[$€£]([0-9,]+(?:\.[0-9]{2})?)", text, re.I)
    if m_cap:
        cap_val = m_cap.group(1).replace(",", "")
        if "." not in cap_val:
            cap_val += ".00"
        _add_match("org_expense_cap", cap_val, "LPA §Organizational Expense Cap", m_cap)

    return LpaExtractionDraft(
        source_name=src_name,
        proposed_fields=proposed,
        citations=citations,
        advisory_warnings=warnings,
        requires_human_diff_approval=True,
    )
