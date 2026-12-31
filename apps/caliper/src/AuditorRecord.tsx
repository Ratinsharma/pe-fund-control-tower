/**
 * Part 5: Printable auditor record using browser print + `@media print`.
 * Zero libraries. Readable in black and white. No table row cut between pages.
 * Plain words only — no internal enum codes or invented agreement citations.
 */

import type { NoticeVerificationReport, PeriodFeeResult } from "@caliper/engine";
import { GP_ONLY_CAVEAT_SENTENCE } from "./caveat.ts";
import { FEE_TYPE_LABELS, periodLabel, usesInvestedCapital } from "./facts.ts";
import {
  currentDecision,
  latestTieOut,
  type BillVersion,
  type FundWorkspaceFile,
  type TermsVersion,
} from "./ledger.ts";
import { requiredTermKeys, signedLines, TERM_LABELS, type TermKey } from "./review.ts";
import { SignedLines } from "./SignedLines.tsx";

interface AuditorRecordProps {
  ws: FundWorkspaceFile;
  terms: TermsVersion;
  bill: BillVersion | null;
  report: NoticeVerificationReport | null;
  expected: PeriodFeeResult | null;
  chainOk: boolean;
  isSigned: boolean;
  fmt: (raw: string | null | undefined) => string;
}

const PLAIN_BASIS: Record<string, string> = {
  COMMITTED_CAPITAL: "Committed capital",
  INVESTED_CAPITAL: "Invested capital",
  NET_INVESTED_CAPITAL: "Net invested capital",
  NAV: "Net asset value",
};

const PLAIN_TRIGGER: Record<string, string> = {
  NONE: "No step-down",
  INVESTMENT_PERIOD_END: "End of investment period",
  COMMITMENT_EXPIRY_DATE: "Commitment expiry date",
  SUCCESSOR_FUND_CLOSE: "Successor fund close",
};

const PLAIN_DAY_COUNT: Record<string, string> = {
  "ACT/365": "Actual days / 365",
  "ACT/360": "Actual days / 360",
  "ACT/ACT": "Actual days / actual year length",
  "30/360": "30-day months / 360",
  QUARTERLY_1_4: "One quarter (1/4 of year)",
};

const PLAIN_CATEGORY: Record<string, string> = {
  MANAGEMENT_FEE: "Management fee",
  FEE_OFFSET: "Fee offset credit",
  CAPITAL_CALL: "Capital call",
  DISTRIBUTION: "Distribution",
  RECALLABLE_DISTRIBUTION: "Recallable distribution",
  EQUALIZATION_PRINCIPAL: "Late-investor catch-up",
  EQUALIZATION_INTEREST: "Late-investor catch-up interest",
};

const PLAIN_ANSWER: Record<string, string> = {
  YES: "Yes",
  NO: "No",
  NOT_SURE: "Not sure",
  DAILY: "Yes, from that day",
  FIRST_DAY: "No, the amount on the first day is used",
  IN_ARREARS: "After the period (in arrears)",
  IN_ADVANCE: "Before the period (in advance)",
  SPLIT_BY_DAYS: "Split by days",
  OPENING_WHOLE_PERIOD: "Opening rate and basis for the whole period",
  OTHER: "Something else (not modelled)",
  STEP_DOWN_DATE: "On the step-down date",
  FUND_TOTAL: "Whole fund amount, scaled to entered share",
  ENTERED_INVESTORS: "Entered investors' share only",
  "": "Not answered",
};

const PLAIN_STEP_FIELD: Record<string, string> = {
  grossFeeBeforeDiscount: "Fee before discount",
  discountAmount: "Discount",
  grossFee: "Fee before credits",
  currentOffsetShare: "Share of this period's credit",
  priorCarryforwardIn: "Credit carried in",
  appliedOffset: "Credit used",
  carryforwardOut: "Credit left over",
  waiverApplied: "Fee waiver",
  trueUpAdjustment: "Prior-period adjustment",
  netFee: "Expected fee",
  feeLineGross: "Fee before offset",
};

