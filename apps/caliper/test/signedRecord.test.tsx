import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AuditorRecord } from "../src/AuditorRecord.tsx";
import type { FundWorkspaceFile } from "../src/ledger.ts";
import { buildNextPeriod } from "../src/nextPeriod.ts";
import { reviewPeriod, signedLines } from "../src/review.ts";
import { logged, sample } from "./workspace.ts";

function print(ws: FundWorkspaceFile): string {
  const terms = ws.termsVersions[0]!;
  const bill = ws.billVersions.find((b) => b.version === ws.activeBillVersion) ?? null;
  const { report, expected } = reviewPeriod(terms, bill);
  const isSigned = ws.signOffs.length > 0;
  const html = renderToStaticMarkup(
    <AuditorRecord {...{ ws, terms, bill, report, expected, isSigned }} chainOk fmt={(v) => `$${v}`} />,
  );
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

function sign(ws: FundWorkspaceFile): FundWorkspaceFile {
  ws.signOffs.push({ version: 1, signedBy: "Alice", signedAt: "2026-10-05T10:00:00Z", termsVersion: 1, billVersion: 1 });
  return ws;
}

/** Signed and decided before the period questions existed. */
function olderSigned(): FundWorkspaceFile {
  const ws = sign(sample());
  const item = reviewPeriod(ws.termsVersions[0]!, ws.billVersions[0]!).report!.items[0]!;
  ws.decisions[item.itemId] = {
    itemId: item.itemId,
    action: "DISPUTE",
    note: "Step-down missed",
    decidedBy: "Alice",
    decidedAt: "2026-10-05T09:00:00Z",
    termsVersion: 1,
    billVersion: 1,
    reported: item.reportedAmount,
    expected: item.expectedAmount,
    secondApprover: "Bob",
    secondApprovedAt: "2026-10-05T09:10:00Z",
  };
  Object.assign(ws.termsVersions[0]!.facts, { investedTiming: "", waiverAnswer: "", lateInvestorAnswer: "" });
  return ws;
}

describe("a period signed before the new questions", () => {
  test("prints the billed line and the decision as recorded", () => {
    const text = print(olderSigned());
    expect(text).not.toContain("no bill checked");
    for (const part of ["$504109.59", "$365479.45", "$138630.14", "Disputed", "Step-down missed", "Bob"]) {
      expect(text).toContain(part);
    }
  });

  test("shows no expected amount for a line without a recorded decision", () => {
    const ws = olderSigned();
    ws.decisions = {};
    expect(signedLines(ws, ws.billVersions[0]!)[0]).toMatchObject({ billed: "504109.59", expected: null, difference: null });
    expect(print(ws)).toContain("Not recorded");
  });

  test("ignores a decision made on another amount or version", () => {
    const ws = olderSigned();
    const [d] = Object.values(ws.decisions);
    d!.reported = "1.00";
    expect(signedLines(ws, ws.billVersions[0]!)[0]!.decision).toBeNull();
    d!.reported = "504109.59";
    d!.billVersion = 2;
    expect(signedLines(ws, ws.billVersions[0]!)[0]!.decision).toBeNull();
  });

  test("the next period says how to continue", () => {
    expect(() => buildNextPeriod(olderSigned(), "Alice")).toThrow("Reopen this period in History");
  });
});

describe("wording of the printed record", () => {
  test("uses no internal codes", async () => {
    const text = print(sign(await logged()));
    expect(text).not.toMatch(/\b[A-Z]+(_[A-Z]+)+\b/);
    expect(text).toContain("Does a purchase, sale or write-down during the period change the fee? Yes, from that day");
  });

  test("does not call the invested-capital question unanswered when it was not asked", () => {
    const ws = sample();
    Object.assign(ws.termsVersions[0]!.terms, { step_down_trigger: "NONE", step_down_date: null });
    ws.termsVersions[0]!.facts.investedTiming = "";
    expect(print(ws)).toContain("Not asked: the fee is not charged on invested capital");
    expect(print(ws)).not.toContain("Not answered");
  });

  test("does not say no bill was checked when a bill is loaded", () => {
    const ws = sample();
    ws.termsVersions[0]!.facts.waiverAnswer = "";
    expect(print(ws)).toContain("Bill loaded, not checked");
  });
});
