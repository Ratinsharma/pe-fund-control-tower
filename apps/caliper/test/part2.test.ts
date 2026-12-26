import { describe, expect, test } from "bun:test";
import { reviewPeriod } from "../src/review.ts";
import { sample } from "./workspace.ts";

describe("Part 2: expected fee before the bill", () => {
  test("sample fund with no bill returns expected fee $365,479.45 for LP-02", () => {
    const ws = sample();
    ws.billVersions = [];
    ws.activeBillVersion = 0;
    const r = reviewPeriod(ws.termsVersions[0]!, null);
    expect(r.problems).toEqual([]);
    expect(r.unconfirmed).toEqual([]);
    expect(r.report).toBeNull();
    expect(r.expected).not.toBeNull();
    expect(r.expected!.totalNetFee).toBe("365479.45");
    expect(r.expected!.partners[0]!.partnerId).toBe("LP-02");
    expect(r.expected!.partners[0]!.netFee).toBe("365479.45");
  });

  test("unconfirmed terms hide expected fee", () => {
    const ws = sample();
    ws.termsVersions[0]!.sources.day_count!.confirmed = false;
    const r = reviewPeriod(ws.termsVersions[0]!, null);
    expect(r.expected).toBeNull();
    expect(r.report).toBeNull();
  });
});