const PLAIN_ROUNDING: Record<string, string> = {
  LARGEST_REMAINDER_FUND_ALLOC: "largest remainder",
};

const PLAIN_DECISION: Record<string, string> = {
  ACCEPT: "Accepted as billed",
  DISPUTE: "Disputed",
  ASK_ADMIN: "Asked administrator",
};

function plainTermValue(key: TermKey, terms: TermsVersion): string {
  if (key === "offset_rule") return PLAIN_ANSWER[terms.facts.offsetAnswer] ?? "Not answered";
  const raw = String((terms.terms as unknown as Record<string, unknown>)[key] ?? "");
  if (key === "fee_basis_pre_step_down" || key === "fee_basis_post_step_down") {
    return PLAIN_BASIS[raw] ?? raw;
  }
  if (key === "step_down_trigger") return PLAIN_TRIGGER[raw] ?? raw;
  if (key === "step_down_period_rule") return PLAIN_ANSWER[raw] ?? raw;
  if (key === "day_count") return PLAIN_DAY_COUNT[raw] ?? raw;
  return raw || "—";
}

function sourceCitation(terms: TermsVersion, key: string): string {
  const src = terms.sources[key];
  if (!src?.document) return "No source entered";
  return src.page ? `${src.document}, p. ${src.page}` : src.document;
}

