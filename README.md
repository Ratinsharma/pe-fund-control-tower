# PE Fund Control Tower

**Institutional Private Equity Quarter-End Close, Waterfall, 3-Way Reconciliation & Glass-Box AI Control Platform (ASC 946 / ILPA)**

Built for Tier-1 Private Equity Fund Administration & Finance Automation workflows (J.P. Morgan PERES, Citco, Alter Domus, State Street, Big Four WAM).

---

## Core Design Philosophy: "Glass-Box AI"

Institutional fund controllers reject black-box AI because **LLMs cannot be trusted with ledger math**. This platform enforces a strict separation of duties:

1. **Deterministic `Decimal` Accounting Core (`core/`):** 100% of capital allocations, subsequent-close equalization, step-down management fees, 4-tier European waterfalls, ASC 946 HLBV accrued carry, 3-way reconciliations, and Partner Capital roll-forwards run in exact `Decimal` arithmetic (`ROUND_HALF_UP` + largest-remainder penny tie-out to `$0.00`).
2. **Bounded AI Copilot (`agents/`):** AI only parses PDF notices with line citations, investigates 3-way breaks with balanced `Dr == Cr` AJE proposals, and drafts CFO/LP NAV commentary.
3. **Anti-Hallucination Number-Grounding Verifier (`agents/verifier.py`):** Every `$`, `%`, and `x` multiple in AI commentary is programmatically verified against the deterministic ledger; ungrounded figures are blocked before reaching a reviewer.
4. **Zero-Key Reproducible + Live Claude Mode:** Runs 100% offline with `DeterministicReplayProvider` by default, or switches to live Claude (`ANTHROPIC_API_KEY` + `LLM_PROVIDER=anthropic`).

---

## Architecture

```mermaid
flowchart LR
    PDF["PDF Notices & Side Letters"] --> EXT["Bounded Extractor + Cross-Foot Gate"]
    CSV["3-Way Feeds (GL / Custodian / Bank)"] --> REC["Multi-Pass 3-Way Recon"]
    EXT --> CORE["Deterministic Decimal Core<br/>(Cap Calls, Fees, Waterfall, HLBV, PCAP)"]
    CORE --> REC
    CORE & REC --> AI["Break Copilot & CFO Commentary"]
    AI --> VER["Number-Grounding Verifier"]
    VER --> GATE["SOC-1 Maker-Checker Gate + SHA-256 Log"]
    GATE --> OUT["8-Tab Live Excel + ILPA PDFs + Web UI"]
```

---

## Quickstart (3 Commands)

```bash
# 1. Install editable package (or set PYTHONPATH=src)
pip install -e . --no-build-isolation --no-deps

# 2. Run Q3 2026 Close (generates synthetic fund, 8-tab Excel, 9 ILPA PDFs, audit log)
pe-close run-close

# 3. Launch Institutional Control Tower Web UI
pe-close serve --port 8000
```

---

## Measured Eval Scorecard (`pe-close eval`)

**22 / 22 PASSED (100.0%)** across 5 deterministic & adversarial dimensions:

| Dimension | Cases | What Is Proven |
| :--- | :---: | :--- |
| **Capital & Allocation Math** | 5/5 | Penny-exact `$0.00` tie-out, Close-2 equalization + 8% ACT/365 interest, LP-02 ESG excuse re-weighting, recallable capital unfunded restoration |
| **Fees & Waterfalls** | 5/5 | Post-step-down `1.50%` active invested cost, LP-01/LP-05 side-letter discounts, GP exemption, 100% monitoring fee offset, 4-tier European waterfall, HLBV zero-sum carry + American clawback monitor |
| **3-Way Reconciliation** | 5/5 | Exact 1:1 matches, multi-wire split auto-clear (`LP-01`), `$35` wire fee short-pay, T+1 timing (`LP-07`), stale EUR/USD FX (`$500,500`), >5d SLA breach (`LP-08`) |
| **Control Gates** | 3/3 | Clean PDF extraction with citations, corrupted `$10K` OCR trap blocked by cross-foot gate, Maker-Checker gate blocks NAV release while breaks are `OPEN` |
| **AI Guardrails** | 4/4 | Production commentary 100% grounded (16 claims), injected fake `$999.1M` & `3.75%` hallucinations blocked, all proposed AJEs balanced (`Dr == Cr`) |

---

## 60-Second Live Interview Demo Script

1. **Overview (`Close Control Tower`):** Show `Meridian Buyout Fund IV, L.P.` (`Q3 2026`, `$271.54M` NAV, `$22.87M` HLBV Accrued Carry) currently gated in `PENDING_REVIEW` (`8/9` controls passed).
2. **3-Way Recon & AI Copilot:** Inspect `BRK-001` (`$35` wire fee), `BRK-003` (`$125K` LP-08 SLA breach), `BRK-004` (`$87.5K` unbooked broken-deal legal wire), and `BRK-005` (`$500.5K` stale EUR/USD FX). Approve AJEs to watch `close_status` flip live to `READY_FOR_NAV_RELEASE`.
3. **Waterfall Stress Lab:** Drag the NAV Stress Multiplier slider (`0.70x` to `1.40x`) to see Tier 1–4 allocations, HLBV carry, and American clawback exposure update deterministically in real time.
4. **AI Guardrails:** Show `capital_call_corrupted_trap.pdf` blocked by the cross-foot gate, then click **Inject Fake $42.85M Claim** to watch the Number-Grounding Verifier catch and block the hallucination.
5. **Audit Artifacts:** Download the **8-tab formula-live Excel workpaper** (`.xlsx`) and **ILPA Partner Capital PDFs**, backed by `audit_log.jsonl` SHA-256 hashes.
