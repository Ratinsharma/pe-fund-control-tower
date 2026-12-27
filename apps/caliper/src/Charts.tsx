/**
 * Pure-SVG accessible charts with "Show as table" toggle and click-to-filter.
 * Zero charting library. Ordinary JS numbers are used ONLY for bar widths.
 */

import { useState } from "react";
import { parseDecimal, ratToCents, type NoticeVerificationItem } from "@caliper/engine";

interface DifferenceBarsProps {
  items: readonly NoticeVerificationItem[];
  fmt: (raw: string | null | undefined) => string;
  onSelectPartner: (partnerId: string) => void;
}

function centsOf(raw: string | null | undefined): bigint {
  if (!raw) return 0n;
  const r = parseDecimal(raw);
  return r ? ratToCents(r) : 0n;
}

export function DifferenceBarsChart({ items, fmt, onSelectPartner }: DifferenceBarsProps) {
  const [asTable, setAsTable] = useState(false);
  const rows = items.filter((i) => i.variance !== null && centsOf(i.variance) !== 0n);
  if (rows.length === 0) return null;

  let maxAbs = 1n;
  for (const r of rows) {
    const c = centsOf(r.variance);
    const a = c < 0n ? -c : c;
    if (a > maxAbs) maxAbs = a;
  }

  return (
    <section className="card stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Differences by investor</h2>
        <button className="btn" onClick={() => setAsTable((v) => !v)}>
          {asTable ? "Show as chart" : "Show as table"}
        </button>
      </div>
      {asTable ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Investor</th>
                <th className="num">Difference</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.itemId}>
                  <td>{r.partnerId}</td>
                  <td className="num">{fmt(r.variance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart-bars" role="img" aria-label="Differences by investor bar chart">
          {rows.map((r) => {
            const v = centsOf(r.variance);
            const abs = v < 0n ? -v : v;
            const pct = Math.max(2, Number((abs * 100n) / maxAbs));
            const over = v > 0n;
            return (
              <button
                key={r.itemId}
                className="chart-bar-row"
                style={{ border: 0, background: "transparent", cursor: "pointer", textAlign: "left", padding: "2px 0", color: "inherit" }}
                onClick={() => onSelectPartner(r.partnerId)}
              >
                <span className="mono">{r.partnerId}</span>
                <span style={{ background: "var(--tint)", borderRadius: 4, height: 18, overflow: "hidden", display: "block" }}>
                  <span
                    style={{
                      display: "block",
                      height: "100%",
                      width: `${pct}%`,
                      background: over ? "var(--over)" : "var(--und)",
                    }}
                  />
                </span>
                <span className="num mono">{fmt(r.variance)}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
