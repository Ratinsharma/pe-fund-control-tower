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

/**
 * The autosave keeps three states apart: what is on screen (`current`), the
 * last state the history log recorded (`logged`), and the last state saved
 * to a fund file (`saved`). Keeping only `current` let a typed edit survive
 * a reload and then be silently absorbed on save, with no history entry —
 * the logged baseline is what makes the edit show up as an EDIT entry.
 */
export interface SessionAutosave<T> {
  current: T;
  logged: T;
  saved: T;
  /** True for autosaves written before the baseline was kept. Their pending
   * edits cannot be told apart from tampering, so they are checked strictly. */
  legacy: boolean;
}

function isWorkspaceShape(v: unknown): boolean {
  if (v === null || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    o.schemaVersion === 2 &&
    Array.isArray(o.termsVersions) &&
    o.termsVersions.length > 0 &&
    Array.isArray(o.billVersions) &&
    Array.isArray(o.log)
  );
}

export function saveSessionAutosave<T>(
  store: SessionStore | null,
  current: T,
  logged: T = current,
  saved: T = current,
): boolean {
  if (!store) return false;
  try {
    store.setItem(
      SESSION_AUTOSAVE_KEY,
      JSON.stringify({ autosaveVersion: 2, current, logged, saved }),
    );
    return true;
  } catch {
    return false;
  }
}

/** Returns the autosaved states only when each has the fund-file shape. */
export function loadSessionAutosave<T>(store: SessionStore | null): SessionAutosave<T> | null {
  if (!store) return null;
  try {
    const raw = store.getItem(SESSION_AUTOSAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed.autosaveVersion === 2) {
      if (
        !isWorkspaceShape(parsed.current) ||
        !isWorkspaceShape(parsed.logged) ||
        !isWorkspaceShape(parsed.saved)
      ) {
        store.removeItem(SESSION_AUTOSAVE_KEY);
        return null;
      }
      return {
        current: parsed.current as T,
        logged: parsed.logged as T,
        saved: parsed.saved as T,
        legacy: false,
      };
    }
    if (!isWorkspaceShape(parsed)) {
      store.removeItem(SESSION_AUTOSAVE_KEY);
      return null;
    }
    const ws = parsed as T;
    return { current: ws, logged: ws, saved: ws, legacy: true };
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
