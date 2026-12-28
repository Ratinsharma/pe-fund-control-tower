import { describe, expect, test } from "bun:test";
import { EMPTY_TIE_OUT, detectResidualPattern, tieOut, tieOutWorkpaper, type TieOutInput } from "../src/tieOut.ts";
import { gpFactsQuestion } from "../src/review.ts";

// TCW Q1 2020 hand-worked: cost basis 1,073,039,675 x 0.75%/yr / 4 = 2,011,949.39
// Filed 2,012 ($000) = 2,012,000. Difference +50.61, tolerance half $000 = 500.
const TCW: TieOutInput = {
  ...EMPTY_TIE_OUT, fundName: "TCW Direct Lending", periodStart: "2020-01-01", periodEnd: "2020-03-31",
  basis: "INVESTED_CAPITAL", annualRate: "0.0075", basisAmount: "1073039675",
  basisDocument: "10-K schedule of investments", basisPage: "1", totalCommitments: "2013469800",
  filedFee: "2012000", feeDocument: "10-Q Q1 2020", feePage: "1", roundingUnit: "1000",
};
describe("tie out fund total", () => {
  test("TCW Q1 2020 matches within filing rounding", () => {
    const r = tieOut(TCW);
    expect(r.problems).toEqual([]);
    expect(r.expected).toBe("2011949.39");
    expect(r.difference).toBe("50.61");
    expect(r.tolerance).toBe("500.00");
    expect(r.verdict).toBe("MATCH");
    expect(r.wording).toContain("Arithmetic matches within filing rounding");
  });
  test("blank filed fee is Not known, no verdict", () => {
    const r = tieOut({ ...TCW, filedFee: "" });
    expect(r.verdict).toBeNull();
    expect(r.problems.some((p) => p.message.includes("Not known"))).toBe(true);
  });
  test("basis above commitments blocks with fund-vs-share message", () => {
    const r = tieOut({ ...TCW, totalCommitments: "100000000" });
    expect(r.verdict).toBeNull();
    expect(r.problems.some((p) => p.message.includes("fund-vs-share"))).toBe(true);
  });
  test("NAV unknown definition/scope/vintage: no verdict, no number", () => {
    const r = tieOut({ ...TCW, basis: "NAV" });
    expect(r.verdict).toBeNull();
    expect(r.expected).toBeNull();
    expect(r.problems.some((p) => p.message.includes("NAV definition unknown"))).toBe(true);
  });
  test("NAV average two quarter-ends Kennedy Q1 2025 near-tie, split verdict", () => {
    // Hand: avg(447,065,753, 514,827,007)=480,946,380 x 0.3125% = 1,502,957.44
    // Filed 1,504,233 (+0.085%): near-tie within 0.2%, never exact.
    const r = tieOut({ ...TCW, basis: "NAV", navVariant: "AVERAGE_TWO_QUARTER_ENDS",
      basisAmount: "514827007", navPriorAmount: "447065753", annualRate: "0.0125",
      filedFee: "1504233", roundingUnit: "1", nearTiePct: "0.2", totalCommitments: "",
      navFeeTiming: "PRE_FEE", navCash: "INCLUDED", navLeverage: "EXCLUDED",
      navUndrawn: "EXCLUDED", navUnrealisedGains: "INCLUDED", navSubLine: "EXCLUDED",
      navScope: "FUND", navVintage: "AUDITED", valuationLagDays: "45", trueUpExpected: "YES" });
    expect(r.problems).toEqual([]);
    expect(r.expected).toBe("1502957.44");
    expect(r.verdict).toBe("NEAR_TIE");
    expect(r.wording).toContain("Near-tie — not exact");
    expect(r.navSplitVerdict).toContain("Valuation not verified");
    expect(r.navLabels.join(" ")).toContain("True-up expected");
    expect(tieOutWorkpaper({ ...TCW, basis: "NAV" }, r)).toContain("Valuation not verified");
  });
  test("average-basis near-tie never says matches", () => {
    // Expected 1,000,000 x 1%/4 = 2,500; filed 2,540 = +1.6%, within 2% near-tie, beyond $500? use $ rounding
    const r = tieOut({ ...TCW, basisAmount: "1000000", annualRate: "0.01", filedFee: "2540", roundingUnit: "1", nearTiePct: "2", totalCommitments: "" });
    expect(r.verdict).toBe("NEAR_TIE");
    expect(r.wording).toContain("Near-tie within 2% — not exact");
    expect(r.wording).not.toContain("matches");
  });
  test("mismatch beyond rounding and near-tie", () => {
    const r = tieOut({ ...TCW, filedFee: "2200000" });
    expect(r.verdict).toBe("MISMATCH");
    expect(r.wording).toContain("Arithmetic does not match");
  });
  test("blank offset/waiver listed not disclosed, draft question verbatim", () => {
    const r = tieOut(TCW);
    expect(r.notDisclosed).toEqual(["offset", "waiver"]);
    expect(r.draftQuestion).toBe(gpFactsQuestion("TCW Direct Lending", "Q1 2020"));
    const wp = tieOutWorkpaper(TCW, r);
    expect(wp).toContain("Blank was treated as not disclosed, never as zero");
    expect(wp).toContain("Recorded approval, identity not verified");
  });
});

