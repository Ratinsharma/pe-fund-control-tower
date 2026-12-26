import { describe, expect, test } from "bun:test";
import { currentDecision, type FundWorkspaceFile, type LineDecision } from "../src/ledger.ts";
import { reviewPeriod, signOffBlocker } from "../src/review.ts";
import { sample } from "./workspace.ts";

const review = (ws: FundWorkspaceFile) => reviewPeriod(ws.termsVersions[0]!, ws.billVersions[0] ?? null);

function decide(ws: FundWorkspaceFile, patch: Partial<LineDecision> = {}): FundWorkspaceFile {
  const item = review(ws).report!.items[0]!;
  ws.decisions[item.itemId] = {
    itemId: item.itemId,
    action: "DISPUTE",
    note: "",
    decidedBy: "Alice",
    decidedAt: "2026-10-01T10:00:00Z",
    termsVersion: 1,
    billVersion: 1,
    reported: item.reportedAmount,
    expected: item.expectedAmount,
    ...patch,
  };
  return ws;
}

describe("when a result may be shown", () => {
  test("the sample gives the known answer", () => {
    const { report, problems, unconfirmed } = review(sample());
    expect(problems).toEqual([]);
    expect(unconfirmed).toEqual([]);
    const item = report!.items.find((i) => i.partnerId === "LP-02")!;
    expect(item.expectedAmount).toBe("365479.45");
    expect(item.variance).toBe("138630.14");
    expect(report!.status).toBe("DISAGREEMENTS_FOUND");
  });

  test("an unconfirmed term or missing investments give no report", () => {
    const a = sample();
    a.termsVersions[0]!.sources.day_count!.confirmed = false;
    expect(review(a)).toMatchObject({ report: null, unconfirmed: ["day_count"] });
    const b = sample();
    b.termsVersions[0]!.facts.investments = [];
    expect(review(b).report).toBeNull();
    expect(review(b).problems.map((p) => p.id)).toEqual(["invested_capital"]);
  });

  test("an unsupported basis gives a reason, not a figure", () => {
    const ws = sample();
    ws.termsVersions[0]!.terms.fee_basis_post_step_down = "NAV";
    const r = review(ws);
    expect(r.report).toBeNull();
    expect(r.problems.length).toBeGreaterThan(0);
  });
});

describe("sign-off", () => {
  const blocker = (ws: FundWorkspaceFile, chainOk = true) => signOffBlocker(ws, review(ws).report, chainOk);

  test("needs a decision, and a second person above the limit", () => {
    const ws = sample();
    expect(blocker(ws)).toContain("1 line(s)");
    expect(blocker(decide(ws))).toContain("1 line(s)");
    expect(blocker(decide(ws, { secondApprover: "Bob" }))).toBeNull();
  });

  test("below the limit one person is enough, and an unreadable limit needs two", () => {
    expect(blocker(decide({ ...sample(), approvalLimitUsd: "200000" }))).toBeNull();
    expect(blocker(decide({ ...sample(), approvalLimitUsd: "lots" }))).not.toBeNull();
  });

  test("the limit has no default: sign-off waits until someone sets it", () => {
    expect(blocker(decide({ ...sample(), approvalLimitUsd: "" }, { secondApprover: "Bob" }))).toContain("second person");
    expect(blocker(decide({ ...sample(), approvalLimitUsd: "0" }))).toContain("1 line(s)");
  });

  test("a decision does not survive a new bill, new terms or a changed amount", () => {
    for (const stale of [{ billVersion: 2 }, { termsVersion: 2 }, { reported: "1.00" }, { expected: "1.00" }]) {
      const ws = decide(sample(), { secondApprover: "Bob", ...stale });
      expect(currentDecision(ws, review(ws).report!.items[0]!)).toBeNull();
      expect(blocker(ws)).not.toBeNull();
    }
  });

  test("a line with no check needs a decision too", () => {
    const ws = sample();
    ws.billVersions[0]!.items.push({
      item_id: "X",
      partner_id: "LP-99",
      category: "MANAGEMENT_FEE",
      reported_amount: "10.00",
    });
    decide(ws, { secondApprover: "Bob" });
    expect(blocker(ws)).not.toBeNull();
  });

  test("is blocked for a file that failed its check", () => {
    const ws = decide(sample(), { secondApprover: "Bob" });
    expect(blocker(ws, false)).toContain("history check");
    expect(blocker({ ...ws, integrityFailure: "edited" })).toContain("history check");
  });
});
