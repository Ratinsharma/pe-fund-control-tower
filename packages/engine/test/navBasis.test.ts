import { describe, expect, test } from "bun:test";
import { computeNavBasis, formatCents, parseDecimal, ratToCents, type NavBasisInput } from "../src/index.ts";

const D = (s: string) => parseDecimal(s)!;
const fmt = (r: { n: bigint; d: bigint } | null) => (r ? formatCents(ratToCents(r)) : null);
const KNOWN = {
  feeTiming: "PRE_FEE", cash: "INCLUDED", leverage: "EXCLUDED",
  undrawnCommitments: "EXCLUDED", unrealisedGains: "INCLUDED", subscriptionLineDebt: "EXCLUDED",
} as const;
const base: NavBasisInput = {
  variant: "POINT_IN_TIME", annualRate: D("0.0125"), periodFraction: D("0.25"),
  navCurrent: D("800000000"), definition: { ...KNOWN }, scope: "FUND", vintage: "AUDITED",
};
describe("NAV basis", () => {
  test("point-in-time pre-fee: 800m x 1.25%/4 = 2,500,000", () => {
    const r = computeNavBasis(base);
    expect(r.problems).toEqual([]); expect(fmt(r.fee)).toBe("2500000.00");
    expect(r.splitVerdict).toContain("Valuation not verified");
  });
  test("post-fee circularity solved: NAV 797.5m, a=0.3125%, basis=797.5m/0.996875=800m, fee 2.5m", () => {
    const r = computeNavBasis({ ...base, navCurrent: D("797500000"), definition: { ...KNOWN, feeTiming: "POST_FEE" } });
    expect(fmt(r.basis)).toBe("800000000.00"); expect(fmt(r.fee)).toBe("2500000.00");
    expect(r.assumptions.join(" ")).toContain("circularity solved");
  });
  test("average two quarter-ends Kennedy Q1 2025: avg 480,946,380 x 0.3125% = 1,502,957.44 (filed 1,504,233 near-tie)", () => {
    const r = computeNavBasis({ ...base, variant: "AVERAGE_TWO_QUARTER_ENDS", navPrior: D("447065753"), navCurrent: D("514827007") });
    expect(fmt(r.basis)).toBe("480946380.00"); expect(fmt(r.fee)).toBe("1502957.44");
  });
  test("lesser-of caps at commitments; greater-of floors at commitments", () => {
    // NAV 800m, commitments 600m, 1.25%/4: lesser fee 600m*.3125%=1,875,000
    const lesser = computeNavBasis({ ...base, variant: "LESSER_OF_NAV_COMMITMENTS", commitments: D("600000000") });
    expect(fmt(lesser.fee)).toBe("1875000.00");
    const greater = computeNavBasis({ ...base, variant: "GREATER_OF_NAV_COMMITMENTS", navCurrent: D("400000000"), commitments: D("600000000") });
    expect(fmt(greater.fee)).toBe("1875000.00");
  });
  test("unknown definition / scope / vintage = no verdict, no number", () => {
    for (const patch of [
      { definition: { ...KNOWN, cash: "UNKNOWN" as const } },
      { scope: "UNKNOWN" as const }, { vintage: "UNKNOWN" as const },
    ]) {
      const r = computeNavBasis({ ...base, ...patch });
      expect(r.fee).toBeNull(); expect(r.problems.length).toBeGreaterThan(0);
    }
  });
  test("LP scope guard: LP NAV above fund commitments blocked", () => {
    const r = computeNavBasis({ ...base, scope: "LP", fundCommitments: D("600000000"), lpCommitment: D("10000000") });
    expect(r.fee).toBeNull(); expect(r.problems.join(" ")).toContain("whole-fund NAV entered as one LP");
  });
  test("crossing warning within 2% of commitments; flow band = a x |flows|", () => {
    const r = computeNavBasis({ ...base, variant: "LESSER_OF_NAV_COMMITMENTS", navCurrent: D("605000000"), commitments: D("600000000"), netFlows: D("40000000") });
    expect(r.crossingWarning).toContain("near its crossing");
    expect(fmt(r.flowBand)).toBe("125000.00"); // 0.3125% x 40m
  });
  test("lag/true-up/restated labels; FX converts fee", () => {
    const r = computeNavBasis({ ...base, vintage: "RESTATED", valuationLagDays: 60, trueUpExpected: true, fxRate: D("0.92") });
    expect(r.labels.join(" ")).toContain("restated");
    expect(r.labels.join(" ")).toContain("True-up expected");
    expect(fmt(r.fee)).toBe("2300000.00"); // 2.5m x 0.92
  });
});
