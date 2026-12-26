import { describe, expect, test } from "bun:test";
import { appendLogEntry, verifyChain } from "../src/ledger.ts";

describe("append-only hash-chained ledger", () => {
  test("intact chain verifies cleanly", async () => {
    let log = await appendLogEntry([], "Alice", "LOAD_TERMS", "none", "v1", "2026-10-01T10:00:00Z");
    log = await appendLogEntry(log, "Alice", "LOAD_BILL", "none", "v1", "2026-10-01T10:05:00Z");
    log = await appendLogEntry(log, "Bob", "APPROVE", "pending", "approved", "2026-10-01T10:10:00Z");

    const check = await verifyChain(log);
    expect(check.ok).toBe(true);
    expect(check.message).toContain("3 log entries");
  });

  test("altered entry is detected plainly", async () => {
    let log = await appendLogEntry([], "Alice", "LOAD_TERMS", "none", "v1", "2026-10-01T10:00:00Z");
    log = await appendLogEntry(log, "Bob", "APPROVE", "pending", "approved", "2026-10-01T10:10:00Z");

    const tampered = [...log];
    tampered[1] = { ...tampered[1]!, newValue: "accepted" };
    const check = await verifyChain(tampered);
    expect(check.ok).toBe(false);
    expect(check.brokenAtSeq).toBe(2);
    expect(check.message).toContain("altered");
  });

  test("cut or deleted middle entry is detected plainly", async () => {
    let log = await appendLogEntry([], "Alice", "STEP_1", "a", "b", "2026-10-01T10:00:00Z");
    log = await appendLogEntry(log, "Alice", "STEP_2", "b", "c", "2026-10-01T10:01:00Z");
    log = await appendLogEntry(log, "Alice", "STEP_3", "c", "d", "2026-10-01T10:02:00Z");

    const cut = [log[0]!, log[2]!];
    const check = await verifyChain(cut);
    expect(check.ok).toBe(false);
    expect(check.message).toContain("cut");
  });
});
