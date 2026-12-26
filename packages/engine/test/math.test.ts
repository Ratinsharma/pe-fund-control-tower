import { describe, expect, test } from "bun:test";
import { allocateCents } from "../src/allocate.ts";
import {
  inclusiveDays,
  isLeap,
  parseYmd,
  quarterBounds,
  thirty360InclusiveDays,
  ymdToOrd,
} from "../src/calendar.ts";
import { DAY_COUNTS, dayCount } from "../src/dayCount.ts";
import {
  addRat,
  cmpRat,
  formatCents,
  formatRat,
  parseDecimal,
  rat,
  ratToCents,
  roundRatioToInt,
  ZERO,
} from "../src/rational.ts";

describe("rational arithmetic", () => {
  test("round half away from zero matches Python ROUND_HALF_UP", () => {
    expect(roundRatioToInt(1n, 2n)).toBe(1n);
    expect(roundRatioToInt(-1n, 2n)).toBe(-1n);
    expect(roundRatioToInt(3n, 2n)).toBe(2n);
    expect(roundRatioToInt(-3n, 2n)).toBe(-2n);
    expect(roundRatioToInt(0n, 2n)).toBe(0n);
    expect(formatCents(ratToCents(rat(1n, 200n)))).toBe("0.01");
    expect(formatCents(ratToCents(rat(-1n, 200n)))).toBe("-0.01");
  });

  test("parseDecimal handles canonical forms and rejects invalid input", () => {
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal(".")).toBeNull();
    expect(parseDecimal("+")).toBeNull();
    expect(parseDecimal("-")).toBeNull();
    expect(parseDecimal("-0.0")).toEqual(ZERO);
    expect(formatRat(parseDecimal(".5")!)).toBe("0.5");
    expect(formatRat(parseDecimal("5.")!)).toBe("5");
    expect(formatRat(parseDecimal("1.5e-2")!)).toBe("0.015");
    expect(formatCents(-1n)).toBe("-0.01");
    expect(formatCents(0n)).toBe("0.00");
    expect(formatCents(5n)).toBe("0.05");
  });

  test("formatRat rejects zero/negative denominator", () => {
    expect(() => formatRat({ n: 1n, d: 0n })).toThrow();
    expect(() => formatRat({ n: 1n, d: -2n })).toThrow();
  });
});

describe("calendar", () => {
  test("rejects year 0000 and invalid dates", () => {
    expect(parseYmd("0000-01-01")).toBeNull();
    expect(parseYmd("2026-02-29")).toBeNull();
    expect(parseYmd("2024-02-29")).toEqual({ y: 2024, m: 2, d: 29 });
    expect(isLeap(2000)).toBe(true);
    expect(isLeap(2100)).toBe(false);
    expect(isLeap(2024)).toBe(true);
    expect(ymdToOrd({ y: 1970, m: 1, d: 1 })).toBe(719163n);
    expect(ymdToOrd({ y: 1, m: 1, d: 1 })).toBe(1n);
  });

  test("quarter bounds and inclusive days", () => {
    expect(quarterBounds({ y: 2026, m: 8, d: 15 })).toEqual({
      start: { y: 2026, m: 7, d: 1 },
      end: { y: 2026, m: 9, d: 30 },
    });
    expect(inclusiveDays({ y: 2026, m: 7, d: 1 }, { y: 2026, m: 9, d: 30 })).toBe(92n);
  });

  test("30/360 matches money.py quarter lengths", () => {
    expect(thirty360InclusiveDays({ y: 2026, m: 1, d: 1 }, { y: 2026, m: 3, d: 31 })).toBe(90n);
    expect(thirty360InclusiveDays({ y: 2026, m: 2, d: 1 }, { y: 2026, m: 2, d: 28 })).toBe(30n);
    expect(thirty360InclusiveDays({ y: 2024, m: 2, d: 1 }, { y: 2024, m: 2, d: 29 })).toBe(30n);
    expect(thirty360InclusiveDays({ y: 2026, m: 10, d: 1 }, { y: 2026, m: 12, d: 31 })).toBe(90n);
  });
});