export function AuditorRecord({
  ws,
  terms,
  bill,
  report,
  expected,
  chainOk,
  isSigned,
  fmt,
}: AuditorRecordProps) {
  const statusText = !chainOk
    ? "Failed history check"
    : isSigned
      ? "Signed off"
      : "DRAFT";
  const periodText = periodLabel(terms.terms.period_start, terms.terms.period_end);
  const lastHash = ws.log.length > 0 ? ws.log[ws.log.length - 1]!.hash : "None";
  const termKeys = requiredTermKeys(terms.terms);
  const signOff = ws.signOffs.find(
    (s) => s.termsVersion === ws.activeTermsVersion && s.billVersion === ws.activeBillVersion,
  );

  const signed = isSigned && bill && !report ? signedLines(ws, bill) : null;
  const notChecked = bill?.notChecked ?? [];
  const tieOut = latestTieOut(ws, terms.version);

  return (
    <div className="auditor-record" aria-hidden="true">
      {!isSigned && <div className="print-draft-mark">DRAFT</div>}

      <header className="print-header">
        <h1>{terms.terms.fund_name} — Auditor Record</h1>
        <p>
          <strong>Period:</strong> {periodText} &nbsp;|&nbsp;
          <strong>Terms:</strong> v{terms.version} &nbsp;|&nbsp;
          <strong>Bill:</strong> {bill ? `v${bill.version} (${bill.fileName})` : "None loaded"} &nbsp;|&nbsp;
          <strong>Status:</strong> {statusText}
        </p>
        <p>
          <strong>{GP_ONLY_CAVEAT_SENTENCE}</strong>
        </p>
        <p>
          <strong>Names were typed, not proven.</strong>
        </p>
      </header>

      <section className="print-section">
        <h2>Terms and confirmation</h2>
        <table>
          <thead>
            <tr>
              <th>Term</th>
              <th>Value</th>
              <th>Document</th>
              <th>Page</th>
              <th>Confirmed by</th>
              <th>When</th>
            </tr>
          </thead>
          <tbody>
            {termKeys.map((key) => {
              const src = terms.sources[key];
              return (
                <tr key={key}>
                  <td>{TERM_LABELS[key]}</td>
                  <td>{plainTermValue(key, terms)}</td>
                  <td>{src?.document || "—"}</td>
                  <td>{src?.page || "—"}</td>
                  <td>{src?.confirmed ? src.confirmedBy || "Confirmed" : "Not confirmed"}</td>
                  <td>{src?.confirmedAt ? src.confirmedAt.slice(0, 19) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="print-section">
        <h2>Answers for this period</h2>
        <table>
          <thead>
            <tr>
              <th>Question</th>
              <th>Answer</th>
            </tr>
          </thead>
          <tbody>
            {terms.facts.agreementChanged !== undefined && (
              <tr>
                <td>Has the agreement changed since the last period?</td>
                <td>{PLAIN_ANSWER[terms.facts.agreementChanged] ?? "Not answered"}</td>
              </tr>
            )}
            <tr>
              <td>Is the fee billed after the period, or before it?</td>
              <td>{PLAIN_ANSWER[terms.facts.billingTiming ?? ""] ?? "Not answered"}</td>
            </tr>
            <tr>
              <td>Does a purchase, sale or write-down during the period change the fee?</td>
              <td>
                {usesInvestedCapital(terms.terms)
                  ? (PLAIN_ANSWER[terms.facts.investedTiming] ?? "Not answered")
                  : "Not asked: the fee is not charged on invested capital"}
              </td>
            </tr>
            <tr>
              <td>Did the manager waive any of this period's fee?</td>
              <td>
                {PLAIN_ANSWER[terms.facts.waiverAnswer] ?? "Not answered"}
                {terms.facts.waiverAnswer === "YES" && terms.facts.waiverAmount
                  ? ` (${fmt(terms.facts.waiverAmount)}, scope: ${PLAIN_ANSWER[terms.facts.waiverScope ?? ""] ?? "Not answered"}, shared by commitment: ${PLAIN_ANSWER[terms.facts.waiverSharedByCommitment] ?? "Not answered"}, source: ${terms.facts.waiverDocument || "missing"}, p. ${terms.facts.waiverPage || "missing"})`
                  : ""}
              </td>
            </tr>
            <tr>
              <td>Does this bill include a late-investor catch-up charge?</td>
              <td>{PLAIN_ANSWER[terms.facts.lateInvestorAnswer] ?? "Not answered"}</td>
            </tr>
            <tr>
              <td>Does portfolio-company income reduce the fee?</td>
              <td>
                {PLAIN_ANSWER[terms.facts.offsetAnswer] ?? "Not answered"}
                {terms.facts.noIncomeThisPeriod
                  ? " (no income this period)"
                  : terms.facts.offsetAnswer === "YES"
                    ? ` (amount scope: ${PLAIN_ANSWER[terms.facts.creditScope ?? ""] ?? "Not answered"})`
                    : ""}
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section className="print-section">
        <h2>Investors</h2>
        <table>
          <thead>
            <tr>
              <th>Investor</th>
              <th>Name</th>
              <th className="num">Commitment</th>
              <th className="num">Discount</th>
              <th className="num">Credit carried in</th>
            </tr>
          </thead>
          <tbody>
            {(terms.terms.partners ?? []).map((p) => (
              <tr key={p.partner_id}>
                <td>{p.partner_id}</td>
                <td>{p.partner_name || "—"}</td>
                <td className="num">{fmt(String(p.commitment_usd))}</td>
                <td className="num">{String(p.fee_discount_pct ?? "0")}</td>
                <td className="num">{fmt(String(p.prior_offset_carryforward ?? "0"))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {terms.facts.investments.length > 0 && (
        <section className="print-section">
          <h2>Investments</h2>
          <table>
            <thead>
              <tr>
                <th>Company</th>
                <th>Security</th>
                <th>Bought</th>
                <th className="num">Cost</th>
                <th className="num">Sold</th>
                <th className="num">Written down</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {terms.facts.investments.map((inv, i) => (
                <tr key={i}>
                  <td>{inv.company}</td>
                  <td>{inv.security || "—"}</td>
                  <td>{inv.purchaseDate || "—"}</td>
                  <td className="num">{fmt(inv.cost)}</td>
                  <td className="num">{inv.soldCost ? `${fmt(inv.soldCost)} (${inv.soldDate})` : "None"}</td>
                  <td className="num">
                    {inv.writtenDown ? `${fmt(inv.writtenDown)} (${inv.writtenDownDate})` : "None"}
                  </td>
                  <td>
                    {inv.document}, p. {inv.page}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {terms.facts.companyFees.length > 0 && (
        <section className="print-section">
          <h2>Portfolio-company income</h2>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Company</th>
                <th>Type</th>
                <th className="num">Amount</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {terms.facts.companyFees.map((f, i) => (
                <tr key={i}>
                  <td>{f.creditDate}</td>
                  <td>{f.company}</td>
                  <td>{FEE_TYPE_LABELS[f.feeType]}</td>
                  <td className="num">{fmt(f.amount)}</td>
                  <td>
                    {f.document}, p. {f.page}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="print-section">
        <h2>{report
            ? "Bill check lines and working"
            : signed
              ? "Signed bill and decisions, as recorded"
              : bill
                ? "Bill loaded, not checked"
                : "Expected fee, no bill checked"}</h2>
        {report ? (
          report.items.map((item) => {
            const dec = currentDecision(ws, item);
            const unchecked = item.expectedAmount === null || item.coverageStatus === "NOT_EVALUATED";
            return (
              <div className="print-line-card" key={item.itemId}>
                <table>
                  <thead>
                    <tr>
                      <th>Investor</th>
                      <th>Line</th>
                      <th className="num">Billed</th>
                      <th className="num">Expected</th>
                      <th className="num">Difference</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{item.partnerId}</td>
                      <td>{PLAIN_CATEGORY[item.category] ?? item.category}</td>
                      <td className="num">{fmt(item.reportedAmount)}</td>
                      <td className="num">{item.expectedAmount !== null ? fmt(item.expectedAmount) : "—"}</td>
                      <td className="num">{item.variance !== null ? fmt(item.variance) : "—"}</td>
                      <td>{unchecked ? "Not checked" : item.plainCause || item.explanation}</td>
                    </tr>
                  </tbody>
                </table>
                {item.partnerWorking && (
                  <div className="print-working">
                    {item.partnerWorking.working.map((st, idx) => (
                      <div key={idx}>
                        <strong>{PLAIN_STEP_FIELD[st.outputField] ?? st.outputField}</strong>:{" "}
                        {st.operation} = <strong>{st.result}</strong>
                        <div className="print-inputs">
                          Inputs:{" "}
                          {Object.entries(st.inputs)
                            .map(([k, v]) => `${k}=${PLAIN_ROUNDING[String(v)] ?? v}`)
                            .join(", ")}
                        </div>
                      </div>
                    ))}
                    <div className="print-inputs">
                      Source: {sourceCitation(terms, "fee_basis_pre_step_down")}
                      {terms.terms.step_down_trigger !== "NONE"
                        ? `; step-down: ${sourceCitation(terms, "step_down_date")}`
                        : ""}
                    </div>
                  </div>
                )}
                {dec && (
                  <p className="print-decision">
                    Decision: <strong>{PLAIN_DECISION[dec.action] ?? dec.action}</strong> by {dec.decidedBy} at{" "}
                    {dec.decidedAt.slice(0, 19)}
                    {dec.note ? ` — "${dec.note}"` : ""}
                    {dec.secondApprover
                      ? ` | Second approval: ${dec.secondApprover} at ${dec.secondApprovedAt?.slice(0, 19) ?? ""}`
                      : ""}
                  </p>
                )}
              </div>
            );
          })
        ) : signed ? (
          <>
            <p>
              This period cannot be recalculated, because some answers are missing. These are the bill and the
              decisions stored in the file.
            </p>
            <SignedLines
              lines={signed}
              fmt={fmt}
              categoryLabel={(c) => PLAIN_CATEGORY[c] ?? c}
              decisionLabel={(a) => PLAIN_DECISION[a] ?? a}
            />
          </>
        ) : expected ? (
          <table>
            <thead>
              <tr>
                <th>Investor</th>
                <th className="num">Expected fee</th>
                <th className="num">Credit used</th>
                <th className="num">Credit left over</th>
                <th className="num">Waiver</th>
              </tr>
            </thead>
            <tbody>
              {expected.partners.map((p) => (
                <tr key={p.partnerId}>
                  <td>{p.partnerId}</td>
                  <td className="num">{fmt(p.netFee)}</td>
                  <td className="num">{fmt(p.appliedOffset)}</td>
                  <td className="num">{fmt(p.carryforwardOut)}</td>
                  <td className="num">{fmt(p.waiverApplied)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>Not known — required answers or confirmations are missing.</p>
        )}
      </section>

      <section className="print-section">
        <h2>Present on the notice, not checked</h2>
        {notChecked.length === 0 ? (
          <p>No unmodelled lines were on the loaded notice.</p>
        ) : (
          <>
            <p>
              These lines were on the notice but are not modelled. They are not in the checked
              total and no verdict covers them.
            </p>
            <table>
              <thead>
                <tr>
                  <th>Notice row</th>
                  <th>Type</th>
                  <th>Description</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {notChecked.map((l) => (
                  <tr key={l.row}>
                    <td>{l.row}</td>
                    <td>{l.type}</td>
                    <td>{l.description}</td>
                    <td className="num">{l.amount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {bill?.noticeMeta && (
              <p>
                Notice: {bill.noticeMeta.fundName || "fund not stated"}, investor{" "}
                {bill.noticeMeta.lpId}, commitment {bill.noticeMeta.lpCommitment || "not stated"},
                notice date {bill.noticeMeta.noticeDate || "not stated"}, due{" "}
                {bill.noticeMeta.dueDate || "not stated"}. Supplemental fee working as printed:
                gross {bill.noticeMeta.supplemental.gross || "not given"}, waiver{" "}
                {bill.noticeMeta.supplemental.waiver || "not given"}, offset{" "}
                {bill.noticeMeta.supplemental.offset || "not given"}, net{" "}
                {bill.noticeMeta.supplemental.net || "not given"}.
              </p>
            )}
          </>
        )}
      </section>

      <section className="print-section">
        <h2>Tie out fund total</h2>
        {tieOut ? (
          <>
            <p>
              Tie-out v{tieOut.version} for terms v{tieOut.termsVersion}, saved by{" "}
              {tieOut.savedBy} at {tieOut.savedAt.slice(0, 19)} (name typed, not proven). The
              workpaper below is the saved one, exactly as stored in the fund file.
            </p>
            <pre className="mono print-workpaper">{tieOut.workpaper}</pre>
          </>
        ) : (
          <p>No tie-out has been saved in this fund file.</p>
        )}
      </section>

      {signOff && (
        <section className="print-section">
          <h2>Sign-off</h2>
          <p>
            Signed off by <strong>{signOff.signedBy}</strong> at {signOff.signedAt.slice(0, 19)} (terms v
            {signOff.termsVersion}, bill v{signOff.billVersion}). Names were typed, not proven.
          </p>
        </section>
      )}

      <section className="print-section">
        <h2>History log</h2>
        <p>
          <strong>Last hash:</strong> <span className="mono">{lastHash}</span>
        </p>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Who (typed)</th>
              <th>When (UTC)</th>
              <th>Action</th>
              <th>Before</th>
              <th>After</th>
            </tr>
          </thead>
          <tbody>
            {ws.log.map((e) => (
              <tr key={e.seq}>
                <td>{e.seq}</td>
                <td>{e.who}</td>
                <td>{e.when.slice(0, 19)}</td>
                <td>{e.action.replace(/_/g, " ").toLowerCase()}</td>
                <td>{e.oldValue}</td>
                <td>{e.newValue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