describe("residual rigor: implied basis + pattern", () => {
  test("TCW back-solve: 2,012,000 / 0.1875% = 1,073,066,666.67", () => {
    // Hand: entered 1,073,039,675; diff +26,991.67 = +0.0025% of entered.
    const r = tieOut(TCW);
    expect(r.impliedBasis).toBe("1073066666.67");
    expect(r.enteredBasis).toBe("1073039675.00");
    expect(r.basisDifference).toBe("26991.67");
    expect(r.basisDifferencePct).toBe("0.0025");
    expect(r.quantifiedQuestion).toContain("implies a fee basis of 1073066666.67");
    expect(r.quantifiedQuestion).toContain("difference of 26991.67 (0.0025%)");
    expect(tieOutWorkpaper(TCW, r)).toContain("Implied basis (back-solved");
  });
  test("near-tie back-solve: 2,540 / 0.25% = 1,016,000 vs entered 1,000,000", () => {
    const r = tieOut({ ...TCW, basisAmount: "1000000", annualRate: "0.01", filedFee: "2540", roundingUnit: "1", nearTiePct: "2", totalCommitments: "" });
    expect(r.impliedBasis).toBe("1016000.00");
    expect(r.basisDifference).toBe("16000.00");
    expect(r.basisDifferencePct).toBe("1.6000");
  });
  test("no verdict, no implied basis", () => {
    const r = tieOut({ ...TCW, filedFee: "" });
    expect(r.impliedBasis).toBeNull();
    expect(r.quantifiedQuestion).toBeNull();
  });
  test("Kennedy Lewis 8Q systematic positive (fund3.md diff %)", () => {
    // Filed-expected %: 7 of 8 positive, mean 0.452/8 = +0.0565%.
    const pcts = ["0.073", "0.085", "0.099", "0.135", "0.092", "0.021", "0.006", "-0.059"];
    const r = detectResidualPattern(pcts.map((diffPct, i) => ({ label: `Q${i}`, diffPct })));
    expect(r.pattern).toBe("SYSTEMATIC_POSITIVE");
    expect(r.positive).toBe(7);
    expect(r.meanDiffPct).toBe("0.0565");
    expect(r.maxAbsDiffPct).toBe("0.1350");
  });
  test("GBDC 9Q mixed, signs alternate (fund2.md, filed-expected)", () => {
    // fund2 Diff is expected-filed; negated here. 5 pos / 4 neg, mean -0.1089%.
    const pcts = ["0.43", "0.77", "-0.69", "-0.54", "0.49", "0.52", "-1.78", "-0.55", "0.37"];
    const r = detectResidualPattern(pcts.map((diffPct, i) => ({ label: `Q${i}`, diffPct })));
    expect(r.pattern).toBe("MIXED");
    expect(r.positive).toBe(5);
    expect(r.negative).toBe(4);
    expect(r.meanDiffPct).toBe("-0.1089");
  });
  test("rounding-only and systematic-negative", () => {
    const round = detectResidualPattern(["0.004", "-0.007", "0.002", "-0.001"].map((diffPct) => ({ label: "", diffPct })));
    expect(round.pattern).toBe("RANDOM_ROUNDING");
    const neg = detectResidualPattern(["-0.20", "-0.15", "-0.30", "0.01"].map((diffPct) => ({ label: "", diffPct })));
    expect(neg.pattern).toBe("SYSTEMATIC_NEGATIVE");
    const few = detectResidualPattern([{ label: "Q1", diffPct: "5" }]);
    expect(few.pattern).toBe("MIXED");
    expect(few.explanation).toContain("too few");
  });
});
