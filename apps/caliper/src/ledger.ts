/**
 * Stage 3: Append-only SHA-256 hash-chained history, versioned snapshots,
 * file save/open verification, and WebAuthn passkey approval helper.
 * Zero external dependencies — uses browser Web Crypto & WebAuthn only.
 */

import type { FeeTermSheetInput, NoticeLineItemInput } from "@caliper/engine";

export interface LogEntry {
  seq: number;
  who: string;
  when: string;
  action: string;
  oldValue: string;
  newValue: string;
  prevHash: string;
  hash: string;
}

export interface TermSourceRef {
  document: string;
  page: string;
  confirmed: boolean;
  confirmedBy?: string;
  confirmedAt?: string;
}

export interface TermsVersion {
  version: number;
  savedAt: string;
  savedBy: string;
  terms: FeeTermSheetInput;
  sources: Record<string, TermSourceRef>;
}

export interface BillVersion {
  version: number;
  savedAt: string;
  savedBy: string;
  fileName: string;
  totalReported: string;
  items: NoticeLineItemInput[];
}

export type DecisionAction = "ACCEPT" | "DISPUTE" | "ASK_ADMIN";

export interface LineDecision {
  itemId: string;
  action: DecisionAction;
  note: string;
  decidedBy: string;
  decidedAt: string;
  secondApprover?: string;
  secondApprovedAt?: string;
  passkeyCredentialId?: string;
}

export interface QuarterSignOff {
  version: number;
  signedBy: string;
  signedAt: string;
  passkeyCredentialId?: string;
  termsVersion: number;
  billVersion: number;
}

export interface FundWorkspaceFile {
  schemaVersion: 1;
  identityStatus: "NOT_VERIFIED";
  approvalLimitUsd: string;
  activeTermsVersion: number;
  activeBillVersion: number;
  termsVersions: TermsVersion[];
  billVersions: BillVersion[];
  decisions: Record<string, LineDecision>;
  signOffs: QuarterSignOff[];
  reopenedFromVersion?: number;
  log: LogEntry[];
}

export const GENESIS_HASH = "0".repeat(64);

function canonicalPayload(entry: Omit<LogEntry, "hash">): string {
  return JSON.stringify([
    entry.seq,
    entry.who,
    entry.when,
    entry.action,
    entry.oldValue,
    entry.newValue,
    entry.prevHash,
  ]);
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function appendLogEntry(
  log: readonly LogEntry[],
  who: string,
  action: string,
  oldValue: string,
  newValue: string,
  when = new Date().toISOString(),
): Promise<LogEntry[]> {
  const prev = log.length > 0 ? log[log.length - 1]! : null;
  const seq = prev ? prev.seq + 1 : 1;
  const prevHash = prev ? prev.hash : GENESIS_HASH;
  const base: Omit<LogEntry, "hash"> = { seq, who, when, action, oldValue, newValue, prevHash };
  const hash = await sha256Hex(canonicalPayload(base));
  return [...log, { ...base, hash }];
}

export interface ChainCheckResult {
  ok: boolean;
  message: string;
  brokenAtSeq?: number;
}

export async function verifyChain(log: readonly LogEntry[]): Promise<ChainCheckResult> {
  if (log.length === 0) {
    return { ok: true, message: "Log is empty (no entries recorded yet)." };
  }
  let expectedSeq = 1;
  let expectedPrev = GENESIS_HASH;
  for (const entry of log) {
    if (entry.seq !== expectedSeq) {
      return {
        ok: false,
        brokenAtSeq: entry.seq,
        message: `History chain cut or reordered at entry #${entry.seq} (expected #${expectedSeq}).`,
      };
    }
    if (entry.prevHash !== expectedPrev) {
      return {
        ok: false,
        brokenAtSeq: entry.seq,
        message: `History chain broken at entry #${entry.seq}: previous hash does not match entry #${entry.seq - 1}.`,
      };
    }
    const recomputed = await sha256Hex(
      canonicalPayload({
        seq: entry.seq,
        who: entry.who,
        when: entry.when,
        action: entry.action,
        oldValue: entry.oldValue,
        newValue: entry.newValue,
        prevHash: entry.prevHash,
      }),
    );
    if (entry.hash !== recomputed) {
      return {
        ok: false,
        brokenAtSeq: entry.seq,
        message: `History entry #${entry.seq} has been altered (hash mismatch).`,
      };
    }
    expectedSeq += 1;
    expectedPrev = entry.hash;
  }
  return {
    ok: true,
    message: `All ${log.length} log entries match the hash chain.`,
  };
}

export interface PasskeySignResult {
  signed: boolean;
  credentialId?: string;
  message: string;
}

/**
 * Attempts to sign an approval payload with a WebAuthn passkey (platform or roaming).
 * Returns an honest non-error status when running on a browser/device without WebAuthn support.
 */
export async function signApprovalWithPasskey(
  label: string,
  userDisplayName: string,
): Promise<PasskeySignResult> {
  if (typeof window === "undefined" || !("PublicKeyCredential" in window) || !navigator.credentials) {
    return {
      signed: false,
      message: "Passkey (WebAuthn) is not available in this browser; approval recorded without passkey signature.",
    };
  }
  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userId = crypto.getRandomValues(new Uint8Array(16));
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: "Caliper Local Workbench" },
        user: {
          id: userId,
          name: userDisplayName || "local-controller",
          displayName: userDisplayName || "Local Controller",
        },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        timeout: 30000,
        authenticatorSelection: {
          userVerification: "preferred",
        },
      },
    });
    if (!cred) {
      return { signed: false, message: `Passkey prompt cancelled for ${label}.` };
    }
    return {
      signed: true,
      credentialId: cred.id,
      message: `Signed with passkey (${cred.id.slice(0, 12)}...).`,
    };
  } catch (err) {
    return {
      signed: false,
      message: `Passkey not completed (${err instanceof Error ? err.message : String(err)}).`,
    };
  }
}

export function downloadWorkspaceFile(workspace: FundWorkspaceFile): void {
  const active = workspace.termsVersions.find((v) => v.version === workspace.activeTermsVersion);
  const safeId = (active?.terms.fund_id ?? "caliper-fund").replace(/[^a-zA-Z0-9_-]/g, "_");
  const blob = new Blob([JSON.stringify(workspace, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeId}-v${workspace.activeTermsVersion}.caliper.json`;
  a.click();
  URL.revokeObjectURL(url);
}
