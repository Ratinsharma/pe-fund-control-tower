import { useState } from "react";
import type { FeeTermSheetInput, PortfolioFeeType } from "@caliper/engine";
import { parseCompanyFeesCsv, parseInvestmentsCsv, readTypedAmount, type CsvResult } from "./csv.ts";
import {
  companyFeeError,
  FEE_TYPE_LABELS,
  feesInPeriod,
  hasNonPayingInvestors,
  investmentError,
  stepDownIntoInvestedMidPeriod,
  usesInvestedCapital,
  type CompanyFeeRow,
  type InvestmentRow,
  type PeriodFacts,
} from "./facts.ts";
import { readTableFile, TABLE_FILES } from "./xlsxImport.ts";

const EMPTY_INVESTMENT: InvestmentRow = {
  company: "",
  security: "",
  purchaseDate: "",
  cost: "",
  soldCost: "",
  soldDate: "",
  writtenDown: "",
  writtenDownDate: "",
  document: "",
  page: "",
};

const EMPTY_FEE: CompanyFeeRow = {
  creditDate: "",
  company: "",
  feeType: "MONITORING",
  amount: "",
  document: "",
  page: "",
};

interface PanelProps {
  terms: FeeTermSheetInput;
  facts: PeriodFacts;
  disabled: boolean;
  fmt: (raw: string) => string;
  onChange: (patch: Partial<PeriodFacts>) => void;
  onImport: (patch: Partial<PeriodFacts>, what: string) => void;
  onError: (message: string | null) => void;
}

/** Puts the row back where it was, or at the end when it is new. */
function withRow<T>(rows: readonly T[], row: T, at: number | null): T[] {
  return at === null ? [...rows, row] : rows.map((r, i) => (i === at ? row : r));
}

function Source({ document, page }: { document: string; page: string }) {
  return document || page ? `${document || "no document"}, p. ${page || "missing"}` : "Missing";
}

function Text(props: {
  label: string;
  value: string;
  disabled: boolean;
  type?: "text" | "date";
  onChange: (v: string) => void;
}) {
  return (
    <label className="field">
      <span className="field-label">{props.label}</span>
      <input
        type={props.type ?? "text"}
        value={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  );
}

/** Upload or paste. Used by both lists. */
function ImportBar(props: { label: string; example: string; disabled: boolean; onText: (t: string) => void; onFile: (f: File) => void }) {
  const [text, setText] = useState("");
  return (
    <details>
      <summary>Load from a file or paste rows</summary>
      <div className="stack" style={{ marginTop: 10 }}>
        <p className="small muted">
          Loading replaces the list. Dates are written YYYY-MM-DD.
        </p>
        <label className="field">
          <span className="field-label">{props.label} file (.csv, .xlsx or .xls)</span>
          <input
            type="file"
            accept={TABLE_FILES}
            disabled={props.disabled}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) props.onFile(f);
              e.currentTarget.value = "";
            }}
          />
        </label>
        <label className="field">
          <span className="field-label">Or paste rows</span>
          <textarea placeholder={props.example} value={text} disabled={props.disabled} onChange={(e) => setText(e.target.value)} />
        </label>
        <div>
          <button className="btn" disabled={props.disabled || !text.trim()} onClick={() => props.onText(text)}>
            Load pasted rows
          </button>
        </div>
      </div>
    </details>
  );
}

/** Whole-fund vs entered-investors scope, with the scaling denominator. */
function AmountScopeFields(props: {
  label: string;
  scope: PeriodFacts["creditScope"];
  facts: PeriodFacts;
  disabled: boolean;
  onChange: (patch: Partial<PeriodFacts>) => void;
  scopeKey: "creditScope" | "waiverScope";
}) {
  return (
    <>
      <label className="field">
        <span className="field-label">{props.label}</span>
        <select
          value={props.scope ?? ""}
          disabled={props.disabled}
          onChange={(e) => props.onChange({ [props.scopeKey]: e.target.value } as Partial<PeriodFacts>)}
        >
          <option value="">Choose</option>
          <option value="FUND_TOTAL">The whole fund's amount</option>
          <option value="ENTERED_INVESTORS">Only the entered investors' share</option>
          <option value="NOT_SURE">Not sure</option>
        </select>
      </label>
      {props.scope === "FUND_TOTAL" && (
        <label className="field">
          <span className="field-label">Whole fund's fee-paying commitments</span>
          <input
            value={props.facts.fundFeePayingCommitments ?? ""}
            disabled={props.disabled}
            inputMode="decimal"
            placeholder="e.g. 500000000"
            onChange={(e) => props.onChange({ fundFeePayingCommitments: e.target.value })}
          />
          <span className="small muted">
            The amount is scaled to the entered investors' share of fee-paying commitments.
          </span>
        </label>
      )}
    </>
  );
}

