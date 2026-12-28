import { describe, expect, test } from "bun:test";
import { EMPTY_TIE_OUT, tieOut, tieOutWorkpaper, type TieOutInput } from "../src/tieOut.ts";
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
  test("NAV basis is not modelled, no number", () => {
    const r = tieOut({ ...TCW, basis: "NAV" });
    expect(r.verdict).toBeNull();
    expect(r.expected).toBeNull();
    expect(r.problems.some((p) => p.message.includes("Not modelled"))).toBe(true);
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
