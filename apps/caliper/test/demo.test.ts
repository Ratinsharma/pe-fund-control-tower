import { describe, expect, test } from "bun:test";
import {
  SAMPLE_VERDICT,
  clearSessionAutosave,
  loadSessionAutosave,
  saveSessionAutosave,
  type SessionStore,
} from "../src/demo.ts";

function fakeStore(): SessionStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("step 6 demo", () => {
  test("sample verdict numbers are consistent to the cent", () => {
    // 504109.59 - 365479.45 = 138630.14, worked by hand.
    const cents = (s: string) => BigInt(s.replace(".", ""));
    expect(cents(SAMPLE_VERDICT.billed) - cents(SAMPLE_VERDICT.correct)).toBe(
      cents(SAMPLE_VERDICT.difference),
    );
    expect(SAMPLE_VERDICT.difference).toBe("138630.14");
  });

  test("session autosave round-trips and clears", () => {
    const store = fakeStore();
    const ws = { schemaVersion: 2, termsVersions: [{}], billVersions: [], log: [] };
    expect(saveSessionAutosave(store, ws)).toBe(true);
    expect(loadSessionAutosave(store)).toEqual({
      current: ws,
      logged: ws,
      saved: ws,
      legacy: false,
    });
    clearSessionAutosave(store);
    expect(loadSessionAutosave(store)).toBeNull();
  });

  test("corrupt or wrong-shape autosave is discarded, never restored", () => {
    const store = fakeStore();
    store.setItem("caliper-session-autosave-v1", "{not json");
    expect(loadSessionAutosave(store)).toBeNull();
    store.setItem("caliper-session-autosave-v1", JSON.stringify({ schemaVersion: 1 }));
    expect(loadSessionAutosave(store)).toBeNull();
    expect(store.map.size).toBe(0);
  });
});
