import { describe, expect, test } from "bun:test";
import { currentDecision, decisionKey, type FundWorkspaceFile } from "../src/ledger.ts";
import { reviewPeriod } from "../src/review.ts";
import { sample } from "./workspace.ts";

describe("decision storage keying by (termsVersion, billVersion, itemId)", () => {
  test("a decision on a later quarter's L-1 never overwrites the signed quarter's L-1", () => {
    const ws: FundWorkspaceFile = sample();
    // Q3 decision on BILL-LP02 (terms v1, bill v1)
    const k1 = decisionKey(1, 1, "BILL-LP02");
    ws.decisions[k1] = {
      itemId: "BILL-LP02",
      action: "DISPUTE",
      note: "Q3 step-down missed",
      decidedBy: "Alice",
      decidedAt: "2026-10-01T10:00:00Z",
      termsVersion: 1,
      billVersion: 1,
      reported: "504109.59",
      expected: "365479.45",
      secondApprover: "Bob",
      secondApprovedAt: "2026-10-01T11:00:00Z",
    };

    // Q4 decision on the SAME itemId "BILL-LP02" (terms v2, bill v2)
    const k2 = decisionKey(2, 2, "BILL-LP02");
    ws.decisions[k2] = {
      itemId: "BILL-LP02",
      action: "ACCEPT",
      note: "Q4 accepted",
      decidedBy: "Alice",
      decidedAt: "2027-01-05T10:00:00Z",
      termsVersion: 2,
      billVersion: 2,
      reported: "226849.32",
      expected: "226849.32",
    };

    expect(k1).not.toBe(k2);
    expect(ws.decisions[k1]!.action).toBe("DISPUTE");
    expect(ws.decisions[k1]!.secondApprover).toBe("Bob");
    expect(ws.decisions[k2]!.action).toBe("ACCEPT");

    // currentDecision resolves Q3 cleanly when Q3 is active
    const item = reviewPeriod(ws.termsVersions[0]!, ws.billVersions[0]!).report!.items[0]!;
    const found = currentDecision(ws, item);
    expect(found).not.toBeNull();
    expect(found!.action).toBe("DISPUTE");
    expect(found!.note).toBe("Q3 step-down missed");
  });

  test("still reads legacy decisions stored under bare itemId when versions match", () => {
    const ws: FundWorkspaceFile = sample();
    ws.decisions["BILL-LP02"] = {
      itemId: "BILL-LP02",
      action: "ASK_ADMIN",
      note: "Legacy decision",
      decidedBy: "Alice",
      decidedAt: "2026-10-01T10:00:00Z",
      termsVersion: 1,
      billVersion: 1,
      reported: "504109.59",
      expected: "365479.45",
    };
    const item = reviewPeriod(ws.termsVersions[0]!, ws.billVersions[0]!).report!.items[0]!;
    expect(currentDecision(ws, item)?.action).toBe("ASK_ADMIN");

    // Does NOT leak into another billVersion
    ws.activeBillVersion = 2;
    expect(currentDecision(ws, item)).toBeNull();
  });
});
