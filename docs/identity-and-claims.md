# Caliper — identity and claims

## Identity

Caliper is an **open-source, independent project** (not a personal sales pitch). It is an open,
independent recalculation tool for private-fund management fees: given the fee
terms and the inputs a user actually holds, it recomputes the fee, compares it
with the billed or filed amount, and separates what the arithmetic proves from
facts only the GP or administrator can know.

Caliper is:

- **Not for sale.** It is not a commercial product, a paid service, or an offer
  to check anyone else's documents.
- **Not advice.** Nothing it produces is legal, tax, accounting, investment,
  or audit advice. Its output is a recalculation and a set of questions, not a
  determination that a fee was wrong or that money is owed.
- **Not an audit.** It does not examine source records, test controls, or
  provide assurance. A matching recalculation does not prove the underlying
  facts were complete or correct.
- **Not affiliated** with any GP, administrator, auditor, ILPA, or the SEC.
  References to ILPA templates and SEC filings describe public formats and
  public evidence used for testing; they are not endorsements.

If this identity ever changes, it changes here first, in writing, before any
demo, outreach, or claim is made under the new identity.

## The one-sentence claim

> Drop in the notice, confirm the terms, and get the recalculated fee — and if
> it differs, the proven reason where one can be proven — without your
> documents leaving your computer.

Every word of that sentence is load-bearing:

- "Confirm the terms" — Caliper does not read the LPA for you. The user enters
  and confirms the terms, with source and page recorded per figure.
- "Proven reason **where one can be proven**" — a cause is named only when
  recalculating under that hypothesis reproduces the billed amount. Otherwise
  the difference is reported unexplained, and ambiguous explanations are all
  named with none crowned.
- "Without your documents leaving your computer" — the browser app makes no
  network calls (`connect-src 'none'`, enforced by test). This claim applies
  to the browser app only, and only to a build whose bundle hash is published
  with the demo.

## Supported-terms matrix

Support is stated in three classes. **Exact** means the engine can reproduce a
fee to the cent from disclosed inputs. **Near-tie only** means the basis
depends on facts that public filings do not fully disclose, so the honest
output is a quantified residual, never an exact verdict. **Not modelled**
means Caliper refuses or reports `NOT_MODELLED` rather than guessing.

