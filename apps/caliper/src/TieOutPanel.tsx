import { useMemo, useState } from "react";
import { EMPTY_TIE_OUT, tieOut, tieOutWorkpaper, type TieOutInput } from "./tieOut.ts";
import { GP_ONLY_FACTS } from "./review.ts";

export function TieOutPanel({ fundName, fmt }: { fundName: string; fmt: (raw: string | null) => string }) {
  const [input, setInput] = useState<TieOutInput>({ ...EMPTY_TIE_OUT, fundName });
  const [copyStatus, setCopyStatus] = useState("");
  const result = useMemo(() => tieOut(input), [input]);
  const set = (patch: Partial<TieOutInput>) => setInput((s) => ({ ...s, ...patch }));
  const field = (label: string, key: keyof TieOutInput, type = "text") => (
    <label className="field">
      <span className="field-label">{label}</span>
      <input type={type} value={String(input[key])} onChange={(e) => set({ [key]: e.target.value } as Partial<TieOutInput>)} />
    </label>
  );
  return (
    <section className="card stack" aria-label="Tie out fund total">
      <h2>Tie out fund total</h2>
      <p className="small muted">
        Does the fund's total fee in its accounts match its fee clause? Arithmetic only — facts the GP has not
        disclosed cannot be verified here.
      </p>
      <div className="grid">
        {field("Fund name", "fundName")}
        {field("Period start", "periodStart", "date")}
        {field("Period end", "periodEnd", "date")}
        <label className="field">
          <span className="field-label">Fee basis</span>
          <select value={input.basis} onChange={(e) => set({ basis: e.target.value as TieOutInput["basis"] })}>
            <option value="COMMITTED_CAPITAL">Commitments</option>
            <option value="INVESTED_CAPITAL">Invested cost</option>
            <option value="NAV">Net asset value (not supported)</option>
          </select>
        </label>
        {field("Annual rate (1.5% as 0.015)", "annualRate")}
        {field("Step-down date (optional)", "stepDownDate", "date")}
        {field("Rate after step-down", "rateAfter")}
        <label className="field">
          <span className="field-label">Period</span>
          <select value={input.periodFraction} onChange={(e) => set({ periodFraction: e.target.value as TieOutInput["periodFraction"] })}>
            <option value="QUARTER">Quarter (annual rate / 4)</option>
            <option value="YEAR">Year</option>
          </select>
        </label>
        {field("Basis amount from accounts", "basisAmount")}
        {field("Basis source document", "basisDocument")}
        {field("Basis source page", "basisPage")}
        {field("Total commitments (guard, optional)", "totalCommitments")}
        {field("Filed/audited fee, as printed", "filedFee")}
        {field("Fee source document", "feeDocument")}
        {field("Fee source page", "feePage")}
        <label className="field">
          <span className="field-label">Rounding unit of filed figure</span>
          <select value={input.roundingUnit} onChange={(e) => set({ roundingUnit: e.target.value })}>
            <option value="1">$</option>
            <option value="1000">$000</option>
            <option value="1000000">$m</option>
          </select>
        </label>
        {field("Offset disclosed (optional)", "offsetDisclosed")}
        {field("Waiver disclosed (optional)", "waiverDisclosed")}
        {field("Near-tie tolerance % (average basis, optional)", "nearTiePct")}
      </div>
      {result.problems.length > 0 ? (
        <div className="card" role="alert">
          <h3 style={{ marginTop: 0 }}>Not known — no verdict</h3>
          <ul className="small">{result.problems.map((p) => <li key={p.id}>{p.message}</li>)}</ul>
        </div>
      ) : (
        <div className="card" aria-label="Arithmetic">
          <h3 style={{ marginTop: 0 }}>Arithmetic</h3>
          <p className="small">Expected fee (clause × basis): <strong>{fmt(result.expected)}</strong></p>
          <p className="small">Filed fee (accounts, as printed): <strong>{fmt(result.filed)}</strong></p>
          <p className="small">Difference: <strong>{fmt(result.difference)}</strong></p>
          {result.impliedBasis && (
            <p className="small">
              Implied basis (back-solved from filed fee): <strong>{fmt(result.impliedBasis)}</strong> vs entered{" "}
              <strong>{fmt(result.enteredBasis)}</strong> — difference {fmt(result.basisDifference)} ({result.basisDifferencePct}%)
            </p>
          )}
          <p><strong>{result.wording}</strong></p>
        </div>
      )}
      <div className="card" aria-label="Facts only the GP knows">
        <h3 style={{ marginTop: 0 }}>Arithmetic checked. Facts only the GP knows — not verified</h3>
        <ul className="small">{GP_ONLY_FACTS.map((f) => <li key={f}>{f}</li>)}</ul>
        {result.notDisclosed.length > 0 && (
          <p className="small">
            Not disclosed in the accounts you entered: {result.notDisclosed.join(", ")}. Blank was treated as not
            disclosed, never as zero.
          </p>
        )}
        <div className="row">
          <button
            className="btn"
            onClick={() => {
              void navigator.clipboard?.writeText(result.draftQuestion).then(
                () => setCopyStatus("Draft question copied. Nothing was sent."),
                () => setCopyStatus("Copy failed — select the text below."),
              );
            }}
          >
            Copy draft question to GP / administrator
          </button>
          <button className="btn" onClick={() => window.print()}>Print workpaper</button>
        </div>
        {copyStatus && <div className="small muted">{copyStatus}</div>}
        <pre className="mono message print-workpaper">{tieOutWorkpaper(input, result)}</pre>
      </div>
    </section>
  );
}
