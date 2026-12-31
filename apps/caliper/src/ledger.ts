/**
 * The fund file: versioned terms and bills, decisions, sign-offs, and a log.
 *
 * Each log entry carries a hash of everything else in the file at that moment
 * and the hash of the entry before it. This detects accidental and partial
 * edits. It does not stop someone who rebuilds the whole file, and it does not
 * prove who typed a name.
 */

import type { FeeTermSheetInput, NoticeLineItemInput } from "@caliper/engine";
import type { PeriodFacts } from "./facts.ts";
import type { TieOutInput, TieOutResult } from "./tieOut.ts";

export interface LogEntry {
  seq: number;
  who: string;
  when: string;
  action: string;
  oldValue: string;
  newValue: string;
  /** Hash of the whole file except this log, right after the entry was made. */
  stateHash: string;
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
  facts: PeriodFacts;
}

/** A line that was on the notice but is not modelled (e.g. partnership
 * expenses). It is saved with the bill, listed as present-not-checked, and
 * never counted in the checked total — part of a notice must not vanish. */
export interface NotCheckedNoticeLine {
  row: number;
  type: string;
  description: string;
  amount: string;
}

/** Notice header/supplemental facts as printed, saved with the bill. */
export interface NoticeMeta {
  notChecked: NotCheckedNoticeLine[];
  fundName: string;
  currency: string;
  lpId: string;
  lpCommitment: string;
  noticeDate: string;
  dueDate: string;
  supplemental: { gross: string; waiver: string; offset: string; net: string };
}

export interface BillVersion {
  version: number;
  savedAt: string;
  savedBy: string;
  fileName: string;
  totalReported: string;
  /** Which terms version (period) this bill was loaded against. Absent on older files. */
  termsVersion?: number;
  items: NoticeLineItemInput[];
  /** Unmodelled notice lines (expenses etc.), saved — never silently dropped. */
  notChecked?: NotCheckedNoticeLine[];
  /** Whole notice header/supplemental block, when the notice carried one. */
  noticeMeta?: NoticeMeta;
}

/** Builds the bill version to save, keeping every part of the notice. */
export function billVersionFromLoad(args: {
  version: number;
  savedAt: string;
  savedBy: string;
  fileName: string;
  totalReported: string;
  termsVersion: number;
  items: NoticeLineItemInput[];
  noticeMeta?: NoticeMeta;
}): BillVersion {
  return {
    version: args.version,
    savedAt: args.savedAt,
    savedBy: args.savedBy,
    fileName: args.fileName,
    totalReported: args.totalReported,
    termsVersion: args.termsVersion,
    items: args.items,
    notChecked: args.noticeMeta ? structuredClone(args.noticeMeta.notChecked) : [],
    ...(args.noticeMeta ? { noticeMeta: structuredClone(args.noticeMeta) } : {}),
  };
}

/** One saved fund-total tie-out: inputs, result and the printed workpaper. */
export interface TieOutRecord {
  version: number;
  savedAt: string;
  savedBy: string;
  termsVersion: number;
  input: TieOutInput;
  result: TieOutResult;
  workpaper: string;
}

/** Latest saved tie-out for a terms version, or null when none was saved. */
export function latestTieOut(
  ws: FundWorkspaceFile,
  termsVersion: number,
): TieOutRecord | null {
  const matches = (ws.tieOuts ?? []).filter((t) => t.termsVersion === termsVersion);
  return matches.length > 0 ? matches[matches.length - 1]! : null;
}

export type DecisionAction = "ACCEPT" | "DISPUTE" | "ASK_ADMIN";

export interface LineDecision {
  itemId: string;
  action: DecisionAction;
  note: string;
  decidedBy: string;
  decidedAt: string;
  /** What was decided on. If any of these change, the decision no longer counts. */
  termsVersion: number;
  billVersion: number;
  reported: string;
  expected: string | null;
  secondApprover?: string;
  secondApprovedAt?: string;
}

export interface QuarterSignOff {
  version: number;
  signedBy: string;
  signedAt: string;
  termsVersion: number;
  billVersion: number;
}

