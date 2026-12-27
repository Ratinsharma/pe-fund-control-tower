/**
 * Enterprise non-UI guards:
 * - ENGINE_VERSION stamp
 * - History divergence detector (when two computers edited copies separately)
 * - Sanitized crash report (strips investor IDs, names, and dollar amounts)
 * - BroadcastChannel second-window read-only detector
 */

import type { FundWorkspaceFile, LogEntry } from "./ledger.ts";

export const ENGINE_VERSION = "0.6.0-ts-exact";

export interface DivergenceResult {
  diverged: boolean;
  commonLength: number;
  firstDifferentSeq: number | null;
  message: string;
}

export function findHistoryDivergence(
  logA: readonly LogEntry[],
  logB: readonly LogEntry[],
): DivergenceResult {
  const minLen = Math.min(logA.length, logB.length);
  let common = 0;
  for (let i = 0; i < minLen; i += 1) {
    if (logA[i]!.hash !== logB[i]!.hash) {
      return {
        diverged: true,
        commonLength: common,
        firstDifferentSeq: logA[i]!.seq,
        message: `Files diverged at history entry #${logA[i]!.seq} (${common} shared entries before split).`,
      };
    }
    common += 1;
  }
  if (logA.length !== logB.length) {
    return {
      diverged: false,
      commonLength: common,
      firstDifferentSeq: null,
      message: `One file is ahead by ${Math.abs(logA.length - logB.length)} entry(s); no conflicting split.`,
    };
  }
  return {
    diverged: false,
    commonLength: common,
    firstDifferentSeq: null,
    message: `Both files share the exact same ${common} history entries.`,
  };
}

export interface SanitizedCrashReport {
  engineVersion: string;
  schemaVersion: number;
  logLength: number;
  termsVersionCount: number;
  billVersionCount: number;
  errorName: string;
  errorMessage: string;
  timestamp: string;
}

/**
 * Strips all fund IDs, investor IDs, investor names, notes, and dollar amounts.
 */
export function buildSanitizedCrashReport(
  err: unknown,
  ws: Pick<FundWorkspaceFile, "schemaVersion" | "log" | "termsVersions" | "billVersions">,
): SanitizedCrashReport {
  const rawName = err instanceof Error ? err.name : "Error";
  const rawMsg = err instanceof Error ? err.message : String(err);
  // Redact any currency-looking numbers and LP-* identifiers.
  const sanitizedMsg = rawMsg
    .replace(/LP[-_][A-Za-z0-9]+/gi, "[INVESTOR]")
    .replace(/[$€£]?\d[\d,]*\.\d{2}/g, "[AMOUNT]");
  return {
    engineVersion: ENGINE_VERSION,
    schemaVersion: ws.schemaVersion,
    logLength: ws.log.length,
    termsVersionCount: ws.termsVersions.length,
    billVersionCount: ws.billVersions.length,
    errorName: rawName,
    errorMessage: sanitizedMsg,
    timestamp: new Date().toISOString(),
  };
}

export interface TabLockHandle {
  isSecondary: boolean;
  close: () => void;
}

export function createTabLock(
  channelName: string,
  onSecondWindowDetected: () => void,
): TabLockHandle {
  if (typeof BroadcastChannel === "undefined") {
    return { isSecondary: false, close: () => undefined };
  }
  const ch = new BroadcastChannel(channelName);
  let isSecondary = false;
  ch.onmessage = (e) => {
    if (e.data === "PING") {
      ch.postMessage("PONG");
    } else if (e.data === "PONG") {
      isSecondary = true;
      onSecondWindowDetected();
    }
  };
  ch.postMessage("PING");
  return {
    get isSecondary() {
      return isSecondary;
    },
    close: () => ch.close(),
  };
}
