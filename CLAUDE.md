# CLAUDE.md — PE Fund Control Tower Engineering & Accounting Invariants

This repository is engineered for regulated **Private Equity Fund Accounting (US GAAP ASC 946 / ILPA)** using **Glass-Box AI** principles.

## Hard Architectural Invariants (Never Violate)
1. **Zero LLM Math:** All monetary calculations, partner allocations, fee schedules, 4-tier waterfalls, HLBV accrued carry, 3-way reconciliations, and XIRR must execute deterministically in `decimal.Decimal` (`ROUND_HALF_UP`, `largest_remainder_allocate` for exact `$0.00` tie-outs). Never delegate arithmetic to an LLM.
2. **Bounded AI Only:** LLMs (`AnthropicClaudeProvider` or `DeterministicReplayProvider`) may only:
   - Extract structured fields with line citations from unstructured PDF notices (`agents/notice_extractor.py`).
   - Draft break root-cause summaries and query emails (`agents/break_investigator.py`), while AJEs must always satisfy `total_debits == total_credits`.
   - Draft CFO/LP NAV commentary (`agents/commentary.py`).
3. **Mandatory Number-Grounding Gate:** All AI-generated text must pass `agents/verifier.py:verify_text_grounding()` before reaching reviewers. Any ungrounded `$`, `%`, or `x` claim fails `CTRL-08`.
4. **Maker-Checker Gate:** `close_status` cannot transition to `READY_FOR_NAV_RELEASE` while any `MATERIAL_BREAK` or `TIMING` item remains `OPEN`.

## Verification Commands
```bash
# Run unit, Excel formula, ILPA PDF, and FastAPI integration tests
pytest -v

# Run full Q3 2026 close pipeline
python -m pe_control_tower run-close

# Run 22-case Adversarial & Accounting Eval Scorecard
python -m pe_control_tower eval

# Launch Control Tower Web UI
python -m pe_control_tower serve --port 8000
```
