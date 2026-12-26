import { describe, expect, test } from "bun:test";
import {
  describeChanges,
  parseWorkspaceFile,
  record,
  recordEdits,
  verifyChain,
  verifyWorkspace,
  type FundWorkspaceFile,
} from "../src/ledger.ts";
import { logged, sample } from "./workspace.ts";

async function threeEntries(): Promise<FundWorkspaceFile> {
  let ws = await logged();
  ws = await record({ ...ws, approvalLimitUsd: "60000.00" }, "Alice", "STEP_2", "a", "b");
  return record(ws, "Bob", "STEP_3", "b", "c");
}

describe("log chain", () => {
  test("intact chain verifies cleanly", async () => {
    const check = await verifyChain((await threeEntries()).log);
    expect(check.ok).toBe(true);
    expect(check.message).toContain("3 log entries");
  });

  test("altered entry is detected plainly", async () => {
    const { log } = await threeEntries();
    log[1] = { ...log[1]!, newValue: "accepted" };
    const check = await verifyChain(log);
    expect(check.ok).toBe(false);
    expect(check.brokenAtSeq).toBe(2);
    expect(check.message).toContain("altered");
  });

  test("cut entry is detected plainly", async () => {
    const { log } = await threeEntries();
    const check = await verifyChain([log[0]!, log[2]!]);
    expect(check.ok).toBe(false);
    expect(check.message).toContain("cut");
  });
});

describe("the whole file is checked, not only the log", () => {
  const roundTrip = (ws: FundWorkspaceFile) => parseWorkspaceFile(JSON.stringify(ws));

  test("an untouched saved file passes", async () => {
    expect((await verifyWorkspace(roundTrip(await threeEntries()))).ok).toBe(true);
  });

  const edits: Record<string, (ws: FundWorkspaceFile) => void> = {
    "a term": (ws) => (ws.termsVersions[0]!.terms.annual_fee_rate_pre = "0.03"),
    "a source page": (ws) => (ws.termsVersions[0]!.sources.day_count!.page = "99"),
    "an investment": (ws) => (ws.termsVersions[0]!.facts.investments[0]!.cost = "1.00"),
    "a bill amount": (ws) => (ws.billVersions[0]!.items[0]!.reported_amount = "1.00"),
    "a decision": (ws) => (ws.decisions["L-1"]!.action = "ACCEPT"),
    "a sign-off": (ws) => (ws.signOffs[0]!.signedBy = "Mallory"),
    "the approval limit": (ws) => (ws.approvalLimitUsd = "999999999.00"),
  };
  for (const [what, change] of Object.entries(edits)) {
    test(`an edit to ${what} is detected`, async () => {
      const start = sample();
      start.decisions["L-1"] = {
        itemId: "L-1",
        action: "DISPUTE",
        note: "",
        decidedBy: "Alice",
        decidedAt: "2026-10-01T10:00:00Z",
        termsVersion: 1,
        billVersion: 1,
        reported: "504109.59",
        expected: "365479.45",
      };
      start.signOffs.push({ version: 1, signedBy: "Alice", signedAt: "2026-10-01T10:00:00Z", termsVersion: 1, billVersion: 1 });
      const file = roundTrip(await logged(start));
      expect((await verifyWorkspace(file)).ok).toBe(true);
      change(file);
      expect((await verifyWorkspace(file)).ok).toBe(false);
    });
  }

  test("a file with its history removed fails", async () => {
    expect((await verifyWorkspace({ ...(await logged()), log: [] })).ok).toBe(false);
  });

  test("typed edits get their own entry with old and new values", async () => {
    const before = await logged();
    const after = structuredClone(before);
    after.termsVersions[0]!.terms.fund_name = "Renamed";
    const next = await recordEdits(before, after, "Bob");
    expect(next.log).toHaveLength(2);
    expect(next.log[1]).toMatchObject({ who: "Bob", action: "EDIT" });
    expect(next.log[1]!.newValue).toContain('fund_name = "Renamed"');
    expect((await verifyWorkspace(next)).ok).toBe(true);
    expect(describeChanges(next, next)).toBeNull();
    expect(await recordEdits(next, next, "Bob")).toBe(next);
  });

  test("refuses old, damaged and unrelated files in plain words", async () => {
    expect(() => parseWorkspaceFile('{"schemaVersion":1}')).toThrow("earlier test version");
    expect(() => parseWorkspaceFile("not json")).toThrow("not a Caliper fund file");
    expect(() => parseWorkspaceFile('{"schemaVersion":2}')).toThrow("damaged");
    const ws = await logged();
    expect(() => parseWorkspaceFile(JSON.stringify({ ...ws, activeTermsVersion: 7 }))).toThrow("damaged");
  });
});