| Fee feature | Class | Notes |
|---|---|---|
| Rate on aggregate commitments | Exact | Fees billed in arrears only. Billing timing is asked explicitly; billing in advance (or not sure) is refused — not modelled, never checked as arrears — in the browser tie-out and period checks, and reports `NOT_MODELLED` in the browser engine. (The Python truth-set runner computes TCW's advance-billed filings with a warning; that is test evidence, not a browser verdict.) Fund-level credits/waivers are scaled to the entered investors' share; blank tie-out offset/waiver is not disclosed, never zero, and gives no verdict. |
| Rate on invested capital / aggregate cost basis | Exact | Cost net of sales and write-downs entered by the user; post-step-down basis. |
| Step-down (committed → invested, rate change mid-period) | Exact | Including mid-quarter step-down, split by days. |
| Fee offsets (portfolio-company income) | Exact, if disclosed | Offset pool and percentage entered by the user, including deferred-interest components when disclosed. Undisclosed income is a GP-only fact (see below). |
| Waivers, discounts, fee-exempt investors | Exact, if disclosed | Entered per investor from the LPA/side letter. |
| Excused investments | Exact, if disclosed | Excused deal removed from that investor's basis. |
| Equalization / subsequent-close interest | Partial | ILPA subsequent-close interest lines are imported; full equalization recalculation is not claimed. |
| Average gross assets (two quarter-ends) | Near-tie only | "Adjusted" components are not fully separable in public filings. Residual is quantified, not exact. |
| NAV basis (point, average, lesser/greater-of commitments) | Not modelled — `NOT_EVALUATED` | NAV verdict path removed in the step-3 cut until the core is right. NAV is GP-valued and definition-dependent; point/average snapshots cannot reproduce flow-adjusted fees, and valuation is never verified here. No NAV number or verdict is shown. |
| Carried interest / waterfall | Not modelled | No carry calculation is offered or implied. |
| Partnership expenses | Not modelled | Expense lines are not checked; an ILPA notice containing them is refused whole rather than partially checked. |
| Sister-fund / multi-fund offset allocation | Not modelled | Offsets shared across funds cannot be verified from one fund's inputs. |
| Whole-company impairment tests, undisclosed write-downs | Not modelled | GP-only facts. Listed beside every verdict; never assumed absent. |
| Side-letter terms beyond discount/exempt/excuse (e.g. MFN) | Not modelled | MFN and other bespoke terms must be entered as their fee effect or the verdict does not cover them. |
| Multi-currency / FX | Not modelled | Amounts are checked in the currency entered; no conversion is performed. |

### ILPA import scope

The importer reads the ILPA Capital Call & Distribution Template (v2.0) notice
sheet and maps management-fee, investment, working-capital, and
subsequent-close-interest lines. Any other transaction type refuses the whole
notice, naming the row — Caliper never silently checks part of a notice and
presents it as the whole. ILPA's own guidance states its reporting template
"was not designed for verifying any of the GP's calculations"; Caliper's
checking layer is independent of ILPA and uses the template format only.

## Claims traced to evidence

No claim below may be quoted in stronger form than stated. Each traces to the
SEC truth set in this repository (`fixtures/truth_set.py`,
`tests/test_truth_set.py`), where every case carries its filing source and a
hand-worked expected figure.

| Claim | Evidence | Limit |
|---|---|---|
| Exact where inputs are disclosed | TCW Direct Lending LLC: 23 recorded periods (3 annual 2014–2016 + 20 quarters 2017–2021, including 17 post-step-down quarters at 0.75%/yr on aggregate cost basis) reproduce the filed fund-total fee within each case's stated tolerance — mostly half the $000 filing unit ($500), a few cases slightly wider, one filed figure derived by subtraction. | One fund, fund-total fees only; no per-LP fee is disclosed in those filings. This is not a 23/23 accuracy score: basis inputs come from the filings, the late-investor catch-up is entered as a true-up, and advance billing is computed only by the Python truth-set runner, not the browser verdict. |
| Near-tie, quantified, where facts are GP-held | Golub Capital BDC: 9/9 quarters within 1.8% (8/9 within 0.8%); annual tie-out gap 0.006%. Kennedy Lewis Capital: 8/8 quarters within 0.14%. | These are **near-ties, never exact ties**, and are counted separately in the test suite. |
| Residuals are characterised, not hidden | Pattern detection: Kennedy Lewis residuals are systematically positive (7/8 quarters, mean +0.0565%), consistent with an undisclosed capital-activity adjustment; Golub residuals are mixed-sign, consistent with rounding-level noise. | Pattern labels describe the residual series; they do not identify the undisclosed component. |
| Implied-basis back-solve | A filed fee is inverted to the basis it implies and compared with the disclosed basis (e.g. Golub FY2025: implied average basis exceeds entered by 0.0064%), producing a quantified question for the GP/administrator. | The back-solve quantifies the gap; it does not prove what caused it. |
| Hand-worked multi-investor validation | A 12-investor invented fund (side letters, excuse, exemption, mid-quarter step-down, deferred-interest offset) reproduces 11/12 investor nets to the cent; the twelfth differs by 1 cent (per-investor rounding vs largest-remainder), asserted openly in the test. | Invented fund. It validates arithmetic and allocation, not real-world terms coverage. |
| Enforcement-pattern detection | Synthetic notices modelled on SEC orders EDG (IA-5617) and TZP (IA-6908) are flagged to the cent with the proven cause named. | Synthetic inputs: the hidden fact is typed in. This proves the detector, not that an LP could have caught it from disclosed inputs alone. |

### Claims Caliper does not make

- It does not claim a fee "matches" when only the arithmetic matches. The
  verdict wording is **"Arithmetic matches entered terms — GP-only facts not
  verified."**
- It does not claim to catch errors whose inputs are undisclosed (deferred
  interest, undisclosed write-downs, intra-quarter capital activity). It
  lists those facts beside every verdict and drafts the question that would
  resolve them.
- It does not claim typical error sizes. The sample fund's $138,630.14
  difference is an invented teaching example, labelled SAMPLE wherever shown,
  not a representative catch.
- It does not claim 100% accuracy against filed fees. Where filings round or
  withhold basis components, exact reproduction is impossible in principle;
  the rigorous output is a bounded, explained residual.

## GP-only facts and the split verdict

Every verdict is split in two:

1. **Arithmetic checked** — the recalculation from entered terms and inputs,
   compared with the billed/filed amount within stated tolerance.
2. **Facts only the GP knows — not verified** — portfolio-company income
   (including deferred interest), write-downs and impairments, waivers,
   side-letter terms, intra-quarter basis changes, and per-LP allocation.
   Each is listed beside the verdict and is removed only when the user
   confirms it absent or disclosed. A tie never proves these facts away.

A fund-total versus LP-share guard blocks any verdict where entered costs
exceed entered commitments, because that pattern indicates whole-fund costs
entered against one investor's share — the single most dangerous input error
this tool is designed to refuse.

## Recorded approval wording

Where the workpaper records names, the wording is **"recorded approval"** and
nothing stronger:

> Recorded approval: [name], [date/time]. This name was typed into Caliper on
> this computer. Caliper has no login and does not verify identity; a recorded
> name is not proof that the named person reviewed or approved this
> workpaper, and two recorded names are not two-person approval.

- Typed names are a record of what was entered, not authentication.
- No signature, sign-off, or approval claim may be made from a recorded name.
- Any organisation relying on this workpaper must apply its own review and
  approval controls outside Caliper.

## Demo rules

If a hosted demo is published under this identity:

- Static hosting only; header CSP with `connect-src 'none'`, HSTS, zero
  third-party requests, fonts, or analytics; bundle SHA-256 and version in
  the footer.
- Sample data is labelled SAMPLE on screen and in every export; the sample
  difference figure is consistent everywhere it appears.
- Every quantitative claim on the page traces to the truth-set table above.
- The supported-terms matrix is published with the demo, not behind it.
- The demo is a portfolio demonstration. It does not invite submission of
  real documents, and no document submitted to it is received, stored, or
  reviewed by anyone.
