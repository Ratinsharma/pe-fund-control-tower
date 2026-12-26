/**
 * Opens a saved fund file of any version. The first version did not tie a
 * decision or sign-off to the figures it was made on, and did not protect the
 * figures against changes. So its inputs are carried over, but every term must
 * be confirmed again and earlier decisions and sign-offs do not count.
 */

import { cmpRat, parseDecimal, ZERO, type FeeTermSheetInput, type PortfolioCompanyFeeInput } from "@caliper/engine";
import { EMPTY_FACTS, FEE_TYPE_LABELS, type PeriodFacts } from "./facts.ts";
import {
  GENESIS_HASH,
  isRecord,
  parseWorkspaceFile,
  record,
  sha256Hex,
  verifyWorkspace,
  type ChainCheckResult,
  type FundWorkspaceFile,
  type TermSourceRef,
} from "./ledger.ts";

/** What every new file started with in the first version. Nobody chose it. */
const OLD_DEFAULT_LIMIT = "50000.00";

type OldLogEntry = Record<"who" | "when" | "action" | "oldValue" | "newValue" | "prevHash" | "hash", string> & { seq: number };

async function oldLogIntact(log: readonly OldLogEntry[]): Promise<boolean> {
  let prevHash = GENESIS_HASH;
  for (const [i, e] of log.entries()) {
    const text = JSON.stringify([e.seq, e.who, e.when, e.action, e.oldValue, e.newValue, e.prevHash]);
    if (e.seq !== i + 1 || e.prevHash !== prevHash || e.hash !== (await sha256Hex(text))) return false;
    prevHash = e.hash;
  }
  return true;
}

function amount(raw: unknown): string {
  const text = String(raw ?? "").trim();
  const value = parseDecimal(text);
  // Unreadable text is kept, so it shows up as a problem instead of vanishing.
  return value !== null && cmpRat(value, ZERO) === 0 ? "" : text;
}

/** The first version held no purchase dates or sources for these. They stay blank and block a result. */
function oldFacts(items: readonly PortfolioCompanyFeeInput[]): PeriodFacts {
  const facts: PeriodFacts = { ...EMPTY_FACTS, investments: [], companyFees: [] };
  for (const item of items) {
    const company = String(item.portfolio_company ?? "");
    const cost = amount(item.lpa_basis_amount);
    const date = item.effective_date ?? "";
    if (cost) {
      const sold = item.event_type === "REALIZATION";
      const writtenDown = amount(item.write_down_amount);
      facts.investments.push({
        company,
        security: String(item.security_id ?? ""),
        purchaseDate: item.event_type === "ACQUISITION" ? date : "",
        cost,
        soldCost: sold ? cost : "",
        soldDate: sold ? date : "",
        writtenDown,
        writtenDownDate: writtenDown && item.event_type === "WRITEDOWN" ? date : "",
        document: "",
        page: "",
      });
    }
    const income = amount(item.gross_amount);
    if (income) {
      const feeType = Object.hasOwn(FEE_TYPE_LABELS, item.fee_type) ? item.fee_type : "OTHER";
      facts.companyFees.push({ creditDate: "", company, feeType, amount: income, document: "", page: "" });
    }
  }
  return facts;
}

function unconfirmed(sources: Record<string, TermSourceRef>): Record<string, TermSourceRef> {
  return Object.fromEntries(
    Object.entries(sources).map(([key, s]) => [
      key,
      { document: String(s?.document ?? ""), page: String(s?.page ?? ""), confirmed: false },
    ]),
  );
}

async function upgrade(text: string, raw: Record<string, unknown>, who: string): Promise<FundWorkspaceFile> {
  const damaged = () => new Error("This file is damaged or is not a Caliper fund file.");
  const { termsVersions, log, decisions, signOffs } = raw;
  if (!Array.isArray(termsVersions) || !Array.isArray(log) || !log.every(isRecord)) throw damaged();
  if (!isRecord(decisions) || !Array.isArray(signOffs)) throw damaged();
  const limit = String(raw.approvalLimitUsd ?? "");

  const next: unknown = {
    schemaVersion: 2,
    identityStatus: "NOT_VERIFIED",
    approvalLimitUsd: limit === OLD_DEFAULT_LIMIT ? "" : limit,
    activeTermsVersion: raw.activeTermsVersion,
    activeBillVersion: raw.activeBillVersion,
    termsVersions: termsVersions.map((v: unknown) => {
      if (!isRecord(v) || !isRecord(v.terms) || !isRecord(v.sources)) throw damaged();
      const terms = v.terms as unknown as FeeTermSheetInput;
      const items = terms.portfolio_fee_items ?? [];
      if (!Array.isArray(items) || !items.every(isRecord)) throw damaged();
      return {
        ...v,
        terms: { ...terms, portfolio_fee_items: [] },
        sources: unconfirmed(v.sources as Record<string, TermSourceRef>),
        facts: oldFacts(items as unknown as PortfolioCompanyFeeInput[]),
      };
    }),
    billVersions: raw.billVersions,
    decisions: {},
    signOffs: [],
    log: [],
  };
  // The same checks as any other file, on the converted content.
  const ws = parseWorkspaceFile(JSON.stringify(next));
  if (!(await oldLogIntact(log as unknown as OldLogEntry[]))) {
    ws.integrityFailure = "The history in the older file was changed outside Caliper.";
  }
  return record(
    ws,
    who,
    "OPEN_OLDER_FILE",
    `version 1 file, SHA-256 ${await sha256Hex(text)}, ${log.length} log entries, ${Object.keys(decisions).length} decision(s), ${signOffs.length} sign-off(s)`,
    "Inputs carried over. Terms need confirming again. Earlier decisions and sign-offs do not count.",
  );
}

export interface OpenedFile {
  ws: FundWorkspaceFile;
  check: ChainCheckResult;
  /** True when the file was converted from the first version. */
  upgraded: boolean;
}

/** Throws in plain words when the file cannot be opened. */
export async function openFundFile(text: string, who: string): Promise<OpenedFile> {
  let raw: unknown = null;
  try {
    raw = JSON.parse(text);
  } catch {
    // parseWorkspaceFile gives the message.
  }
  if (isRecord(raw) && raw.schemaVersion === 1) {
    const ws = await upgrade(text, raw, who);
    const check = ws.integrityFailure ? { ok: false, message: ws.integrityFailure } : await verifyWorkspace(ws);
    return { ws, check, upgraded: true };
  }
  const ws = parseWorkspaceFile(text);
  const check = await verifyWorkspace(ws);
  // Check the file AS IT WAS SAVED first, then fill in any new fields as unanswered (never "NO").
  const filled: FundWorkspaceFile = {
    ...ws,
    termsVersions: ws.termsVersions.map((tv) => ({
      ...tv,
      facts: {
        ...EMPTY_FACTS,
        ...tv.facts,
        investedTiming: tv.facts.investedTiming ?? "",
        waiverAnswer: tv.facts.waiverAnswer ?? "",
        waiverAmount: tv.facts.waiverAmount ?? "",
        waiverDocument: tv.facts.waiverDocument ?? "",
        waiverPage: tv.facts.waiverPage ?? "",
        waiverSharedByCommitment: tv.facts.waiverSharedByCommitment ?? "",
        lateInvestorAnswer: tv.facts.lateInvestorAnswer ?? "",
      },
    })),
  };
  if (check.ok) return { ws: filled, check, upgraded: false };
  // The failure is written into the file, so a later save cannot hide it.
  const failed = await record({ ...filled, integrityFailure: check.message }, who, "OPEN_FAILED_CHECK", "", check.message);
  return { ws: failed, check, upgraded: false };
}