export interface FundWorkspaceFile {
  schemaVersion: 2;
  identityStatus: "NOT_VERIFIED";
  approvalLimitUsd: string;
  activeTermsVersion: number;
  activeBillVersion: number;
  termsVersions: TermsVersion[];
  billVersions: BillVersion[];
  decisions: Record<string, LineDecision>;
  signOffs: QuarterSignOff[];
  /** Saved tie-outs, oldest first. Absent on files from before they were saved. */
  tieOuts?: TieOutRecord[];
  reopenedFromVersion?: number;
  /** Set when this file once failed its check. It stays, and it blocks sign-off. */
  integrityFailure?: string;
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
    entry.stateHash,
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
  stateHash: string,
  when = new Date().toISOString(),
): Promise<LogEntry[]> {
  const prev = log.length > 0 ? log[log.length - 1]! : null;
  const seq = prev ? prev.seq + 1 : 1;
  const prevHash = prev ? prev.hash : GENESIS_HASH;
  const base: Omit<LogEntry, "hash"> = { seq, who, when, action, oldValue, newValue, stateHash, prevHash };
  const hash = await sha256Hex(canonicalPayload(base));
  return [...log, { ...base, hash }];
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Same content gives the same text, whatever order the keys were written in. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v ?? null)).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function hashState(ws: FundWorkspaceFile): Promise<string> {
  return sha256Hex(canonicalJson({ ...ws, log: null }));
}

function flatten(value: unknown, path: string, out: Map<string, string>): void {
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) out.set(path, Array.isArray(value) ? "[]" : "{}");
    for (const [k, v] of entries) flatten(v, path ? `${path}.${k}` : k, out);
  } else {
    out.set(path, JSON.stringify(value as Json));
  }
}

/** Every field that differs, with its old and new value. Null when nothing does. */
export function describeChanges(
  before: FundWorkspaceFile,
  after: FundWorkspaceFile,
): { oldValue: string; newValue: string } | null {
  const a = new Map<string, string>();
  const b = new Map<string, string>();
  flatten({ ...before, log: undefined }, "", a);
  flatten({ ...after, log: undefined }, "", b);
  const changed = [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));
  if (changed.length === 0) return null;
  const show = (m: Map<string, string>) => changed.map((k) => `${k} = ${m.get(k) ?? "(none)"}`).join("; ");
  return { oldValue: show(a), newValue: show(b) };
}

/** Adds an entry for `next`, hashing the file as it will be after the action. */
export async function record(
  next: FundWorkspaceFile,
  who: string,
  action: string,
  oldValue: string,
  newValue: string,
): Promise<FundWorkspaceFile> {
  const log = await appendLogEntry(next.log, who, action, oldValue, newValue, await hashState(next));
  return { ...next, log };
}

/** Logs typed changes made since `logged`, which have no entry of their own yet. */
export async function recordEdits(
  logged: FundWorkspaceFile,
  current: FundWorkspaceFile,
  who: string,
): Promise<FundWorkspaceFile> {
  const changes = describeChanges(logged, current);
  return changes ? record(current, who, "EDIT", changes.oldValue, changes.newValue) : current;
}

/** Composite storage key so a later quarter or corrected bill can never overwrite an earlier decision. */
export function decisionKey(termsVersion: number, billVersion: number, itemId: string): string {
  return JSON.stringify([termsVersion, billVersion, itemId]);
}

/** Looks up a decision by composite key first, falling back to legacy bare itemId keys. */
export function findDecision(
  ws: FundWorkspaceFile,
  termsVersion: number,
  billVersion: number,
  itemId: string,
): LineDecision | null {
  const key = decisionKey(termsVersion, billVersion, itemId);
  if (Object.hasOwn(ws.decisions, key)) return ws.decisions[key]!;
  return Object.hasOwn(ws.decisions, itemId) ? ws.decisions[itemId]! : null;
}

