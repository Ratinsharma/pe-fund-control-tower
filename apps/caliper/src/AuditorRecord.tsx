/**
 * Part 5: Printable auditor record using browser print + `@media print`.
 * Zero libraries. Readable in black and white. No table row cut between pages.
 */

import type { NoticeVerificationReport, PeriodFeeResult } from "@caliper/engine";
import { FEE_TYPE_LABELS, periodLabel } from "./facts.ts";
import {
  currentDecision,
  type BillVersion,
  type FundWorkspaceFile,
  type TermsVersion,
} from "./ledger.ts";
import { requiredTermKeys, TERM_LABELS } from "./review.ts";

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
              const rawVal =
                key === "offset_rule"
                  ? terms.facts.offsetAnswer || "Not answered"
                  : String((terms.terms as unknown as Record<string, unknown>)[key] ?? "");
              return (
                <tr key={key}>
                  <td>{TERM_LABELS[key]}</td>
                  <td>{rawVal || "—"}</td>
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

      {terms.facts.waiverAnswer === "YES" && (
        <section className="print-section">
          <h2>Fee waiver</h2>
          <p>
            Amount: {fmt(terms.facts.waiverAmount)} · Source: {terms.facts.waiverDocument}, p.{" "}
            {terms.facts.waiverPage} · Shared by commitment: {terms.facts.waiverSharedByCommitment}
          </p>
        </section>
      )}

      <section className="print-section">
        <h2>{report ? "Bill check lines and working" : "Expected fee, no bill checked"}</h2>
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
                      <td>{item.category}</td>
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
                        <strong>{st.outputField}</strong>: {st.operation} = <strong>{st.result}</strong>{" "}
                        ({st.clauseRef})
                      </div>
                    ))}
                  </div>
                )}
                {dec && (
                  <p className="print-decision">
                    Decision: <strong>{dec.action}</strong> by {dec.decidedBy} at{" "}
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
                <td>{e.action}</td>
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
