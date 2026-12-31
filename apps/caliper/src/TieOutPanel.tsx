import { useMemo, useState } from "react";
import { canonicalJson, type TieOutRecord } from "./ledger.ts";
import { tieOut, tieOutWorkpaper, type TieOutInput } from "./tieOut.ts";
import { PercentInput } from "./ui.tsx";
import { RATE_BOUNDS } from "./percent.ts";
import { GP_ONLY_FACTS } from "./review.ts";

export function TieOutPanel({
  prefill,
  saved,
  onSave,
  fmt,
}: {
  prefill: TieOutInput;
  /** Latest tie-out saved in the fund file for this period, if any. */
  saved: TieOutRecord | null;
  onSave: (input: TieOutInput) => Promise<void>;
  fmt: (raw: string | null) => string;
}) {
  const [input, setInput] = useState<TieOutInput>(saved?.input ?? prefill);
  const [copyStatus, setCopyStatus] = useState("");
  const result = useMemo(() => tieOut(input), [input]);
  const editedSinceSaved = saved !== null && canonicalJson(input) !== canonicalJson(saved.input);
  // Print shows the saved workpaper exactly as stored; an unsaved or edited
  // tie-out prints labelled as not in the fund file.
  const workpaper =
    saved && !editedSinceSaved ? saved.workpaper : tieOutWorkpaper(input, result);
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
        {saved
          ? `Showing tie-out v${saved.version} saved in the fund file by ${saved.savedBy} at ${saved.savedAt.slice(0, 19)} (name typed, not proven).`
          : "Prefilled from the loaded fund — nothing here is in the fund file until you save the tie-out."}{" "}
        Check every figure against the accounts before trusting a verdict.
        Does the fund's total fee in its accounts match its fee clause? Arithmetic only — facts the GP has not
        disclosed cannot be verified here. The filed fee is entered <strong>as printed</strong> and scaled by its
        rounding unit: 310 in $000 is $310,000, never $310.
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
            <option value="NAV">Net asset value — NOT_EVALUATED (not modelled)</option>
          </select>
        </label>
        <PercentInput label="Annual rate" value={input.annualRate} bounds={RATE_BOUNDS}
          hint="1.5 means 1.5% a year." onCommit={(d) => set({ annualRate: d })} />
        {field("Step-down date (optional)", "stepDownDate", "date")}
        <PercentInput label="Rate after step-down" value={input.rateAfter} bounds={{ ...RATE_BOUNDS, label: "Rate after step-down" }}
          hint="Only with a step-down date." onCommit={(d) => set({ rateAfter: d })} />
        <label className="field">
          <span className="field-label">Period</span>
          <select value={input.periodFraction} onChange={(e) => set({ periodFraction: e.target.value as TieOutInput["periodFraction"] })}>
            <option value="QUARTER">Quarter (annual rate / 4)</option>
            <option value="YEAR">Year</option>
          </select>
        </label>
        {field("Basis amount from accounts (actual amount, not scaled)", "basisAmount")}
        {field("Basis source document", "basisDocument")}
        {field("Basis source page", "basisPage")}
        {field("Total commitments (guard, optional)", "totalCommitments")}
        <label className="field">
          <span className="field-label">Filed/audited fee, as printed</span>
          <input value={input.filedFee} onChange={(e) => set({ filedFee: e.target.value })} />
          <span className="small muted">
            {input.filedFee.trim() && /^\d+(\.\d+)?$/.test(input.filedFee.trim())
              ? `= ${fmt(String(Number(input.filedFee) * Number(input.roundingUnit)))} after scaling by ${input.roundingUnit === "1" ? "$1" : input.roundingUnit === "1000" ? "$000" : "$m"}`
              : "Enter exactly as printed, then choose its rounding unit."}
          </span>
        </label>
        {field("Fee source document", "feeDocument")}
        {field("Fee source page", "feePage")}
        <label className="field">
          <span className="field-label">Rounding unit of filed figure</span>
          <select value={input.roundingUnit} onChange={(e) => set({ roundingUnit: e.target.value })}>
            <option value="1">$1 — as printed is the amount</option>
            <option value="1000">$000 — as printed × 1,000</option>
            <option value="1000000">$m — as printed × 1,000,000</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">Fee billed</span>
          <select value={input.billingTiming} onChange={(e) => set({ billingTiming: e.target.value as TieOutInput["billingTiming"] })}>
            <option value="">Choose</option>
            <option value="IN_ARREARS">After the period (in arrears)</option>
            <option value="IN_ADVANCE">Before the period (in advance)</option>
            <option value="NOT_SURE">Not sure</option>
          </select>
        </label>
        {(input.billingTiming === "IN_ADVANCE" || input.stepDownDate.trim()) && (
          <label className="field">
            <span className="field-label">Period containing a step-down</span>
            <select
              value={input.stepDownPeriodRule ?? ""}
              onChange={(e) => set({ stepDownPeriodRule: e.target.value as TieOutInput["stepDownPeriodRule"] })}
            >
              <option value="">Choose</option>
              <option value="SPLIT_BY_DAYS">Split by days</option>
              <option value="OPENING_WHOLE_PERIOD">Opening rate and basis for the whole period</option>
              <option value="OTHER">Something else (not modelled)</option>
              <option value="NOT_SURE">Not sure</option>
            </select>
          </label>
        )}
        {field("Offset disclosed (actual amount, not $000; 0 only if none disclosed)", "offsetDisclosed")}
        {field("Waiver disclosed (actual amount, not $000; 0 only if none disclosed)", "waiverDisclosed")}
        <label className="field">
          <span className="field-label">Near-tie tolerance % (average basis, optional)</span>
          <input inputMode="decimal" value={input.nearTiePct}
            aria-invalid={input.nearTiePct.trim() !== "" && !(Number(input.nearTiePct) >= 0 && Number(input.nearTiePct) <= 100)}
            onChange={(e) => set({ nearTiePct: e.target.value })} />
          <span className="small muted">2 means 2%. Near-tie is never called exact.</span>
        </label>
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
          <p className="small">Filed fee: {input.filedFee} as printed × {input.roundingUnit} = <strong>{fmt(result.filed)}</strong></p>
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
            Not disclosed in the accounts you entered: {result.notDisclosed.join(", ")}. Blank is not disclosed,
            never zero, so no verdict is shown until a disclosed amount (or disclosed 0) is entered.
          </p>
        )}
        <div className="row">
          <button className="btn primary" onClick={() => void onSave(input)}>
            Save tie-out to fund file
          </button>
          <span className="small muted" role="status">
            {saved && !editedSinceSaved
              ? `Saved: tie-out v${saved.version}, ${saved.result.verdict ?? "no verdict"}, expected ${saved.result.expected ?? "not known"}, filed ${saved.result.filed ?? "not known"}. Inputs, result and workpaper are in the fund file history.`
              : editedSinceSaved
                ? "Edited since the saved tie-out — the changes are not in the fund file yet."
                : "Not saved yet — closing or reloading loses these inputs."}
          </span>
        </div>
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
          <button className="btn" onClick={() => {
            document.body.dataset.print = "workpaper";
            const clear = () => { delete document.body.dataset.print; window.removeEventListener("afterprint", clear); };
            window.addEventListener("afterprint", clear);
            window.print();
            setTimeout(clear, 1000);
          }}>Print workpaper</button>
        </div>
        {copyStatus && <div className="small muted">{copyStatus}</div>}
        <pre className="mono message print-workpaper">{workpaper}</pre>
      </div>
    </section>
  );
}
