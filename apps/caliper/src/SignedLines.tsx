import type { SignedLine } from "./review.ts";

/** What was signed, as stored in the file. Nothing here is calculated again. */
export function SignedLines(props: {
  lines: SignedLine[];
  fmt: (raw: string | null | undefined) => string;
  categoryLabel: (category: string) => string;
  decisionLabel: (action: string) => string;
}) {
  const { lines, fmt, categoryLabel, decisionLabel } = props;
  const amount = (raw: string | null) => (raw === null ? "Not recorded" : fmt(raw));
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Investor</th>
            <th>Line</th>
            <th className="num">Billed</th>
            <th className="num">Expected when decided</th>
            <th className="num">Difference</th>
            <th>Decision</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td>{l.partnerId}</td>
              <td>{categoryLabel(l.category)}</td>
              <td className="num">{fmt(l.billed)}</td>
              <td className="num">{amount(l.expected)}</td>
              <td className="num">{amount(l.difference)}</td>
              <td>
                {l.decision
                  ? `${decisionLabel(l.decision.action)} by ${l.decision.decidedBy} at ${l.decision.decidedAt.slice(0, 19)}${
                      l.decision.note ? `, "${l.decision.note}"` : ""
                    }${
                      l.decision.secondApprover
                        ? `. Second approval: ${l.decision.secondApprover} at ${l.decision.secondApprovedAt?.slice(0, 19) ?? ""}`
                        : ""
                    }`
                  : "None recorded"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
