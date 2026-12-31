import { useMemo, useState } from "react";
import {
  runRuleTest,
  type FeeTermSheetInput,
  type NoticeVerificationItem,
  type RuleLanding,
} from "@caliper/engine";

interface DiagnosticsPanelProps {
  terms: FeeTermSheetInput;
  item: NoticeVerificationItem;
  fmt: (raw: string | null | undefined) => string;
}

export const RULE_LANDING_LABELS: Record<RuleLanding, string> = {
  EXACT: "Exact match",
  NEAR: "Near match",
  MISS: "Does not match",
  NO_EFFECT: "No effect",
};

/**
 * Single cause finder: runRuleTest, built on the same candidate patches the
 * bill verifier names causes from, so this panel cannot disagree with the
 * verdict. Several exact fits are ambiguity — all named, none crowned.
 */
export function DiagnosticsPanel({ terms, item, fmt }: DiagnosticsPanelProps) {
  const [open, setOpen] = useState(false);

  const report = useMemo(() => {
    if (!open || item.expectedAmount === null || item.category !== "MANAGEMENT_FEE") return null;
    return runRuleTest(terms, item.partnerId, item.reportedAmount, {
      feeLineBasis: terms.fee_line_basis === "GROSS" ? "GROSS" : "NET",
    });
  }, [open, terms, item.partnerId, item.reportedAmount, item.expectedAmount, item.category]);

  if (item.expectedAmount === null || item.category !== "MANAGEMENT_FEE") return null;

  const labelForCode = (code: string) =>
    report?.tests.find((t) => t.code === code)?.label ?? code;
  const singleMatchLabels = report ? report.singleMatches.map(labelForCode) : [];

  return (
    <div className="card stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h3>Rule test</h3>
        <button className="btn" onClick={() => setOpen((v) => !v)}>
          {open ? "Hide rule test" : "Run rule test"}
        </button>
      </div>
      {open && report && (
        <div className="stack">
          <div className="step-box">
            <strong>
              {report.verdict === "SINGLE_CAUSE"
                ? `Single rule reproduces the billed figure: ${singleMatchLabels.join(", ")}`
                : report.verdict === "AMBIGUOUS_SINGLES"
                  ? `Ambiguous: ${report.singleMatches.length} single rules each reproduce the billed figure (${singleMatchLabels.join(", ")}). None is crowned.`
                  : report.verdict === "PAIR_CAUSE" && report.pairs.crowned
                    ? `Two-mistake pair reproduces the billed figure: ${report.pairs.crowned.firstLabel} + ${report.pairs.crowned.secondLabel}`
                    : report.verdict === "AMBIGUOUS_PAIRS"
                      ? `Ambiguous: ${report.pairs.matches.length} two-mistake pairs each reproduce the billed figure. None is crowned.`
                      : "No single rule or pair reproduced the billed figure. Cause not identified."}
            </strong>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Rule tested</th>
                  <th className="num">If only this rule were broken</th>
                  <th className="num">Miss vs billed</th>
                  <th>Landing</th>
                </tr>
              </thead>
              <tbody>
                {report.tests.map((t) => (
                  <tr key={t.code}>
                    <td>{t.label}</td>
                    <td className="num">{fmt(t.recalculated)}</td>
                    <td className="num">{fmt(t.missFromBilled)}</td>
                    <td>{RULE_LANDING_LABELS[t.landing]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