describe("dayCount", () => {
  test("normalizes convention whitespace and casing", () => {
    const s = parseYmd("2026-07-01")!;
    const e = parseYmd("2026-09-30")!;
    expect(dayCount(s, e, " act/365 ").fraction).toEqual(rat(92n, 365n));
    expect(dayCount(s, e, "quarterly_1_4").fraction).toEqual(rat(1n, 4n));
  });

  test("is strictly additive across interior splits for all 5 conventions", () => {
    const windows: [string, string, string][] = [
      ["2026-07-01", "2026-08-15", "2026-09-30"],
      ["2026-07-01", "2026-07-30", "2026-09-30"],
      ["2023-12-01", "2023-12-31", "2024-02-29"],
      ["2026-07-01", "2026-09-30", "2026-12-31"],
      ["2014-09-19", "2014-09-30", "2014-12-31"],
    ];
    for (const conv of DAY_COUNTS) {
      for (const [sRaw, mRaw, eRaw] of windows) {
        const s = parseYmd(sRaw)!;
        const m = parseYmd(mRaw)!;
        const e = parseYmd(eRaw)!;
        const mNext = parseYmd(
          mRaw === "2026-08-15"
            ? "2026-08-16"
            : mRaw === "2026-07-30"
              ? "2026-07-31"
              : mRaw === "2023-12-31"
                ? "2024-01-01"
                : mRaw === "2026-09-30"
                  ? "2026-10-01"
                  : "2014-10-01",
        )!;
        const full = dayCount(s, e, conv).fraction;
        const sum = addRat(dayCount(s, m, conv).fraction, dayCount(mNext, e, conv).fraction);
        expect(cmpRat(full, sum)).toBe(0);
      }
    }
  });
});

describe("allocateCents", () => {
  test("throws on empty weights, non-positive total weight, negative weight, and duplicate ids", () => {
    expect(() => allocateCents(100n, [], "LARGEST_REMAINDER_FUND_ALLOC")).toThrow();
    expect(() =>
      allocateCents(100n, [{ id: "A", w: ZERO }], "LARGEST_REMAINDER_FUND_ALLOC"),
    ).toThrow();
    expect(() =>
      allocateCents(
        0n,
        [
          { id: "A", w: rat(2n, 1n) },
          { id: "B", w: rat(-1n, 1n) },
        ],
        "LARGEST_REMAINDER_FUND_ALLOC",
      ),
    ).toThrow();
    expect(() =>
      allocateCents(
        100n,
        [
          { id: "A", w: rat(1n, 1n) },
          { id: "A", w: rat(1n, 1n) },
        ],
        "LARGEST_REMAINDER_FUND_ALLOC",
      ),
    ).toThrow();
  });

  test("largest remainder conserves cents and tie-breaks lexicographically", () => {
    const out = allocateCents(
      100n,
      [
        { id: "LP-B", w: rat(1n, 1n) },
        { id: "LP-A", w: rat(1n, 1n) },
        { id: "LP-C", w: rat(1n, 1n) },
      ],
      "LARGEST_REMAINDER_FUND_ALLOC",
    );
    expect(out.get("LP-A")).toBe(34n);
    expect(out.get("LP-B")).toBe(33n);
    expect(out.get("LP-C")).toBe(33n);
  });

  test("largest remainder handles negative totals symmetrically", () => {
    const out = allocateCents(
      -100n,
      [
        { id: "LP-B", w: rat(1n, 1n) },
        { id: "LP-A", w: rat(1n, 1n) },
        { id: "LP-C", w: rat(1n, 1n) },
      ],
      "LARGEST_REMAINDER_FUND_ALLOC",
    );
    expect(out.get("LP-A")).toBe(-34n);
    expect(out.get("LP-B")).toBe(-33n);
    expect(out.get("LP-C")).toBe(-33n);
  });
});
