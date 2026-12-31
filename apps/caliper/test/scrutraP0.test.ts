import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseInvestorsCsv } from "../src/csv.ts";
import { decimalToPercent, parsePercentInput, percentToDecimal, DISCOUNT_BOUNDS, RATE_BOUNDS } from "../src/percent.ts";
import { EMPTY_TIE_OUT, tieOut, tieOutPrefill, tieOutWorkpaper } from "../src/tieOut.ts";

describe("percent inputs: 10 means 10%, never 1000%", () => {
  test("exact conversions", () => {
    expect(percentToDecimal("10")).toBe("0.1");
    expect(percentToDecimal("1.5")).toBe("0.015");
    expect(percentToDecimal("0.25")).toBe("0.0025");
    expect(percentToDecimal("100")).toBe("1");
    expect(decimalToPercent("0.1")).toBe("10");
    expect(decimalToPercent("0.015")).toBe("1.5");
    expect(decimalToPercent("10")).toBe("1000"); // legacy trap value, shown honestly
  });
  test("bounds enforced", () => {
    expect(parsePercentInput("10", DISCOUNT_BOUNDS)).toMatchObject({ ok: true, decimal: "0.1" });
    expect(parsePercentInput("10%", DISCOUNT_BOUNDS)).toMatchObject({ ok: true, decimal: "0.1" });
    expect(parsePercentInput("101", DISCOUNT_BOUNDS).ok).toBe(false);
    expect(parsePercentInput("-1", DISCOUNT_BOUNDS).ok).toBe(false);
    expect(parsePercentInput("2", RATE_BOUNDS)).toMatchObject({ ok: true, decimal: "0.02" });
    expect(parsePercentInput("20", RATE_BOUNDS).ok).toBe(false);
    expect(parsePercentInput("", RATE_BOUNDS).ok).toBe(false);
    expect(parsePercentInput("abc", RATE_BOUNDS).ok).toBe(false);
  });
  test("investor CSV: bare 10 refused, 10% accepted, 0.10 kept", () => {
    const bare = parseInvestorsCsv("partner_id,commitment_usd,fee_discount_pct\nLP-1,1000000,10");
    expect(bare.ok).toBe(false);
    if (!bare.ok) expect(bare.error.message).toContain("never read as a percent");
    const pct = parseInvestorsCsv("partner_id,commitment_usd,fee_discount_pct\nLP-1,1000000,10%");
    expect(pct.ok && pct.items[0]!.fee_discount_pct).toBe("0.1");
    const dec = parseInvestorsCsv("partner_id,commitment_usd,fee_discount_pct\nLP-1,1000000,0.10");
    expect(dec.ok && dec.items[0]!.fee_discount_pct).toBe("0.10");
    const rate = parseInvestorsCsv("partner_id,commitment_usd,fee_rate_override\nLP-1,1000000,1.5");
    expect(rate.ok).toBe(false);
    const ratePct = parseInvestorsCsv("partner_id,commitment_usd,fee_rate_override\nLP-1,1000000,1.5%");
    expect(ratePct.ok && ratePct.items[0]!.fee_rate_override).toBe("0.015");
  });
});

describe("tie-out $000 scaling + prefill", () => {
  const base = {
    ...EMPTY_TIE_OUT, fundName: "Example", periodStart: "2026-07-01", periodEnd: "2026-09-30",
    basis: "INVESTED_CAPITAL" as const, annualRate: "0.015", basisAmount: "80000000",
    basisDocument: "Accounts", basisPage: "12", feeDocument: "Accounts", feePage: "30",
    offsetDisclosed: "0", waiverDisclosed: "0", billingTiming: "IN_ARREARS" as const,
  };
  test("310 in $000 is $310,000", () => {
    const r = tieOut({ ...base, filedFee: "310", roundingUnit: "1000" });
    expect(r.problems).toEqual([]);
    expect(r.filed).toBe("310000.00");
    expect(r.expected).toBe("300000.00");
    expect(r.difference).toBe("10000.00");
    expect(r.verdict).toBe("MISMATCH");
    expect(tieOutWorkpaper({ ...base, filedFee: "310", roundingUnit: "1000" }, r)).toContain("310 x rounding unit 1000 = 310000.00");
  });
  test("bad rounding unit: no verdict", () => {
    const r = tieOut({ ...base, filedFee: "310", roundingUnit: "100" });
    expect(r.verdict).toBeNull();
    expect(r.problems.some((p) => p.id === "rounding_unit")).toBe(true);
  });
  test("prefill from fund, filed fee never invented", () => {
    const pre = tieOutPrefill({
      fundName: "Northstar Buyout IV", currency: "USD", periodStart: "2026-07-01", periodEnd: "2026-09-30",
      basis: "COMMITTED_CAPITAL", annualRate: "0.02", stepDownDate: "2026-08-15", rateAfter: "0.015",
      totalCommitments: "100000000.00",
    });
    expect(pre.fundName).toBe("Northstar Buyout IV");
    expect(pre.basisAmount).toBe("100000000.00");
    expect(pre.stepDownDate).toBe("2026-08-15");
    expect(pre.filedFee).toBe("");
  });
});

// --- Contrast: every theme's text tokens must clear WCAG AA 4.5:1 ---
function vars(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start < 0) return {};
  const block = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})/g)) out[m[1]!] = m[2]!;
  return out;
}
function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe("theme contrast + layout/print guards", () => {
  const styles = readFileSync(join(import.meta.dir, "../src/styles.css"), "utf8");
  const themes = readFileSync(join(import.meta.dir, "../src/themes.css"), "utf8");
  const root = vars(styles, ":root");
  const themeNames = ["ledger", "high-contrast"];
  for (const name of themeNames) {
    test(`${name}: AA text contrast`, () => {
      const t = { ...root, ...vars(themes, `:root[data-theme="${name}"]`) };
      const pairs: [string, string][] = [
        ["--ink", "--bg"], ["--ink", "--sf"], ["--ink", "--sb"],
        ["--mut", "--bg"], ["--mut", "--sf"], ["--mut", "--sb"],
        ["--on", "--btn"], ["--over", "--overbg"], ["--und", "--undbg"],
        ["--jud", "--judbg"], ["--ok", "--okbg"], ["--dist", "--dis"],
      ];
      for (const [fg, bg] of pairs) {
        expect(t[fg], `${name} ${fg}`).toBeDefined();
        expect(t[bg], `${name} ${bg}`).toBeDefined();
        expect(ratio(t[fg]!, t[bg]!), `${name} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
  test("no cream-on-cream: unconfirmed card uses theme tokens", () => {
    expect(styles).not.toContain("#fffdf5");
    expect(styles).toContain(".term-card.unconfirmed");
  });
  test("one layout only (side), print cannot wedge nav", () => {
    expect(themes).not.toContain(".layout-");
    expect(themes).not.toContain(".focus-exit");
    expect(styles).toContain('@media print');
    expect(styles).toContain('body[data-print="workpaper"]');
  });
});