export function PeriodQuestionsPanel({ terms, facts, disabled, onChange }: PanelProps) {
  return (
    <section className="card stack" aria-labelledby="period-questions-title">
      <h2 id="period-questions-title">Questions for this period</h2>
      <div className="term-grid">
        <div className="term-card">
          <label className="field">
            <span className="field-label">Is the fee billed after the period, or before it?</span>
            <select
              value={facts.billingTiming ?? ""}
              disabled={disabled}
              onChange={(e) => onChange({ billingTiming: e.target.value as PeriodFacts["billingTiming"] })}
            >
              <option value="">Choose</option>
              <option value="IN_ARREARS">After the period (in arrears)</option>
              <option value="IN_ADVANCE">Before the period (in advance)</option>
              <option value="NOT_SURE">Not sure</option>
            </select>
          </label>
        </div>
        {facts.agreementChanged !== undefined && (
          <div className="term-card">
            <label className="field">
              <span className="field-label">Has the agreement changed since the last period?</span>
              <select
                value={facts.agreementChanged}
                disabled={disabled}
                onChange={(e) =>
                  onChange({ agreementChanged: e.target.value as PeriodFacts["agreementChanged"] })
                }
              >
                <option value="">Choose</option>
                <option value="NO">No</option>
                <option value="YES">Yes</option>
                <option value="NOT_SURE">Not sure</option>
              </select>
            </label>
          </div>
        )}
        {usesInvestedCapital(terms) && (
          <div className="term-card">
            <label className="field">
              <span className="field-label">
                If an investment is bought, sold or written down during the period, does this period's fee change?
              </span>
              <select
                value={facts.investedTiming}
                disabled={disabled}
                onChange={(e) => onChange({ investedTiming: e.target.value as PeriodFacts["investedTiming"] })}
              >
                <option value="">Choose</option>
                <option value="DAILY">Yes, from that day</option>
                <option value="FIRST_DAY">No, the amount on the first day is used for the whole period</option>
                <option value="NOT_SURE">Not sure</option>
              </select>
              <span className="small muted">
                Under first-day basis, a purchase dated on the first day counts; purchases, sales, and write-downs after the first day do not change this period&apos;s fee.
              </span>
            </label>
            {facts.billingTiming === "IN_ADVANCE" &&
              facts.investedTiming === "FIRST_DAY" &&
              terms.step_down_period_rule === "SPLIT_BY_DAYS" &&
              stepDownIntoInvestedMidPeriod(terms) && (
                <label className="field">
                  <span className="field-label">
                    When days are split in advance, is the invested amount taken on the first day or the step-down date?
                  </span>
                  <select
                    value={facts.advanceSplitBasisDate ?? ""}
                    disabled={disabled}
                    onChange={(e) =>
                      onChange({ advanceSplitBasisDate: e.target.value as PeriodFacts["advanceSplitBasisDate"] })
                    }
                  >
                    <option value="">Choose</option>
                    <option value="FIRST_DAY">On the first day of the period</option>
                    <option value="STEP_DOWN_DATE">On the step-down date</option>
                    <option value="NOT_SURE">Not sure</option>
                  </select>
                </label>
              )}
          </div>
        )}

        <div className="term-card">
          <label className="field">
            <span className="field-label">Did the manager waive any of this period's fee?</span>
            <select
              value={facts.waiverAnswer}
              disabled={disabled}
              onChange={(e) => onChange({ waiverAnswer: e.target.value as PeriodFacts["waiverAnswer"] })}
            >
              <option value="">Choose</option>
              <option value="YES">Yes</option>
              <option value="NO">No</option>
              <option value="NOT_SURE">Not sure</option>
            </select>
          </label>
          {facts.waiverAnswer === "YES" && (
            <>
              <Text
                label="Waived amount"
                value={facts.waiverAmount}
                disabled={disabled}
                onChange={(v) => onChange({ waiverAmount: readTypedAmount(v) })}
              />
              <div className="doc-row">
                <Text
                  label="Document"
                  value={facts.waiverDocument}
                  disabled={disabled}
                  onChange={(v) => onChange({ waiverDocument: v })}
                />
                <Text
                  label="Page"
                  value={facts.waiverPage}
                  disabled={disabled}
                  onChange={(v) => onChange({ waiverPage: v })}
                />
              </div>
              <label className="field">
                <span className="field-label">Is it shared among fee-paying investors by commitment?</span>
                <select
                  value={facts.waiverSharedByCommitment}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange({ waiverSharedByCommitment: e.target.value as PeriodFacts["waiverSharedByCommitment"] })
                  }
                >
                  <option value="">Choose</option>
                  <option value="YES">Yes</option>
                  <option value="NO">No</option>
                  <option value="NOT_SURE">Not sure</option>
                </select>
              </label>
              <AmountScopeFields
                label="Is the waived amount the whole fund's, or only the entered investors' share?"
                scope={facts.waiverScope}
                facts={facts}
                disabled={disabled}
                onChange={onChange}
                scopeKey="waiverScope"
              />
            </>
          )}
        </div>

        <div className="term-card">
          <label className="field">
            <span className="field-label">
              Does this bill include a catch-up charge for an investor who joined late or increased their commitment?
            </span>
            <select
              value={facts.lateInvestorAnswer}
              disabled={disabled}
              onChange={(e) => onChange({ lateInvestorAnswer: e.target.value as PeriodFacts["lateInvestorAnswer"] })}
            >
              <option value="">Choose</option>
              <option value="YES">Yes</option>
              <option value="NO">No</option>
              <option value="NOT_SURE">Not sure</option>
            </select>
          </label>
          {facts.lateInvestorAnswer === "YES" && (
            <p className="small muted">
              Late-investor catch-up lines are marked "Not checked: Caliper does not calculate late-investor catch-up." and need a decision before sign-off.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

export function InvestmentsPanel({ terms, facts, disabled, fmt, onChange, onImport, onError }: PanelProps) {
  const [draft, setDraft] = useState(EMPTY_INVESTMENT);
  const [editing, setEditing] = useState<number | null>(null);
  const set = (patch: Partial<InvestmentRow>) => setDraft((d) => ({ ...d, ...patch }));

  const accept = (res: CsvResult<InvestmentRow>, from: string) => {
    onError(res.ok ? null : res.error.message);
    if (!res.ok) return;
    setEditing(null);
    onImport({ investments: res.items }, `${res.items.length} investment(s) from ${from}`);
  };
  const addRow = () => {
    const row: InvestmentRow = {
      ...draft,
      cost: readTypedAmount(draft.cost),
      soldCost: readTypedAmount(draft.soldCost),
      writtenDown: readTypedAmount(draft.writtenDown),
    };
    const error = investmentError(row);
    onError(error);
    if (error) return;
    onChange({ investments: withRow(facts.investments, row, editing) });
    setEditing(null);
    setDraft(EMPTY_INVESTMENT); // clear every field incl. document/page — no stale source on the next row
  };

  return (
    <section className="card stack" aria-labelledby="investments-title">
      <div>
        <h2 id="investments-title">Investments</h2>
        <p className="muted small">
          {usesInvestedCapital(terms)
            ? "This period's fee is charged on invested capital, so these costs decide the answer."
            : "Not used for this period: the fee is charged on commitments."}{" "}
          The purchase day counts. From the day of a sale or write-down, the lower amount is used. Enter a write-down only if the agreement lowers the fee for it.
          If part of an investment was sold on different dates, enter one row for each part, with its own cost and sale.
        </p>
      </div>

      {usesInvestedCapital(terms) && (
        <>
          <label className="field" style={{ maxWidth: 560 }}>
            <span className="field-label">Are these costs the whole fund's, or only the entered investors' share?</span>
            <select
              value={facts.costScope ?? ""}
              disabled={disabled}
              onChange={(e) => onChange({ costScope: e.target.value as PeriodFacts["costScope"] })}
            >
              <option value="">Choose</option>
              <option value="FUND_TOTAL">The whole fund's costs</option>
              <option value="ENTERED_INVESTORS">Only the entered investors' share</option>
              <option value="NOT_SURE">Not sure</option>
            </select>
          </label>
          {facts.costScope === "FUND_TOTAL" && (
            <label className="field" style={{ maxWidth: 360 }}>
              <span className="field-label">Whole fund's total commitments</span>
              <input
                value={facts.fundTotalCommitments ?? ""}
                disabled={disabled}
                inputMode="decimal"
                placeholder="e.g. 500000000"
                onChange={(e) => onChange({ fundTotalCommitments: e.target.value })}
              />
              <span className="small muted">Costs are scaled to the entered investors' share of commitments.</span>
            </label>
          )}
        </>
      )}

      {hasNonPayingInvestors(terms) && (
        <label className="field" style={{ maxWidth: 460 }}>
          <span className="field-label">Do these costs include the share of investors who pay no fee?</span>
          <select
            value={facts.costIncludesNonPaying}
            disabled={disabled}
            onChange={(e) => onChange({ costIncludesNonPaying: e.target.value as PeriodFacts["costIncludesNonPaying"] })}
          >
            <option value="">Choose</option>
            <option value="YES">Yes, they are the whole fund's costs</option>
            <option value="NO">No, only the share of investors who pay</option>
          </select>
        </label>
      )}

      {facts.investments.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Company</th>
                <th>Security</th>
                <th>Bought</th>
                <th className="num">Cost</th>
                <th className="num">Cost of part sold</th>
                <th className="num">Written down</th>
                <th>Source</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {facts.investments.map((r, i) => (
                <tr key={i}>
                  <td>{r.company}</td>
                  <td>{r.security}</td>
                  <td>{r.purchaseDate || "Missing"}</td>
                  <td className="num">{fmt(r.cost)}</td>
                  <td className="num">
                    {r.soldCost.trim() ? fmt(r.soldCost) : "None"}
                    {r.soldDate && <div className="small muted">{r.soldDate}</div>}
                  </td>
                  <td className="num">
                    {r.writtenDown.trim() ? fmt(r.writtenDown) : "None"}
                    {r.writtenDownDate && <div className="small muted">{r.writtenDownDate}</div>}
                  </td>
                  <td>
                    <Source document={r.document} page={r.page} />
                  </td>
                  <td className="num">
                    <button
                      className="btn"
                      disabled={disabled}
                      aria-label={`Edit ${r.company} ${r.security}`}
                      onClick={() => {
                        setDraft(r);
                        setEditing(i);
                      }}
                    >
                      Edit
                    </button>{" "}
                    <button
                      className="btn"
                      disabled={disabled}
                      aria-label={`Remove ${r.company} ${r.security}`}
                      onClick={() => {
                        setEditing(null);
                        onChange({ investments: facts.investments.filter((_, j) => j !== i) });
                      }}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="entry-grid">
        <Text label="Company" value={draft.company} disabled={disabled} onChange={(v) => set({ company: v })} />
        <Text label="Security (optional)" value={draft.security} disabled={disabled} onChange={(v) => set({ security: v })} />
        <Text label="Purchase date" type="date" value={draft.purchaseDate} disabled={disabled} onChange={(v) => set({ purchaseDate: v })} />
        <Text label="Cost" value={draft.cost} disabled={disabled} onChange={(v) => set({ cost: v })} />
        <Text label="Cost of part sold" value={draft.soldCost} disabled={disabled} onChange={(v) => set({ soldCost: v })} />
        <Text label="Sale date" type="date" value={draft.soldDate} disabled={disabled} onChange={(v) => set({ soldDate: v })} />
        <Text label="Amount written down" value={draft.writtenDown} disabled={disabled} onChange={(v) => set({ writtenDown: v })} />
        <Text label="Write-down date" type="date" value={draft.writtenDownDate} disabled={disabled} onChange={(v) => set({ writtenDownDate: v })} />
        <Text label="Document" value={draft.document} disabled={disabled} onChange={(v) => set({ document: v })} />
        <Text label="Page" value={draft.page} disabled={disabled} onChange={(v) => set({ page: v })} />
      </div>
      <div>
        <button className="btn" disabled={disabled} onClick={addRow}>
          {editing === null ? "Add investment" : `Save changes to row ${editing + 1}`}
        </button>
      </div>
      <ImportBar
        label="Investments"
        example={"company,security,purchase_date,cost,sold_cost,sold_date,written_down,written_down_date,document,page\nMeridian,Series A,2024-03-01,60000000.00,,,,,Schedule of investments,3"}
        disabled={disabled}
        onText={(t) => accept(parseInvestmentsCsv(t), "pasted rows")}
        onFile={(f) => void readTableFile(f, parseInvestmentsCsv).then((r) => accept(r, f.name))}
      />
    </section>
  );
}

export function CompanyIncomePanel({ terms, facts, disabled, fmt, onChange, onImport, onError }: PanelProps) {
  const [draft, setDraft] = useState(EMPTY_FEE);
  const [editing, setEditing] = useState<number | null>(null);
  const set = (patch: Partial<CompanyFeeRow>) => setDraft((d) => ({ ...d, ...patch }));
  const counted = new Set(feesInPeriod(terms, facts));

  const accept = (res: CsvResult<CompanyFeeRow>, from: string) => {
    onError(res.ok ? null : res.error.message);
    if (!res.ok) return;
    setEditing(null);
    onImport({ companyFees: res.items }, `${res.items.length} amount(s) from ${from}`);
  };
  const addRow = () => {
    const row = { ...draft, amount: readTypedAmount(draft.amount) };
    const error = companyFeeError(row);
    onError(error);
    if (error) return;
    onChange({ companyFees: withRow(facts.companyFees, row, editing) });
    setEditing(null);
    setDraft(EMPTY_FEE); // clear every field incl. document/page — no stale source on the next row
  };

  return (
    <section className="card stack" aria-labelledby="income-title">
      <div>
        <h2 id="income-title">Income from portfolio companies</h2>
        <p className="muted small">
          Say whether these amounts are the whole fund's or only the entered investors' share — a whole-fund amount
          is scaled to the entered share, never credited in full to one investor. Use the date from which the
          agreement gives credit. Only dates inside the period count.
        </p>
      </div>
      <AmountScopeFields
        label="Are these amounts the whole fund's, or only the entered investors' share?"
        scope={facts.creditScope}
        facts={facts}
        disabled={disabled}
        onChange={onChange}
        scopeKey="creditScope"
      />
      <label className="confirm-check">
        <input
          type="checkbox"
          checked={facts.noIncomeThisPeriod}
          disabled={disabled}
          onChange={(e) => onChange({ noIncomeThisPeriod: e.target.checked })}
        />
        <span>There was no such income in this period</span>
      </label>

      {facts.companyFees.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Company</th>
                <th>Type</th>
                <th className="num">Amount</th>
                <th>Counts this period</th>
                <th>Source</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {facts.companyFees.map((r, i) => (
                <tr key={i}>
                  <td>{r.creditDate || "Missing"}</td>
                  <td>{r.company}</td>
                  <td>{FEE_TYPE_LABELS[r.feeType]}</td>
                  <td className="num">{fmt(r.amount)}</td>
                  <td>{counted.has(r) ? "Yes" : r.creditDate ? "No, outside the period" : "Not known"}</td>
                  <td>
                    <Source document={r.document} page={r.page} />
                  </td>
                  <td className="num">
                    <button
                      className="btn"
                      disabled={disabled}
                      aria-label={`Edit ${r.company} ${r.creditDate}`}
                      onClick={() => {
                        setDraft(r);
                        setEditing(i);
                      }}
                    >
                      Edit
                    </button>{" "}
                    <button
                      className="btn"
                      disabled={disabled}
                      aria-label={`Remove ${r.company} ${r.creditDate}`}
                      onClick={() => {
                        setEditing(null);
                        onChange({ companyFees: facts.companyFees.filter((_, j) => j !== i) });
                      }}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="entry-grid">
        <Text label="Date" type="date" value={draft.creditDate} disabled={disabled} onChange={(v) => set({ creditDate: v })} />
        <Text label="Company" value={draft.company} disabled={disabled} onChange={(v) => set({ company: v })} />
        <label className="field">
          <span className="field-label">Type</span>
          <select value={draft.feeType} disabled={disabled} onChange={(e) => set({ feeType: e.target.value as PortfolioFeeType })}>
            {Object.entries(FEE_TYPE_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <Text label="Amount" value={draft.amount} disabled={disabled} onChange={(v) => set({ amount: v })} />
        <Text label="Document" value={draft.document} disabled={disabled} onChange={(v) => set({ document: v })} />
        <Text label="Page" value={draft.page} disabled={disabled} onChange={(v) => set({ page: v })} />
      </div>
      <div>
        <button className="btn" disabled={disabled} onClick={addRow}>
          {editing === null ? "Add amount" : `Save changes to row ${editing + 1}`}
        </button>
      </div>
      <ImportBar
        label="Portfolio-company income"
        example={"date,company,type,amount,document,page\n2026-05-15,Meridian,monitoring,100000.00,Fee schedule Q2,2"}
        disabled={disabled}
        onText={(t) => accept(parseCompanyFeesCsv(t), "pasted rows")}
        onFile={(f) => void readTableFile(f, parseCompanyFeesCsv).then((r) => accept(r, f.name))}
      />
    </section>
  );
}