/** The decision for a line, only if it was made on exactly these figures and versions. */
export function currentDecision(
  ws: FundWorkspaceFile,
  item: { itemId: string; reportedAmount: string; expectedAmount: string | null },
): LineDecision | null {
  const d = findDecision(ws, ws.activeTermsVersion, ws.activeBillVersion, item.itemId);
  return d &&
    d.termsVersion === ws.activeTermsVersion &&
    d.billVersion === ws.activeBillVersion &&
    d.reported === item.reportedAmount &&
    d.expected === item.expectedAmount
    ? d
    : null;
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
        stateHash: entry.stateHash,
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

/** Checks the log and that the rest of the file is what the last entry recorded. */
export async function verifyWorkspace(ws: FundWorkspaceFile): Promise<ChainCheckResult> {
  if (ws.log.length === 0) {
    return { ok: false, message: "The file has no history, so its contents cannot be checked." };
  }
  const chain = await verifyChain(ws.log);
  if (!chain.ok) return chain;
  const last = ws.log[ws.log.length - 1]!;
  if (last.stateHash !== (await hashState(ws))) {
    return {
      ok: false,
      message: `Terms, bills, decisions, sign-offs or limits were changed outside Caliper after entry #${last.seq}.`,
    };
  }
  return chain;
}

/**
 * History check for the state the log actually recorded (the logged
 * baseline), as opposed to typed-but-not-yet-logged edits on top of it.
 * A brand-new blank file has no history yet and passes as such; a file
 * with bills/decisions/sign-offs but no log has had its history removed.
 */
export async function verifyRecordedState(ws: FundWorkspaceFile): Promise<ChainCheckResult> {
  if (ws.log.length === 0) {
    const hasRecord =
      ws.billVersions.length > 0 ||
      ws.signOffs.length > 0 ||
      Object.keys(ws.decisions).length > 0 ||
      (ws.tieOuts?.length ?? 0) > 0;
    return hasRecord
      ? { ok: false, message: "The file has bills, decisions or sign-offs but no history, so its contents cannot be checked." }
      : { ok: true, message: "No history yet: nothing has been recorded in this file." };
  }
  return verifyWorkspace(ws);
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** Reads a file of the current version. `openFundFile` also takes older ones. */
export function parseWorkspaceFile(text: string): FundWorkspaceFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("This is not a Caliper fund file.");
  }
  if (!isRecord(raw)) throw new Error("This is not a Caliper fund file.");
  const versions = (v: unknown, field: string) =>
    Array.isArray(v) && v.every((x) => isRecord(x) && typeof x.version === "number" && field in x);
  const complete =
    raw.schemaVersion === 2 &&
    versions(raw.termsVersions, "terms") &&
    (raw.termsVersions as Record<string, unknown>[]).every(
      (t) =>
        isRecord(t.terms) &&
        isRecord(t.sources) &&
        isRecord(t.facts) &&
        Array.isArray(t.facts.investments) &&
        Array.isArray(t.facts.companyFees),
    ) &&
    (raw.termsVersions as Record<string, unknown>[]).some((t) => t.version === raw.activeTermsVersion) &&
    versions(raw.billVersions, "items") &&
    (raw.billVersions as Record<string, unknown>[]).every(
      (b) =>
        Array.isArray(b.items) &&
        (b.notChecked === undefined ||
          (Array.isArray(b.notChecked) &&
            b.notChecked.every(
              (l) =>
                isRecord(l) &&
                typeof l.row === "number" &&
                typeof l.type === "string" &&
                typeof l.description === "string" &&
                typeof l.amount === "string",
            ))) &&
        (b.noticeMeta === undefined || isRecord(b.noticeMeta)),
    ) &&
    (raw.tieOuts === undefined ||
      (Array.isArray(raw.tieOuts) &&
        raw.tieOuts.every(
          (t) =>
            isRecord(t) &&
            typeof t.version === "number" &&
            typeof t.savedAt === "string" &&
            typeof t.savedBy === "string" &&
            typeof t.termsVersion === "number" &&
            isRecord(t.input) &&
            isRecord(t.result) &&
            typeof t.workpaper === "string",
        ))) &&
    isRecord(raw.decisions) &&
    Array.isArray(raw.signOffs) &&
    raw.signOffs.every(isRecord) &&
    typeof raw.approvalLimitUsd === "string" &&
    Array.isArray(raw.log) &&
    raw.log.every((e) => isRecord(e) && ["who", "when", "action", "prevHash", "hash"].every((k) => typeof e[k] === "string"));
  if (!complete) throw new Error("This file is damaged or is not a Caliper fund file.");
  return raw as unknown as FundWorkspaceFile;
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
