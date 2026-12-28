/**
 * Step 6 demo helpers: sample verdict constants and session-only autosave.
 * Fund data is autosaved to sessionStorage only — it survives a reload in
 * the same tab and is cleared by the browser when the tab closes. It is
 * never written to localStorage (settings only live there).
 */

export const SAMPLE_VERDICT = {
  billed: "504109.59",
  correct: "365479.45",
  difference: "138630.14",
} as const;

export const SESSION_AUTOSAVE_KEY = "caliper-session-autosave-v1";

export interface SessionStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function sessionStore(): SessionStore | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveSessionAutosave(store: SessionStore | null, workspace: unknown): boolean {
  if (!store) return false;
  try {
    store.setItem(SESSION_AUTOSAVE_KEY, JSON.stringify(workspace));
    return true;
  } catch {
    return false;
  }
}

/** Returns the autosaved workspace only when it has the fund-file shape. */
export function loadSessionAutosave<T>(store: SessionStore | null): T | null {
  if (!store) return null;
  try {
    const raw = store.getItem(SESSION_AUTOSAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      parsed.schemaVersion !== 2 ||
      !Array.isArray(parsed.termsVersions) ||
      parsed.termsVersions.length === 0 ||
      !Array.isArray(parsed.billVersions) ||
      !Array.isArray(parsed.log)
    ) {
      store.removeItem(SESSION_AUTOSAVE_KEY);
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

export function clearSessionAutosave(store: SessionStore | null): void {
  try {
    store?.removeItem(SESSION_AUTOSAVE_KEY);
  } catch {
    // Nothing to clear.
  }
}

declare const __CALIPER_VERSION__: string | undefined;
declare const __CALIPER_BUILD_SHA__: string | undefined;

export const CALIPER_VERSION =
  typeof __CALIPER_VERSION__ === "string" && __CALIPER_VERSION__ ? __CALIPER_VERSION__ : "0.1.0";
export const CALIPER_BUILD_SHA =
  typeof __CALIPER_BUILD_SHA__ === "string" && __CALIPER_BUILD_SHA__ ? __CALIPER_BUILD_SHA__ : "dev";
