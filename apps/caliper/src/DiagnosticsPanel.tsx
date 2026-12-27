import { useMemo, useState } from "react";
import {
  backsolveRoundDiscount,
  computeDailyFeeSeries,
  computeQuarterBridge,
  findCausePair,
  formatCents,
  parseDecimal,
  ratToCents,
  testRuleHypotheses,
  type FeeTermSheetInput,
  type NoticeVerificationItem,
} from "@caliper/engine";

interface DiagnosticsPanelProps {
  terms: FeeTermSheetInput;
  priorTerms: FeeTermSheetInput | null;
  item: NoticeVerificationItem;
  fmt: (raw: string | null | undefined) => string;
}

export function DiagnosticsPanel({ terms, priorTerms, item, fmt }: DiagnosticsPanelProps) {
  const [open, setOpen] = useState(false);

  const data = useMemo(() => {
    if (!open || item.expectedAmount === null) return null;
    const hypotheses = testRuleHypotheses(terms, item.partnerId, item.reportedAmount);
    const pair = findCausePair(terms, item.partnerId, item.reportedAmount);
    const discount = backsolveRoundDiscount(terms, item.partnerId, item.reportedAmount);
    const daily = computeDailyFeeSeries(terms, item.partnerId);
    const bridge = priorTerms ? computeQuarterBridge(priorTerms, terms, item.partnerId) : null;
    return { hypotheses, pair, discount, daily, bridge };
  }, [open, terms, priorTerms, item.partnerId, item.reportedAmount, item.expectedAmount]);

  if (item.expectedAmount === null) return null;

  return (
    <div className="card stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h3>Rule diagnostics</h3>
        <button className="btn" onClick={() => setOpen((v) => !v)}>
          {open ? "Hide diagnostics" : "Run diagnostics"}
        </button>
      </div>
      {open && data && (
        <div className="stack">
          <div className="step-box">
            <strong>Cause pair solver:</strong>{" "}
            {data.pair.status === "SINGLE_MATCH"
              ? `Single rule fits: ${data.pair.singleMatches.join(", ")}`
              : data.pair.status === "MATCHED_PAIR" && data.pair.pair
                ? `Two-mistake pair fits: ${data.pair.pair.first} + ${data.pair.pair.second} (combined ${fmt(data.pair.pair.combinedNetFee)})`
                : data.pair.status === "AMBIGUOUS"
                  ? `Ambiguous (${data.pair.singleMatches.length || data.pair.matchingPairCount} combinations fit).`
                  : "No single rule or pair reproduced the billed figure."}
          </div>

          <div className="step-box">
            <strong>Round discount check:</strong>{" "}
            {data.discount.matched && data.discount.discountPct
              ? `A ${(Number(data.discount.discountPct) * 100).toFixed(1)}% side-letter discount reproduces ${fmt(data.discount.predictedNetFee)}.`
              : "No 0.5% step discount (0.5%–50%) reproduced the billed figure."}
          </div>

          {data.hypotheses.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Rule tested</th>
                    <th className="num">Predicted</th>
                    <th className="num">Miss</th>
                    <th>Fits bill</th>
                  </tr>
                </thead>
                <tbody>
                  {data.hypotheses.map((h) => (
                    <tr key={h.code}>
                      <td className="mono small">{h.code}</td>
                      <td className="num">{fmt(h.predictedNetFee)}</td>
                      <td className="num">{fmt(h.missFromBilled)}</td>
                      <td>{h.matchesBilled ? "Yes" : "No"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data.daily.length > 0 && (() => {
            const cumStr = data.daily[data.daily.length - 1]!.cumulativeFee;
            const cumRat = parseDecimal(cumStr);
            const expRat = item.expectedAmount !== null ? parseDecimal(item.expectedAmount) : null;
            const driftCents = cumRat && expRat ? ratToCents(expRat) - ratToCents(cumRat) : null;
            return (
              <div className="step-box small">
                <strong>Daily series:</strong> {data.daily.length} day(s) — first day {fmt(data.daily[0]!.dailyFee)}, last day cumulative{" "}
                {fmt(cumStr)}
                {driftCents !== null && driftCents !== 0n && (
                  <span>
                    {" "}
                    (daily rounding diff vs. period fee {fmt(item.expectedAmount)}: {fmt(formatCents(driftCents))})
                  </span>
                )}
                {data.daily.some((d) => d.events.length > 0) && (
                  <span>
                    {" "}
                    · events:{" "}
                    {data.daily
                      .filter((d) => d.events.length > 0)
                      .map((d) => `${d.date} (${d.events.join(", ")})`)
                      .join("; ")}
                  </span>
                )}
              </div>
            );
          })()}

          {data.bridge && (
            <div className="step-box">
              <strong>
                Quarter bridge ({fmt(data.bridge.priorNetFee)} → {fmt(data.bridge.currentNetFee)},{" "}
                {data.bridge.reconciled ? "reconciled" : "unreconciled"})
              </strong>
              <ul className="problem-list small">
                {data.bridge.steps.map((s) => (
                  <li key={s.label}>
                    {s.label}: {fmt(s.delta)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
