import React, { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  formatCents,
  parseDecimal,
  ratToCents,
  type FeeTermSheetInput,
  type NoticeVerificationItem,
  type NoticeVerificationReport,
} from "@caliper/engine";
import { parseBillCsv, parseInvestorsCsv, } from "./csv.ts";
import { AuditorRecord } from "./AuditorRecord.tsx";
import { buildStandaloneAuditZip } from "./auditZip.ts";
import { computeBalanceLine } from "./balanceLine.ts";
import { DifferenceBarsChart } from "./Charts.tsx";
import { CheckReplyTracker, makeCheckRequest } from "./checkWorkerClient.ts";
import type { CheckReply } from "./checkWorker.ts";
import { applyColumnMapToCsv, findColumnMap, upsertColumnMap } from "./columnMapping.ts";
import { DiagnosticsPanel } from "./DiagnosticsPanel.tsx";
import { summarizeFundWorkspace, type FundSummaryRow } from "./multiFund.ts";
import { SignedLines } from "./SignedLines.tsx";
import { TieOutPanel } from "./TieOutPanel.tsx";
import { PercentInput, ScrutraLogo } from "./ui.tsx";
import { DISCOUNT_BOUNDS, OFFSET_BOUNDS, RATE_BOUNDS } from "./percent.ts";
import { makeTieOutRecord, tieOutPrefill, tieOutSummary, type TieOutInput } from "./tieOut.ts";
import { GP_ONLY_CAVEAT, GP_ONLY_CAVEAT_SENTENCE } from "./caveat.ts";
import { compareBills, eligiblePriorBills } from "./compareBills.ts";
import { DEFAULT_VIEW_STATE, exportFeesCsv, selectFees, type FeeSortField, type FeeViewState } from "./rowModel.ts";
import { loadLocalSettings, saveLocalSettings, THEME_LABELS, type LocalSettings, type ThemeId } from "./settings.ts";
import { buildAllStatementsZip } from "./statements.ts";
import { CompanyIncomePanel, InvestmentsPanel, PeriodQuestionsPanel } from "./FactsPanels.tsx";
import { buildNextPeriod } from "./nextPeriod.ts";
import { EMPTY_FACTS, periodLabel, preparePeriod, type OffsetAnswer, type PeriodFacts } from "./facts.ts";
import { createTabLock, findHistoryDivergence } from "./workspaceGuards.ts";
import {
  billVersionFromLoad,
  currentDecision,
  decisionKey,
  downloadWorkspaceFile,
  latestTieOut,
  record,
  verifyRecordedState,
  type BillVersion,
  type ChainCheckResult,
  type DecisionAction,
  type FundWorkspaceFile,
  type TermSourceRef,
  type TermsVersion,
} from "./ledger.ts";
import {
  GP_ONLY_FACTS,
  gpFactsQuestion,
  needsDecision,
  approvalLimitCents,
  needsSecondPerson,
  requiredTermKeys,
  reviewPeriod,
  signedLines,
  signOffBlocker,
  TERM_LABELS,
  type TermKey,
} from "./review.ts";
import { SAMPLE_BILL, SAMPLE_FACTS, SAMPLE_SOURCES, SAMPLE_TERMS } from "./sampleFund.ts";
import { useWorkspace } from "./useWorkspace.ts";
import { openFundFile } from "./upgrade.ts";
import { readBillFile } from "./ilpaImport.ts";
import { readTableFile, TABLE_FILES } from "./xlsxImport.ts";
import { importFileSizeError } from "./sheet.ts";
import {
  CALIPER_BUILD_SHA,
  CALIPER_VERSION,
  SAMPLE_VERDICT,
  loadSessionAutosave,
  saveSessionAutosave,
  sessionStore,
} from "./demo.ts";

type View = "queue" | "home" | "overview" | "setup" | "bill" | "results" | "tieout" | "history";

const NO_SOURCE: TermSourceRef = { document: "", page: "", confirmed: false };

const BASIS_LABELS = {
  COMMITTED_CAPITAL: "Commitments",
  INVESTED_CAPITAL: "Invested capital",
  NET_INVESTED_CAPITAL: "Net invested capital (not supported)",
  NAV: "Net asset value (not supported)",
};

const TRIGGER_LABELS = {
  NONE: "No step-down",
  INVESTMENT_PERIOD_END: "End of the investment period",
  COMMITMENT_EXPIRY_DATE: "Commitment expiry date",
  SUCCESSOR_FUND_CLOSE: "Close of a successor fund",
};

const DAY_COUNT_LABELS = {
  "ACT/365": "Actual days / 365",
  "ACT/360": "Actual days / 360",
  "ACT/ACT": "Actual days / actual year",
  "30/360": "30-day months / 360",
  QUARTERLY_1_4: "A quarter of the annual fee",
};

const TERM_OPTIONS: Partial<Record<TermKey, Record<string, string>>> = {
  currency: { USD: "USD", EUR: "EUR", GBP: "GBP" },
  fee_basis_pre_step_down: BASIS_LABELS,
  fee_basis_post_step_down: BASIS_LABELS,
  step_down_trigger: TRIGGER_LABELS,
  step_down_period_rule: {
    "": "Choose",
    SPLIT_BY_DAYS: "Split by days",
    OPENING_WHOLE_PERIOD: "Opening rate and basis for the whole period",
    OTHER: "Something else (not modelled)",
    NOT_SURE: "Not sure",
  },
  day_count: DAY_COUNT_LABELS,
};

const CATEGORY_LABELS: Record<string, string> = {
  MANAGEMENT_FEE: "Management fee",
  FEE_OFFSET: "Offset credit",
  CAPITAL_CALL: "Capital call",
  DISTRIBUTION: "Distribution",
  RECALLABLE_DISTRIBUTION: "Recallable distribution",
  EQUALIZATION_PRINCIPAL: "Late-investor catch-up",
  EQUALIZATION_INTEREST: "Late-investor interest",
};

const LINE_STATUS = {
  VERIFIED_FULL: { label: "Arithmetic matches entered terms", tone: "ok" },
  DISAGREEMENT: { label: "Differs", tone: "over" },
  PARTIAL: { label: "Partly checked", tone: "jud" },
  NOT_EVALUATED: { label: "Not checked", tone: "jud" },
};

const REPORT_STATUS = {
  VERIFIED: { label: "Arithmetic matches entered terms — GP-only facts not verified", tone: "ok" },
  DISAGREEMENTS_FOUND: { label: "Differences found", tone: "over" },
  INCOMPLETE_MISSING_PARTNERS: { label: "Investors missing from bill", tone: "over" },
  NOT_EVALUATED: { label: "Not fully checked", tone: "jud" },
};

const DECISION_LABELS: Record<DecisionAction, string> = {
  DISPUTE: "Disputed",
  ASK_ADMIN: "Asked administrator",
  ACCEPT: "Accepted as billed",
};

function fmtMoney(currency: string, raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return "Not known";
  const r = parseDecimal(raw);
  if (r === null) return raw;
  const c = ratToCents(r);
  const abs = c < 0n ? -c : c;
  const symbol = currency === "EUR" ? "€" : currency === "GBP" ? "£" : "$";
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${c < 0n ? "-" : ""}${symbol}${whole}.${(abs % 100n).toString().padStart(2, "0")}`;
}

export function makeEmptyWorkspace(): FundWorkspaceFile {
  return {
    schemaVersion: 2,
    identityStatus: "NOT_VERIFIED",
    approvalLimitUsd: "",
    activeTermsVersion: 1,
    activeBillVersion: 0,
    termsVersions: [
      {
        version: 1,
        savedAt: new Date().toISOString(),
        savedBy: "New file",
        terms: {
          fund_id: "NEW-FUND",
          fund_name: "Untitled Fund",
          currency: "USD",
          period_label: "Period dates not valid",
          period_start: "",
          period_end: "",
          fee_basis_pre_step_down: "COMMITTED_CAPITAL",
          fee_basis_post_step_down: "INVESTED_CAPITAL",
          annual_fee_rate_pre: "",
          annual_fee_rate_post: "",
          step_down_trigger: "NONE",
          step_down_date: null,
          day_count: "ACT/365",
          basis_level: "SECURITY_LEVEL",
          offset_percentage: "",
          fee_line_basis: "NET",
          rounding_tolerance_per_lp: "0.05",
          rounding_tolerance_fund: "0.50",
          partners: [],
          portfolio_fee_items: [],
        },
        sources: {},
        facts: EMPTY_FACTS,
      },
    ],
    billVersions: [],
    decisions: {},
    signOffs: [],
    log: [],
  };
}

function sampleWorkspace(savedBy: string): FundWorkspaceFile {
  const savedAt = new Date().toISOString();
  return {
    ...makeEmptyWorkspace(),
    approvalLimitUsd: "50000.00",
    activeBillVersion: 1,
    termsVersions: [
      { version: 1, savedAt, savedBy, terms: SAMPLE_TERMS, sources: SAMPLE_SOURCES, facts: SAMPLE_FACTS },
    ],
    billVersions: [
      {
        version: 1,
        savedAt,
        savedBy,
        fileName: "sample_q3_2026_bill.csv",
        totalReported: "504109.59",
        termsVersion: 1,
        items: SAMPLE_BILL,
      },
    ],
  };
}

function adminMessageFor(report: NoticeVerificationReport): string {
  const cur = report.currency;
  const differing = report.items.filter((i) => i.coverageStatus === "DISAGREEMENT");
  if (differing.length === 0) return "";
  return [
    `Subject: ${report.fundName} (${report.periodLabel}): management fee differences`,
    "",
    "Dear Fund Administrator,",
    "",
    `We compared the ${report.periodLabel} fee notice with the fund terms and found the following:`,
    "",
    ...differing.map(
      (d) =>
        `- ${d.partnerId}, ${(CATEGORY_LABELS[d.category] ?? d.category).toLowerCase()}: billed ${fmtMoney(cur, d.reportedAmount)}, expected ${fmtMoney(cur, d.expectedAmount)}, difference ${fmtMoney(cur, d.variance)}. ${d.plainCause ?? d.explanation}`,
    ),
    "",
    "Please confirm the calculation or explain the difference.",
    "",
    GP_ONLY_CAVEAT_SENTENCE,
  ].join("\n");
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="small muted">{hint}</span>}
    </label>
  );
}

function FileButton(props: { label: string; accept: string; primary?: boolean; disabled?: boolean; onFile: (f: File) => void }) {
  return (
    <label className={`btn file-btn ${props.primary ? "primary" : ""}`} aria-disabled={props.disabled}>
      {props.label}
      <input
        type="file"
        className="visually-hidden"
        accept={props.accept}
        disabled={props.disabled}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) props.onFile(f);
          e.currentTarget.value = "";
        }}
      />
    </label>
  );
}

function Problems({ messages }: { messages: string[] }) {
  if (messages.length === 0) return null;
  return (
    <div className="banner warn" role="status">
      <strong>No result yet. Scrutra does not guess.</strong>
      <ul className="problem-list">
        {messages.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
    </div>
  );
}

export function App() {
  const [restored] = useState(() => loadSessionAutosave<FundWorkspaceFile>(sessionStore()));
  const { ws, loggedWs, savedWs, unsaved, hasUnloggedEdits, edit, run, replace, markSaved } =
    useWorkspace(() => {
      if (restored) {
        return { current: restored.current, logged: restored.logged, saved: restored.saved };
      }
      const blank = makeEmptyWorkspace();
      return { current: blank, logged: blank, saved: blank };
    });
  const [view, setView] = useState<View>("queue");
  const [dragging, setDragging] = useState(false);
  const [actor, setActor] = useState(() => loadLocalSettings().actorName);
  const [undoWs, setUndoWs] = useState<{
    ws: FundWorkspaceFile;
    logged: FundWorkspaceFile;
    saved: FundWorkspaceFile;
    label: string;
  } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [queuePick, setQueuePick] = useState<string | null>(null);
  const [resultChip, setResultChip] = useState<"all" | "tier" | "ask" | "rounding">("all");
  const [secondActor, setSecondActor] = useState("");
  const [chain, setChain] = useState<ChainCheckResult>({ ok: true, message: "" });
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [billText, setBillText] = useState("");
  const [investorText, setInvestorText] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedExpectedId, setSelectedExpectedId] = useState<string | null>(null);
  const [localSettings, setLocalSettings] = useState<LocalSettings>(() => loadLocalSettings());
  const [feeView, setFeeView] = useState<FeeViewState>(DEFAULT_VIEW_STATE);
  const [decisionNote, setDecisionNote] = useState("");
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [historyTerms, setHistoryTerms] = useState<number | null>(null);
  const [historyBill, setHistoryBill] = useState<number | null>(null);
  const [compareBillVer, setCompareBillVer] = useState<number | null>(null);
  const [secondWindowOpen, setSecondWindowOpen] = useState(false);
  const [workerBusy, setWorkerBusy] = useState(false);
  const [multiFunds, setMultiFunds] = useState<FundSummaryRow[]>([]);
  const [adminName, setAdminName] = useState("");
  const [mapSpec, setMapSpec] = useState("");
  const workerRef = useRef<Worker | null>(null);
  const trackerRef = useRef(new CheckReplyTracker());

  const terms: TermsVersion = ws.termsVersions.find((v) => v.version === ws.activeTermsVersion) ?? ws.termsVersions[0]!;
  const bill: BillVersion | null = ws.billVersions.find((v) => v.version === ws.activeBillVersion) ?? null;
  const cur = terms.terms.currency ?? "USD";
  const fmt = (raw: string | null | undefined) => fmtMoney(cur, raw);

  const isSigned = ws.signOffs.some(
    (s) => s.termsVersion === ws.activeTermsVersion && s.billVersion === ws.activeBillVersion,
  );
  const review = useMemo(() => reviewPeriod(terms, bill), [terms, bill]);
  const preparedTerms = useMemo(
    () => preparePeriod(terms.terms, terms.facts).terms,
    [terms],
  );
  const { report, unconfirmed } = review;
  const chainOk = chain.ok && !ws.integrityFailure;
  const historyLabel = !chainOk
    ? "FAILED"
    : hasUnloggedEdits
      ? "edits not yet in history"
      : ws.log.length > 0
        ? "no edits detected"
        : "no history yet";
  const signedLabel = chainOk ? "Signed off" : "Sign-off not valid, file was changed";
  const blocker = signOffBlocker(ws, report, chainOk);
  const openLines = report ? report.items.filter((i) => needsDecision(i) && !currentDecision(ws, i)).length : 0;
  const adminMessage = useMemo(() => (report ? adminMessageFor(report) : ""), [report]);
  const selected = report?.items.find((i) => i.itemId === selectedId) ?? null;
  const stops = [
    ...review.problems.map((p) => p.message),
    ...(unconfirmed.length > 0
      ? [`Not confirmed against a document: ${unconfirmed.map((k) => TERM_LABELS[k].toLowerCase()).join(", ")}.`]
      : []),
  ];

  // The history check verifies the state the log recorded. Typed edits on
  // top of it are pending, not tampering — but they are never called
  // "no edits detected" either.
  useEffect(() => {
    let live = true;
    void verifyRecordedState(loggedWs).then((c) => {
      if (live) setChain(c);
    });
    return () => {
      live = false;
    };
  }, [loggedWs]);

  // Autosaves from before the logged baseline was kept: a restored state
  // that differs from its history cannot be told apart from tampering, so
  // it fails the check (and stays failed) instead of being absorbed.
  const legacyChecked = useRef(false);
  useEffect(() => {
    if (!restored?.legacy || legacyChecked.current) return;
    legacyChecked.current = true;
    void verifyRecordedState(restored.current).then((check) => {
      if (check.ok) return;
      edit((prev) =>
        prev.integrityFailure
          ? prev
          : {
              ...prev,
              integrityFailure:
                `Restored autosave failed its history check: ${check.message} ` +
                "Edits made before the reload were not kept apart from the recorded history, so they cannot be proven.",
            },
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Session-only autosave: survives reload in this tab, cleared on tab close.
  // Current, logged and saved states are kept apart (see demo.ts).
  useEffect(() => {
    const t = setTimeout(() => saveSessionAutosave(sessionStore(), ws, loggedWs, savedWs), 300);
    return () => clearTimeout(t);
  }, [ws, loggedWs, savedWs]);

  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  useEffect(() => {
    document.documentElement.dataset.theme = localSettings.theme;
    saveLocalSettings({ ...localSettings, actorName: actor });
  }, [localSettings, actor]);

  // Command palette keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!selectedId && !selectedExpectedId) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedId(null);
        setSelectedExpectedId(null);
      }
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [selectedId, selectedExpectedId]);

  useEffect(() => {
    const lock = createTabLock("caliper-workspace-lock", () => setSecondWindowOpen(true));
    return () => lock.close();
  }, []);

  useEffect(() => {
    if (typeof Worker === "undefined") return;
    const worker = new Worker(new URL("./checkWorker.ts", import.meta.url), { type: "module" });
    workerRef.current = worker;
    worker.onmessage = (e: MessageEvent<CheckReply>) => {
      if (trackerRef.current.accept(e.data)) setWorkerBusy(false);
    };
    worker.onerror = () => setWorkerBusy(false);
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!workerRef.current || !preparedTerms) return;
    const id = trackerRef.current.nextId();
    setWorkerBusy(true);
    workerRef.current.postMessage(makeCheckRequest(id, preparedTerms, bill?.items ?? []));
  }, [preparedTerms, bill]);

  const who = actor.trim() || "Name not given";

  /** Keep Tab inside an open drawer; Esc (handled globally) closes it. */
  function trapTab(e: React.KeyboardEvent<HTMLElement>) {
    if (e.key !== "Tab") return;
    const focusable = e.currentTarget.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
    );
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function say(message: string | null, problem: string | null = null) {
    setNotice(message);
    setError(problem);
  }

  /** Signed figures never change. Returns true and says so when the period is closed. */
  function closed(): boolean {
    if (isSigned) say(null, "This period is signed off. Reopen it in History to make a new version.");
    return isSigned;
  }

  function act(
    action: string,
    oldValue: string,
    newValue: string,
    update?: (prev: FundWorkspaceFile) => FundWorkspaceFile,
    by = who,
  ) {
    return run(who, { who: by, action, oldValue, newValue, update });
  }

  const patchActive =
    (patch: (tv: TermsVersion) => TermsVersion) =>
    (prev: FundWorkspaceFile): FundWorkspaceFile => ({
      ...prev,
      termsVersions: prev.termsVersions.map((tv) => (tv.version === prev.activeTermsVersion ? patch(tv) : tv)),
    });

  /** Changing a term withdraws its confirmation. */
  function updateTerm(patch: Partial<FeeTermSheetInput>, key?: TermKey) {
    if (closed()) return;
    edit(
      patchActive((tv) => {
        const next = { ...tv.terms, ...patch };
        next.period_label = periodLabel(next.period_start, next.period_end);
        return {
          ...tv,
          terms: next,
          sources: key ? { ...tv.sources, [key]: { ...(tv.sources[key] ?? NO_SOURCE), confirmed: false } } : tv.sources,
        };
      }),
    );
  }

  function updateSource(key: TermKey, patch: Partial<TermSourceRef>) {
    if (closed()) return;
    if (patch.confirmed && !actor.trim()) {
      say(null, "Enter your name before confirming a term. Anonymous confirmation is not recorded.");
      return;
    }
    edit(
      patchActive((tv) => {
        const next: TermSourceRef = { ...(tv.sources[key] ?? NO_SOURCE), confirmed: false, ...patch };
        delete next.confirmedBy;
        delete next.confirmedAt;
        if (next.confirmed) Object.assign(next, { confirmedBy: who, confirmedAt: new Date().toISOString() });
        return { ...tv, sources: { ...tv.sources, [key]: next } };
      }),
    );
  }

  function confirmAllTerms() {
    if (closed()) return;
    if (!actor.trim()) return say(null, "Enter your name before confirming terms. Anonymous confirmation is not recorded.");
    const keys = requiredTermKeys(terms.terms);
    const missing = keys.filter((k) => {
      const src = terms.sources[k] ?? NO_SOURCE;
      return !src.document.trim() || !src.page.trim();
    });
    if (missing.length > 0) {
      return say(null, `Cannot confirm all: ${missing.map((k) => TERM_LABELS[k].toLowerCase()).join(", ")} still need a document and page.`);
    }
    const at = new Date().toISOString();
    edit(patchActive((tv) => ({
      ...tv,
      sources: Object.fromEntries(keys.map((k) => [k, { ...(tv.sources[k] ?? NO_SOURCE), confirmed: true, confirmedBy: actor.trim(), confirmedAt: at }])),
    })));
    say(`Confirmed ${keys.length} term(s) as ${actor.trim()} (name as typed, not proven).`);
  }

  function updateFacts(patch: Partial<PeriodFacts>) {
    if (closed()) return;
    edit(
      patchActive((tv) => {
        const agreementNeedsReconfirm =
          patch.agreementChanged !== undefined &&
          (patch.agreementChanged === "YES" || patch.agreementChanged === "NOT_SURE") &&
          patch.agreementChanged !== tv.facts.agreementChanged;
        const nextSources = agreementNeedsReconfirm
          ? Object.fromEntries(
              Object.entries(tv.sources).map(([k, s]) => [
                k,
                { document: s.document, page: s.page, confirmed: false },
              ]),
            )
          : tv.sources;
        return { ...tv, sources: nextSources, facts: { ...tv.facts, ...patch } };
      }),
    );
  }

  function answerOffset(answer: OffsetAnswer) {
    if (closed()) return;
    edit(
      patchActive((tv) => ({
        ...tv,
        facts: { ...tv.facts, offsetAnswer: answer },
        sources: { ...tv.sources, offset_rule: { ...(tv.sources.offset_rule ?? NO_SOURCE), confirmed: false } },
      })),
    );
  }

  async function importFacts(patch: Partial<PeriodFacts>, what: string) {
    if (closed()) return;
    const old = patch.investments
      ? `${terms.facts.investments.length} investment(s)`
      : `${terms.facts.companyFees.length} amount(s)`;
    await act("LOAD_LIST", old, what, patchActive((tv) => ({ ...tv, facts: { ...tv.facts, ...patch } })));
    say(`Loaded ${what}.`);
  }

  async function loadInvestors(res: ReturnType<typeof parseInvestorsCsv>, from: string) {
    if (closed()) return;
    if (!res.ok) return say(null, res.error.message);
    await act(
      "LOAD_INVESTORS",
      `${terms.terms.partners?.length ?? 0} investors`,
      `${res.items.length} investors from ${from}`,
      patchActive((tv) => ({ ...tv, terms: { ...tv.terms, partners: res.items } })),
    );
    say(`Loaded ${res.items.length} investor(s) from ${from}.`);
  }

  async function loadBill(res: Awaited<ReturnType<typeof readBillFile>>, fileName: string) {
    if (closed()) return;
    if (!res.ok) return say(null, res.error.message);
    const version = Math.max(0, ...ws.billVersions.map((b) => b.version)) + 1;
    // The whole notice is saved: unmodelled lines (expenses etc.) and the
    // header/supplemental block go into the fund file with the bill.
    const next: BillVersion = billVersionFromLoad({
      version,
      savedAt: new Date().toISOString(),
      savedBy: who,
      fileName,
      totalReported: res.totalCents ?? "0.00",
      termsVersion: ws.activeTermsVersion,
      items: res.items,
      noticeMeta: res.ilpa,
    });
    const notChecked = next.notChecked ?? [];
    await act(
      "LOAD_BILL",
      ws.activeBillVersion ? `v${ws.activeBillVersion}` : "none",
      `v${version} (${fileName}, ${res.items.length} lines checked, total ${next.totalReported}` +
        (notChecked.length
          ? `; present, not checked, saved with the bill: ${notChecked
              .map((l) => `${l.type} ${l.amount} (row ${l.row})`)
              .join("; ")}`
          : "") +
        ")",
      (prev) => ({ ...prev, activeBillVersion: version, billVersions: [...prev.billVersions, next] }),
    );
    say(
      `Loaded bill v${version}: ${res.items.length} line(s) checked, total ${fmt(next.totalReported)}.` +
        (notChecked.length
          ? ` Present, not checked (saved with the bill, not in the checked total): ${notChecked.map((l) => `${l.type} ${l.amount} (row ${l.row})`).join("; ")}.`
          : ""),
    );
    setView("results");
  }

  async function handleStartNextPeriod() {
    if (!isSigned || !chainOk) return;
    setError(null);
    try {
      const { nextWs, oldValue, newValue } = buildNextPeriod(ws, who);
      await act("START_NEXT_PERIOD", oldValue, newValue, () => nextWs);
      setSelectedId(null);
      setSelectedExpectedId(null);
      setHistoryTerms(null);
      setHistoryBill(null);
      setView("setup");
      say("Started the next period with unused credits carried forward. The signed period stays unchanged in History. Remember to save the file.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function newTermsVersion(action: string, message: (v: number) => string) {
    const version = Math.max(...ws.termsVersions.map((v) => v.version)) + 1;
    await act(action, `terms v${terms.version}, bill v${ws.activeBillVersion}`, `terms v${version}`, (prev) => {
      const from = prev.termsVersions.find((v) => v.version === prev.activeTermsVersion)!;
      return {
        ...prev,
        activeTermsVersion: version,
        ...(action === "REOPEN_PERIOD" ? { reopenedFromVersion: from.version } : {}),
        termsVersions: [
          ...prev.termsVersions,
          { ...structuredClone(from), version, savedAt: new Date().toISOString(), savedBy: who },
        ],
      };
    });
    say(message(version));
  }

  function mayDiscard(): boolean {
    return !unsaved || window.confirm("Changes since the last save will be lost. Continue?");
  }

  async function loadSample() {
    const hasWork =
      unsaved || ws.log.length > 0 || ws.billVersions.length > 0 ||
      (terms.terms.partners?.length ?? 0) > 0 || terms.terms.fund_name !== "Untitled Fund";
    if (hasWork && !window.confirm(
      `Load the invented sample fund? This replaces "${terms.terms.fund_name}" (${terms.terms.period_label}) on screen. ` +
      "Unsaved changes will be lost unless you save the fund file first. You can undo straight after.",
    )) return;
    const previous = { ws, logged: loggedWs, saved: savedWs, label: "Sample loaded." };
    replace(await record(sampleWorkspace(who), who, "LOAD_SAMPLE", terms.terms.fund_name, "Invented sample fund, terms v1, bill v1"));
    setUndoWs(previous);
    say("Loaded an invented sample fund. SAMPLE data — not a real bill.");
    setSelectedId(null);
    setView("results");
  }

  /** A genuinely blank fund: no sample terms, rates, dates, investors or bill. */
  async function newFund() {
    const hasWork =
      unsaved || hasUnloggedEdits || ws.log.length > 0 || ws.billVersions.length > 0 ||
      (terms.terms.partners?.length ?? 0) > 0 || terms.terms.fund_name !== "Untitled Fund";
    if (hasWork && !window.confirm(
      `Start a blank fund? This replaces "${terms.terms.fund_name}" (${terms.terms.period_label}) on screen. ` +
      "Unsaved changes will be lost unless you save the fund file first. You can undo straight after.",
    )) return;
    const previous = { ws, logged: loggedWs, saved: savedWs, label: "Blank fund started." };
    const blank = makeEmptyWorkspace();
    blank.termsVersions[0]!.savedBy = who;
    replace(
      await record(blank, who, "CREATE_BLANK_FUND", terms.terms.fund_name,
        "Blank fund file: no terms, rates, dates, investors or bill entered"),
    );
    setUndoWs(previous);
    setSelectedId(null);
    setHistoryTerms(null);
    setHistoryBill(null);
    setView("setup");
    say("Started a blank fund. Nothing is pre-filled: enter the terms from your documents.");
  }

  async function saveTieOut(input: TieOutInput) {
    if (closed()) return;
    if (!actor.trim()) return say(null, "Enter your name on the left before saving a tie-out. Anonymous evidence is not recorded.");
    const prior = latestTieOut(ws, ws.activeTermsVersion);
    // Summary first so the history entry carries it; the update rebuilds
    // the same record (same version and figures) on the logged state.
    const summary = tieOutSummary(makeTieOutRecord(ws, who, ws.activeTermsVersion, input));
    await act(
      "SAVE_TIE_OUT",
      prior ? tieOutSummary(prior) : "no tie-out saved",
      summary,
      (prev) => {
        const rec = makeTieOutRecord(prev, who, prev.activeTermsVersion, input);
        return { ...prev, tieOuts: [...(prev.tieOuts ?? []), rec] };
      },
    );
    say(`Saved ${summary} to the fund file. Save the fund file to keep it. ${GP_ONLY_CAVEAT}.`);
  }

  async function saveFile() {
    const file = await act("SAVE_FILE", "", "Saved to a file");
    downloadWorkspaceFile(file);
    markSaved(file);
    say("Saved. Keep the file: the session autosave in this tab is cleared when the tab closes.");
  }

  async function openFile(file: File) {
    if (!mayDiscard()) return;
    try {
      const tooLarge = importFileSizeError(file.size);
      if (tooLarge) throw new Error(tooLarge);
      const { ws: opened, check, upgraded } = await openFundFile(await file.text(), who);
      const divergence = ws.log.length > 0 && opened.log.length > 0 ? findHistoryDivergence(ws.log, opened.log) : null;
      replace(opened);
      if (!check.ok) say(null);
      else if (divergence?.diverged) say(`Opened ${file.name}. Note: ${divergence.message}`);
      else if (!upgraded) say(`Opened ${file.name}. ${check.message}`);
      else {
        say(
          `Opened ${file.name} from an earlier version. Its terms, investors and bills were kept. Confirm each term again. Earlier decisions and sign-offs do not count. Keep the old file as your record of them.`,
        );
        setView("setup");
      }
      setSelectedId(null);
      setHistoryTerms(null);
      setHistoryBill(null);
    } catch (err) {
      say(null, err instanceof Error ? err.message : String(err));
    }
  }

  async function decide(item: NoticeVerificationItem, action: DecisionAction) {
    if (closed()) return;
    if (!actor.trim()) return say(null, "Enter your name on the left before recording a decision.");
    const note = decisionNote.trim();
    await act(
      "RECORD_DECISION",
      `${item.itemId}: ${currentDecision(ws, item)?.action ?? "none"}`,
      `${item.itemId}: ${action}${note ? ` (${note})` : ""}`,
      (prev) => ({
        ...prev,
        decisions: {
          ...prev.decisions,
          [decisionKey(prev.activeTermsVersion, prev.activeBillVersion, item.itemId)]: {
            itemId: item.itemId,
            action,
            note,
            decidedBy: who,
            decidedAt: new Date().toISOString(),
            termsVersion: prev.activeTermsVersion,
            billVersion: prev.activeBillVersion,
            reported: item.reportedAmount,
            expected: item.expectedAmount,
          },
        },
      }),
    );
    setDecisionNote("");
    say(`${DECISION_LABELS[action]}: ${item.partnerId}.`);
  }

  async function approve(item: NoticeVerificationItem) {
    if (closed()) return;
    const second = secondActor.trim();
    const decision = currentDecision(ws, item);
    if (!decision) return say(null, "Record a decision first.");
    if (!second || [decision.decidedBy, who].some((n) => n.toLowerCase() === second.toLowerCase())) {
      return say(null, "The second person's name must differ from the first.");
    }
    await act(
      "SECOND_PERSON_APPROVAL",
      `${item.itemId}: awaiting approval`,
      `${item.itemId}: approved by ${second} (name typed, not proven)`,
      (prev) => ({
        ...prev,
        decisions: {
          ...prev.decisions,
          [decisionKey(prev.activeTermsVersion, prev.activeBillVersion, item.itemId)]: {
            ...decision,
            secondApprover: second,
            secondApprovedAt: new Date().toISOString(),
          },
        },
      }),
      second,
    );
    say(`Approval recorded for ${second}. The name was typed, not proven.`);
  }

  async function signOff() {
    if (closed()) return;
    if (!actor.trim()) return say(null, "Enter your name on the left before signing off.");
    if (blocker) return say(null, blocker);
    await act(
      "SIGN_OFF_PERIOD",
      "open",
      `signed off by ${who} (name typed, not proven): terms v${ws.activeTermsVersion}, bill v${ws.activeBillVersion}`,
      (prev) => ({
        ...prev,
        signOffs: [
          ...prev.signOffs,
          {
            version: prev.signOffs.length + 1,
            signedBy: who,
            signedAt: new Date().toISOString(),
            termsVersion: prev.activeTermsVersion,
            billVersion: prev.activeBillVersion,
          },
        ],
      }),
    );
    say("Period signed off. The name was typed, not proven.");
  }

  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(adminMessage);
      setCopyStatus("Copied.");
    } catch {
      setCopyStatus("Could not copy. Select the text and copy it by hand.");
    }
  }

  function termInput(key: TermKey) {
    if (key === "offset_rule") {
      return (
        <>
          <Field label="Does the agreement reduce the fee by income from portfolio companies?">
            <select value={terms.facts.offsetAnswer} disabled={isSigned} onChange={(e) => answerOffset(e.target.value as OffsetAnswer)}>
              <option value="">Choose</option>
              <option value="YES">Yes</option>
              <option value="NO">No</option>
              <option value="NOT_SURE">Not sure</option>
            </select>
          </Field>
          {terms.facts.offsetAnswer === "YES" && (
            <PercentInput
              label="Share credited to investors"
              value={String(terms.terms.offset_percentage ?? "")}
              bounds={OFFSET_BOUNDS}
              disabled={isSigned}
              hint="80 means 80% of portfolio-company income is credited."
              onCommit={(decimal) => updateTerm({ offset_percentage: decimal }, key)}
            />
          )}
        </>
      );
    }
    const value = String(terms.terms[key] ?? "");
    const options = TERM_OPTIONS[key];
    const isDate = key === "period_start" || key === "period_end" || key === "step_down_date";
    const isRate = key === "annual_fee_rate_pre" || key === "annual_fee_rate_post";
    const change = (v: string) =>
      updateTerm({ [key]: key === "step_down_date" && !v ? null : v } as Partial<FeeTermSheetInput>, key);
    if (isRate) {
      return (
        <PercentInput
          label={TERM_LABELS[key]}
          value={value}
          bounds={{ ...RATE_BOUNDS, label: TERM_LABELS[key] }}
          disabled={isSigned}
          hint="2 means 2% a year."
          onCommit={change}
        />
      );
    }
    return (
      <Field label={TERM_LABELS[key]}>
        {options ? (
          <select value={value} disabled={isSigned} onChange={(e) => change(e.target.value)}>
            {Object.entries(options).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        ) : (
          <input type={isDate ? "date" : "text"} value={value} disabled={isSigned} onChange={(e) => change(e.target.value)} />
        )}
      </Field>
    );
  }

  const isSample = terms.terms.fund_id === SAMPLE_TERMS.fund_id;
  async function dropBill(file: File) {
    const savedMap = adminName.trim() ? findColumnMap(localSettings.adminColumnMaps, adminName) : null;
    await loadBill(
      await readBillFile(file, (text) => (savedMap ? applyColumnMapToCsv(text, savedMap) : text)),
      file.name,
    );
  }

  const nav: [View, string, string | null][] = [
    ["queue", "Close queue", openLines > 0 ? String(openLines) : null],
    ["home", "Start", null],
    ["setup", "Fund setup", stops.length > 0 ? String(review.problems.length + unconfirmed.length) : null],
    ["bill", "Load bill", bill ? `v${bill.version}` : null],
    ["results", "Results & decisions", openLines > 0 ? String(openLines) : null],
    ["tieout", "Tie out fund total", null],
    ["history", "History", ws.log.length > 0 ? String(ws.log.length) : null],
    ["overview", "Overview", null],
  ];
  const panelProps = {
    terms: terms.terms,
    facts: terms.facts,
    disabled: isSigned,
    fmt,
    onChange: updateFacts,
    onImport: (patch: Partial<PeriodFacts>, what: string) => void importFacts(patch, what),
    onError: (m: string | null) => say(null, m),
  };
  const inspectedTerms = ws.termsVersions.find((v) => v.version === (historyTerms ?? ws.activeTermsVersion));
  const inspectedBill = ws.billVersions.find((v) => v.version === (historyBill ?? ws.activeBillVersion));

  return (
    <>
    <div className="shell">
      <aside className="rail">
        <div className="brand">
          <ScrutraLogo />
        </div>
        <div className="fund-card">
          <div className="lab">Active fund</div>
          <strong>{terms.terms.fund_name}</strong>
          <div className="muted small">
            {terms.terms.period_label} · {cur} · Bill {ws.activeBillVersion ? `v${ws.activeBillVersion}` : "not loaded"}
            <br />Terms v{ws.activeTermsVersion}
            {ws.approvalLimitUsd ? ` · Materiality ${fmt(ws.approvalLimitUsd)}` : " · Approval limit not set"}
          </div>
          {isSample && <span className="sample-pill">SAMPLE DATA</span>}
        </div>
        <div className="nav-heading">WORKSPACE</div>
        <nav className="nav" aria-label="Main">
          {nav.map(([id, label, badge]) => (
            <button key={id} className="nav-item" aria-current={view === id ? "page" : undefined} onClick={() => setView(id)}>
              <span>{label}</span>
              {badge && <span className={`nav-badge ${id === "bill" || id === "history" ? "muted" : ""}`}>{badge}</span>}
            </button>
          ))}
        </nav>
        <div className="rail-meta">
          <Field label="Your name" hint="Saved on this computer. Typed names are recorded, not proven. Required to confirm, decide or sign off.">
            <input
              value={actor}
              onChange={(e) => {
                // Anything typed so far belongs to the previous name.
                void run(who);
                setActor(e.target.value);
              }}
            />
          </Field>
          <Field label="Theme">
            <select
              value={localSettings.theme}
              onChange={(e) => setLocalSettings((s) => ({ ...s, theme: e.target.value as ThemeId }))}
            >
              {Object.entries(THEME_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Row density">
            <select value={localSettings.rowHeight}
              onChange={(e) => setLocalSettings((st) => ({ ...st, rowHeight: Number(e.target.value) as 32 | 40 | 48 }))}>
              <option value={32}>Compact (32)</option>
              <option value={40}>Standard (40)</option>
              <option value={48}>Roomy (48)</option>
            </select>
          </Field>
          <div className="rail-facts">
            <div><strong>Identity:</strong> not verified</div>
            <div><strong>Data:</strong> documents never leave this computer</div>
            <div><strong>Autosave:</strong> session only, cleared on tab close</div>
            <div><strong>History check:</strong> {historyLabel}</div>
          </div>
        </div>
      </aside>

      <main
        className={`main${dragging ? " dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void dropBill(f);
        }}
      >
        <div className="topbar">
          <div>
            <div className="crumb"><span>{terms.terms.fund_name}</span><span>›</span><strong>{nav.find(([id]) => id === view)?.[1]}</strong>
              {isSample && <span className="sample-pill">SAMPLE DATA</span>}</div>
            <h1>{terms.terms.fund_name}</h1>
            <p className="muted small">
              {terms.terms.period_label} · Terms v{ws.activeTermsVersion} · Bill{" "}
              {ws.activeBillVersion ? `v${ws.activeBillVersion}` : "not loaded"} · {isSigned ? signedLabel : "Draft"}
              {unsaved ? " · Not saved" : ""}
            </p>
          </div>
          <div className="row">
            <button className="btn" onClick={() => void newFund()}>
              New fund (blank)
            </button>
            <button className="btn" onClick={() => void loadSample()}>
              Load sample
            </button>
            <button className="btn" onClick={() => setPaletteOpen(true)} aria-label="Open search">
              Search <span className="mono">⌘K</span>
            </button>
            <button className="btn" onClick={() => { delete document.body.dataset.print; window.print(); }}>
              Print record
            </button>
            <button className="btn" onClick={() => void saveFile()}>
              Save fund file
            </button>
            <FileButton label="Open fund file" accept=".json" onFile={(f) => void openFile(f)} />
          </div>
        </div>

        <div className="stack">
          {!chainOk && (
            <div className="banner err" role="alert">
              <strong>This file failed its history check.</strong> {ws.integrityFailure ?? chain.message} It cannot be signed off.
            </div>
          )}
          {secondWindowOpen && (
            <div className="banner warn" role="status">
              Another Scrutra window is open in this browser. Save carefully to avoid conflicting copies.
            </div>
          )}
          {workerBusy && (
            <div className="small muted" role="status">
              Checking calculations in background worker…
            </div>
          )}
          {error && (
            <div className="banner err" role="alert">
              {error}
            </div>
          )}
          {notice && (
            <div className="banner ok" role="status">
              {notice}
            </div>
          )}

          {isSample && view !== "home" && (
            <div className="sample-watermark" aria-label="Sample data">
              SAMPLE — invented fund, not a real bill
            </div>
          )}

          {view === "queue" && (() => {
            const centsAbs = (raw: string | null | undefined): bigint => {
              if (!raw) return 0n;
              const parsed = parseDecimal(raw);
              if (!parsed) return 0n;
              const c = ratToCents(parsed);
              return c < 0n ? -c : c;
            };
            const exceptions = report
              ? report.items.filter((i) => needsDecision(i)).sort((a, b) => {
                  const av = centsAbs(a.variance ?? a.reportedAmount);
                  const bv = centsAbs(b.variance ?? b.reportedAmount);
                  return bv > av ? 1 : bv < av ? -1 : 0;
                })
              : [];
            const uncheckedExceptions = exceptions.filter(
              (i) => i.variance === null || i.variance === undefined,
            );
            const atRiskCents = exceptions
              .filter((i) => i.variance !== null && i.variance !== undefined)
              .reduce((sum, i) => sum + centsAbs(i.variance), 0n);
            const uncheckedReportedCents = uncheckedExceptions.reduce(
              (sum, i) => sum + centsAbs(i.reportedAmount),
              0n,
            );
            const totalLines = report?.items.length ?? 0;
            const resolved = report ? report.items.filter((i) => !needsDecision(i) || currentDecision(ws, i)).length : 0;
            const pct = totalLines ? Math.round((resolved / totalLines) * 100) : 0;
            const ringColour = pct < 40 ? "var(--over)" : pct < 70 ? "var(--jud)" : pct < 90 ? "var(--slate)" : "var(--ok)";
            const picked = exceptions.find((i) => i.itemId === queuePick) ?? exceptions[0] ?? null;
            const stage = isSigned ? 5 : report ? (openLines > 0 ? 4 : 5) : bill ? 3 : unconfirmed.length === 0 && (terms.terms.partners?.length ?? 0) > 0 ? 2 : 1;
            const stages = ["Intake", "Terms confirmed", "Checked", "Decisions", "Signed"];
            return (
              <>
                <div>
                  <h2 style={{ fontSize: 22 }}>{exceptions.length > 0 ? `${exceptions.length} exception(s) need you. Ask GP first.` : report ? "No open exceptions on this fund." : "Triage by money at risk, age and proof."}</h2>
                  <p className="lede">One fund, one period, from your own file — nothing here is invented. Multi-fund rows appear on Overview when you open several fund files.</p>
                </div>
                <div className="steps" aria-label="Close pipeline">
                  {stages.map((label, i) => (
                    <span key={label} className={`step ${i + 1 < stage ? "done" : i + 1 === stage ? "now" : ""}`}>
                      {i + 1 < stage ? "✓ " : ""}{label}
                    </span>
                  ))}
                </div>
                <Problems messages={stops} />
                <div className="kpi-grid">
                  <div className="kpi"><div className="kpi-label">Money at risk</div><div className="kpi-val">{report ? fmt(formatCents(atRiskCents)) : "Not known"}</div><div className="small muted">{uncheckedExceptions.length > 0 ? `${uncheckedExceptions.length} unchecked (${fmt(formatCents(uncheckedReportedCents))} reported) · ` : ""}{ws.approvalLimitUsd ? `Approval limit ${fmt(ws.approvalLimitUsd)}` : "Approval limit not set"}</div></div>
                  <div className="kpi"><div className="kpi-label">Fees checked (billed)</div><div className="kpi-val">{report ? fmt(report.totalReported) : "Not known"}</div><div className="small muted">{terms.terms.period_label} · {totalLines} line(s)</div></div>
                  <div className="kpi"><div className="kpi-label">Exceptions open</div><div className="kpi-val">{openLines}</div><div className="small muted">{exceptions.filter((i) => i.causeCode).length} cause proven · {exceptions.filter((i) => !i.causeCode).length} cause not identified</div></div>
                  <div className="kpi" style={{ textAlign: "center" }}>
                    <div className="ring" style={{ background: `conic-gradient(${ringColour} ${pct}%, var(--rule) 0)` }}><div>{pct}%</div></div>
                    <div className="kpi-label" style={{ marginTop: 8 }}>Close completion · {resolved}/{totalLines || 0}</div>
                  </div>
                </div>
                {!report ? (
                  <section className="card stack">
                    <h2>No verdict yet — unknown means no number</h2>
                    <p className="muted">Confirm the terms with sources, load the bill, and exceptions will queue here sorted by money at risk.</p>
                    <div className="row">
                      <button className="btn primary" onClick={() => setView("setup")}>Fund setup</button>
                      <button className="btn" onClick={() => void loadSample()}>See sample verdict</button>
                      <button className="btn" onClick={() => setView("bill")}>Load a bill</button>
                    </div>
                  </section>
                ) : (
                  <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.9fr) minmax(280px,1fr)" }}>
                    <section className="card">
                      <h2>Exceptions queue</h2>
                      <p className="small muted">Sorted by money at risk. Filtered subtotals are labelled; fund totals never silently change.</p>
                      {exceptions.length === 0 ? <p className="muted" style={{ marginTop: 10 }}>Arithmetic matches entered terms — GP-only facts not verified.</p> : (
                        <div className="table-wrap"><table>
                          <thead><tr><th>Investor / cause</th><th className="num">Variance</th><th>Proof</th><th>Decision</th></tr></thead>
                          <tbody>{exceptions.map((i) => (
                            <tr key={i.itemId} onClick={() => setQueuePick(i.itemId)} style={{ cursor: "pointer" }}>
                              <td><strong>{i.partnerId}</strong><div className="small muted">{i.plainCause ?? "Cause not identified."}</div></td>
                              <td className="num"><strong>{fmt(i.variance)}</strong></td>
                              <td>{i.causeCode ? <span className="tag ok">Tier 1 · cause proven</span> : <span className="tag jud">Cause not identified</span>}</td>
                              <td className="small">{currentDecision(ws, i) ? DECISION_LABELS[currentDecision(ws, i)!.action] : "Needed"}</td>
                            </tr>))}
                          </tbody></table></div>
                      )}
                    </section>
                    <aside className="card stack" aria-label="Evidence room">
                      <div><div className="kpi-label">Evidence room</div>
                      <h2>{picked ? picked.partnerId : terms.terms.fund_name}</h2>
                      {picked ? <p className="small">Billed {fmt(picked.reportedAmount)} · Correct {fmt(picked.expectedAmount)} · Variance {fmt(picked.variance)}. {picked.plainCause ?? "Cause not identified — do not name a cause."}</p>
                        : <p className="small muted">No exception selected.</p>}</div>
                      <div className="banner">Arithmetic checked. Facts only the GP knows — not verified.</div>
                      <button className="btn primary" disabled={!picked} onClick={() => { if (picked) { setSelectedId(picked.itemId); setView("results"); } }}>Ask GP first</button>
                      <button className="btn danger" disabled={!picked?.causeCode} onClick={() => { if (picked) { setSelectedId(picked.itemId); setView("results"); } }}>
                        {picked?.causeCode ? "Review dispute (gated)" : "Raise dispute — locked"}
                      </button>
                      <p className="small muted">Dispute unlocks only where a cause is proven, with a second approver where required. Nothing is sent by Scrutra.</p>
                    </aside>
                  </div>
                )}
              </>
            );
          })()}

          {view === "home" && (
            <section className="card stack hero">
              <p className="small muted">SAMPLE — invented fund. Nothing leaves this browser.</p>
              <h2>Your GP billed you. Was the number right?</h2>
              <div className="kpi-grid">
                <div className="kpi"><div className="kpi-label">Billed (sample)</div><div className="kpi-val">{fmt(SAMPLE_VERDICT.billed)}</div></div>
                <div className="kpi"><div className="kpi-label">Correct (sample)</div><div className="kpi-val">{fmt(SAMPLE_VERDICT.correct)}</div></div>
                <div className="kpi"><div className="kpi-label">Difference</div><div className="kpi-val">{fmt(SAMPLE_VERDICT.difference)}</div></div>
              </div>
              <p className="muted">
                Proven cause: step-down ignored. Changing only that rule recalculates to the billed amount exactly.
                Drop your own ILPA notice or bill anywhere on this page — it is read locally, never uploaded.
              </p>
              <div className="banner">Arithmetic matches entered terms — GP-only facts not verified. Undisclosed income, waivers and other investors' side letters cannot be verified from LP-visible inputs.</div>
              <div className="grid">
                <div className="step-box"><strong>01 · Confirm terms</strong><div className="small muted">Rate, basis, step-down, offset — each with document and page. No source, no verdict.</div></div>
                <div className="step-box"><strong>02 · Load notice</strong><div className="small muted">CSV, Excel or ILPA template. Rows must add to the stated total.</div></div>
                <div className="step-box"><strong>03 · Decide defensibly</strong><div className="small muted">Ask GP first. Dispute only where proof is Tier 1, with a second approver.</div></div>
              </div>
              <p className="small muted">Personal portfolio project, not for sale. Not advice, not an audit, no assurance. Not affiliated with any GP, administrator, auditor, ILPA or SEC.</p>
              <div className="row">
                <button className="btn primary" onClick={() => void newFund()}>Start with a blank fund</button>
                <button className="btn" onClick={() => void loadSample()}>See sample verdict</button>
                <button className="btn" onClick={() => setView("bill")}>Load a bill</button>
              </div>
              <p className="small muted">Drag and drop a .csv, .xlsx or .xls bill onto this page to check it.</p>
            </section>
          )}

          {view === "overview" && (
            <>
              <div>
                <h2 style={{ fontSize: 22 }}>{isSigned ? "Signed. Read-only until reopened as a new version." : openLines > 0 ? `${openLines} decision(s) from sign-off.` : report ? "Ready to sign off, if the blockers below are clear." : "Status, blockers and the next action."}</h2>
                <p className="lede">Single-fund status — nothing else competing for attention.</p>
              </div>
              <div className="steps" aria-label="Close pipeline">
                {["Intake", "Terms", "Checked", openLines > 0 ? `Decisions · ${openLines} open` : "Decisions", "Sign-off"].map((label, i) => {
                  const stage = isSigned ? 5 : report ? (openLines > 0 ? 4 : 5) : bill ? 3 : 2;
                  return <span key={label} className={`step ${i + 1 < stage ? "done" : i + 1 === stage ? "now" : ""}`}>{i + 1 < stage ? "✓ " : ""}{label}</span>;
                })}
              </div>
              <section className="card stack" aria-label="Blockers to sign-off">
                <h2>Blockers to sign-off</h2>
                <ul className="problem-list">
                  <li>{unconfirmed.length === 0 ? "✓" : "✗"} Terms confirmed with sources{unconfirmed.length ? ` — ${unconfirmed.length} unconfirmed` : ""}</li>
                  <li>{bill ? "✓" : "✗"} Bill total reconciled{bill ? ` — v${bill.version}` : " — no bill loaded"}</li>
                  <li>{chainOk ? "✓" : "✗"} Integrity chain — {historyLabel}</li>
                  <li>{ws.approvalLimitUsd ? "✓" : "✗"} Approval limit{ws.approvalLimitUsd ? ` — second approver above ${fmt(ws.approvalLimitUsd)}` : " — not set"}</li>
                  <li>{openLines === 0 && report ? "✓" : "✗"} Decisions{openLines ? ` — ${openLines} open` : report ? " — all recorded" : " — no report yet"}</li>
                </ul>
                {blocker && !isSigned && <div className="banner warn">Sign-off blocked: {blocker}</div>}
                <div className="row">
                  <button className="btn primary" onClick={() => setView(openLines > 0 ? "results" : report ? "results" : "setup")}>
                    {openLines > 0 ? "Resolve open decision" : report ? "Review results" : "Go to fund setup"}
                  </button>
                </div>
              </section>
              <div className="kpi-grid">
                {(
                  [
                    ["Billed total", report && fmt(report.totalReported)],
                    ["Expected total", report && fmt(report.totalExpected)],
                    ["Difference", report && fmt(report.totalMaterialVariance)],
                    ["Status", isSigned ? signedLabel : report && REPORT_STATUS[report.status].label],
                  ] as const
                ).map(([label, value]) => (
                  <div className="kpi" key={label}>
                    <div className="kpi-label">{label}</div>
                    <div className="kpi-val">{value ?? "Not known"}</div>
                  </div>
                ))}
              </div>
              <Problems messages={stops} />
              <div className="card">
                <h2>How it works</h2>
                <ol className="problem-list muted" style={{ marginBottom: 12 }}>
                  <li>Enter the terms, investors and investments, each with its document and page.</li>
                  <li>Load the administrator's bill.</li>
                  <li>Open any line to see how the figure was worked out.</li>
                  <li>Record a decision on every line that does not match, then sign off and save the file.</li>
                </ol>
                <div className="row">
                  <button className="btn primary" onClick={() => setView("setup")}>
                    Go to fund setup
                  </button>
                  <button className="btn" onClick={() => setView("results")}>
                    View results
                  </button>
                </div>
              </div>
              <section className="card stack">
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <h2>Multi-fund overview</h2>
                  <label className="btn">
                    Add fund files to compare
                    <input
                      type="file"
                      accept=".json,application/json"
                      multiple
                      style={{ display: "none" }}
                      onChange={async (e) => {
                        const files = Array.from(e.target.files ?? []);
                        e.target.value = "";
                        if (files.length === 0) return;
                        const rows: FundSummaryRow[] = [];
                        for (const f of files) {
                          try {
                            const tooLarge = importFileSizeError(f.size);
                            if (tooLarge) throw new Error(tooLarge);
                            const { ws: opened } = await openFundFile(await f.text(), who);
                            rows.push(summarizeFundWorkspace(opened));
                          } catch (err) {
                            say(null, `${f.name}: ${err instanceof Error ? err.message : String(err)}`);
                          }
                        }
                        if (rows.length > 0) {
                          setMultiFunds(rows);
                          say(`Summarized ${rows.length} fund file(s) locally.`);
                        }
                      }}
                    />
                  </label>
                </div>
                {multiFunds.length === 0 ? (
                  <p className="small muted">Select two or more saved fund files to review their status side by side.</p>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Fund</th>
                          <th>Period</th>
                          <th>Status</th>
                          <th className="num">Investors</th>
                          <th className="num">Billed</th>
                          <th className="num">Expected</th>
                          <th className="num">Difference</th>
                        </tr>
                      </thead>
                      <tbody>
                        {multiFunds.map((f) => (
                          <tr key={`${f.fundId}-${f.periodLabel}`}>
                            <td>
                              {f.fundName} <span className="mono small muted">{f.fundId}</span>
                            </td>
                            <td>{f.periodLabel}</td>
                            <td>{f.status}</td>
                            <td className="num">{f.investorCount}</td>
                            <td className="num">{f.billed ?? "—"}</td>
                            <td className="num">{f.expected ?? "—"}</td>
                            <td className="num">{f.difference ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {view === "setup" && (
            <>
              <Problems messages={stops} />
              <section className="card">
                <div className="steps" style={{ marginBottom: 14 }} aria-label="Setup progress">
                  <span className="step now">1 Terms</span><span className="step">2 Investors</span>
                  <span className="step">3 Period facts</span>
                  <span className={`step ${stops.length ? "" : "done"}`}>4 Review problems{stops.length ? ` (${stops.length})` : ""}</span>
                </div>
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
                  <h2>Fund terms</h2>
                  <button className="btn" disabled={isSigned || !actor.trim()} onClick={confirmAllTerms}>
                    Confirm all with sources{actor.trim() ? ` as ${actor.trim()}` : " (enter your name first)"}
                  </button>
                  <button
                    className="btn"
                    disabled={isSigned}
                    onClick={() =>
                      void newTermsVersion("NEW_TERMS_VERSION", (v) => `Now editing terms v${v}. Earlier versions stay in History.`)
                    }
                  >
                    Start new version
                  </button>
                </div>
                <div className="term-grid">
                  <div className="term-card">
                    <Field label="Fund ID">
                      <input value={terms.terms.fund_id} disabled={isSigned} onChange={(e) => updateTerm({ fund_id: e.target.value })} />
                    </Field>
                    <Field label="Fund name">
                      <input value={terms.terms.fund_name} disabled={isSigned} onChange={(e) => updateTerm({ fund_name: e.target.value })} />
                    </Field>
                    <Field
                      label={`Second person needed above (${cur})`}
                      hint={
                        approvalLimitCents(ws) === null
                          ? "Not set. Enter your firm's own limit. 0 means every difference."
                          : `Differences above ${fmt(ws.approvalLimitUsd)} need two people.`
                      }
                    >
                      <input
                        value={ws.approvalLimitUsd}
                        disabled={isSigned}
                        onChange={(e) => {
                          const approvalLimitUsd = e.target.value;
                          edit((prev) => ({ ...prev, approvalLimitUsd }));
                        }}
                      />
                    </Field>
                    <Field label="Fee line on the bill is shown">
                      <select
                        value={terms.terms.fee_line_basis ?? ""}
                        disabled={isSigned}
                        onChange={(e) =>
                          updateTerm({ fee_line_basis: (e.target.value || null) as FeeTermSheetInput["fee_line_basis"] })
                        }
                      >
                        <option value="">Not stated</option>
                        <option value="NET">After the offset credit</option>
                        <option value="GROSS">Before the offset credit</option>
                      </select>
                    </Field>
                  </div>

                  {requiredTermKeys(terms.terms).map((key) => {
                    const src = terms.sources[key] ?? NO_SOURCE;
                    return (
                      <div className={`term-card ${src.confirmed ? "" : "unconfirmed"}`} key={key}>
                        {termInput(key)}
                        <div className="doc-row">
                          <Field label="Source document">
                            <input
                              placeholder="Fund agreement"
                              value={src.document}
                              disabled={isSigned}
                              onChange={(e) => updateSource(key, { document: e.target.value })}
                            />
                          </Field>
                          <Field label="Page">
                            <input value={src.page} disabled={isSigned} onChange={(e) => updateSource(key, { page: e.target.value })} />
                          </Field>
                        </div>
                        <label className="confirm-check">
                          <input
                            type="checkbox"
                            aria-label={`Confirm ${TERM_LABELS[key].toLowerCase()}`}
                            checked={src.confirmed}
                            disabled={isSigned || !src.document.trim() || !src.page.trim() || !actor.trim()}
                            onChange={(e) => updateSource(key, { confirmed: e.target.checked })}
                          />
                          <span>
                            {src.confirmed
                              ? src.confirmedBy
                                ? `Confirmed by ${src.confirmedBy} (as typed)`
                                : "Confirmed, name not recorded — uncheck and reconfirm with your name"
                              : actor.trim()
                                ? `I checked this against the document (${actor.trim()})`
                                : "Enter your name to confirm"}
                          </span>
                        </label>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="card stack">
                <div>
                  <h2>Investors</h2>
                  <p className="muted small">
                    Discounts: write <span className="mono">10%</span> for 10% (bare 10 is refused, never 1000%), or the decimal 0.10. Needs <span className="mono">partner_id, commitment_usd</span>. May include{" "}
                    <span className="mono">
                      partner_name, is_gp, fee_exempt, fee_discount_pct, fee_rate_override, excused_deal_ids, prior_offset_carryforward
                    </span>
                    .
                  </p>
                </div>
                <div className="row">
                  <FileButton
                    label="Upload investors (.csv, .xlsx or .xls)"
                    accept={TABLE_FILES}
                    disabled={isSigned}
                    onFile={(f) => void readTableFile(f, parseInvestorsCsv).then((r) => loadInvestors(r, f.name))}
                  />
                  <button
                    className="btn"
                    disabled={isSigned || !investorText.trim()}
                    onClick={() => void loadInvestors(parseInvestorsCsv(investorText), "pasted rows")}
                  >
                    Load pasted rows
                  </button>
                </div>
                <Field label="Or paste rows">
                  <textarea
                    placeholder={"partner_id,partner_name,commitment_usd\nLP-02,Harbor State Pension,100000000.00"}
                    value={investorText}
                    onChange={(e) => setInvestorText(e.target.value)}
                  />
                </Field>
                {(terms.terms.partners?.length ?? 0) > 0 && (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Investor</th>
                          <th>Name</th>
                          <th className="num">Commitment</th>
                          <th className="num">Discount</th>
                          <th>Pays fee</th>
                        </tr>
                      </thead>
                      <tbody>
                        {terms.terms.partners!.map((p) => (
                          <tr key={p.partner_id}>
                            <td className="mono">{p.partner_id}</td>
                            <td>{p.partner_name ?? ""}</td>
                            <td className="num">{fmt(String(p.commitment_usd))}</td>
                            <td className="num" style={{ minWidth: 150 }}>
                              <PercentInput label={`Discount ${p.partner_id}`} value={String(p.fee_discount_pct ?? "0")}
                                bounds={DISCOUNT_BOUNDS} disabled={isSigned}
                                onCommit={(decimal) => edit(patchActive((tv) => ({ ...tv, terms: { ...tv.terms,
                                  partners: (tv.terms.partners ?? []).map((x) => x.partner_id === p.partner_id ? { ...x, fee_discount_pct: decimal } : x) } })))} />
                            </td>
                            <td>{p.is_gp || p.fee_exempt ? "No" : "Yes"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <PeriodQuestionsPanel {...panelProps} />
            <InvestmentsPanel {...panelProps} />
              {terms.facts.offsetAnswer === "YES" && <CompanyIncomePanel {...panelProps} />}
            </>
          )}

          {view === "bill" && (
            <section className="card stack">
              <h2>Load the notice. Reconcile before checking.</h2>
              <div className="drop" aria-label="Drop notice here">
                <strong>Drop notice here</strong>
                <div className="small muted">.csv · .xlsx · .xls · ILPA template · drag anywhere on this page. Present-not-checked lines are listed and excluded, never silently treated as checked.</div>
              </div>
              <p className="muted small">
                An ILPA Capital Call &amp; Distribution notice (.xlsx) is read as it stands. Otherwise needs{" "}
                <span className="mono">partner_id, reported_amount</span>. May include{" "}
                <span className="mono">item_id, partner_name, category, deal_id, description</span>. If there is a TOTAL row, the
                file is refused unless the lines add up to it.
              </p>
              <div className="row">
                <Field label="Administrator (for saved column map)">
                  <input
                    placeholder="e.g. Harbor Admin"
                    value={adminName}
                    onChange={(e) => {
                      const name = e.target.value;
                      setAdminName(name);
                      const saved = findColumnMap(localSettings.adminColumnMaps, name);
                      if (saved) {
                        setMapSpec(
                          Object.entries(saved.columns)
                            .map(([from, to]) => `${from}=${to}`)
                            .join(", "),
                        );
                      }
                    }}
                  />
                </Field>
                <Field label="Column map (optional, from=to)">
                  <input
                    placeholder="LP=partner_id, Fee=reported_amount"
                    value={mapSpec}
                    onChange={(e) => setMapSpec(e.target.value)}
                  />
                </Field>
                <button
                  className="btn"
                  disabled={!adminName.trim() || !mapSpec.trim()}
                  onClick={() => {
                    const columns: Record<string, string> = {};
                    for (const pair of mapSpec.split(",")) {
                      const [from, to] = pair.split("=").map((s) => s.trim());
                      if (from && to) columns[from] = to;
                    }
                    if (Object.keys(columns).length === 0) return say(null, "Enter at least one from=to mapping.");
                    setLocalSettings((s) => ({
                      ...s,
                      adminColumnMaps: upsertColumnMap(s.adminColumnMaps, adminName, columns),
                    }));
                    say(`Saved column mapping for ${adminName.trim()}.`);
                  }}
                >
                  Save mapping
                </button>
              </div>
              <div className="row">
                <FileButton
                  primary
                  label="Upload bill (.csv, .xlsx or .xls)"
                  accept={TABLE_FILES}
                  disabled={isSigned}
                  onFile={(f) => {
                    const savedMap = adminName.trim() ? findColumnMap(localSettings.adminColumnMaps, adminName) : null;
                    void readBillFile(f, (text) =>
                      savedMap ? applyColumnMapToCsv(text, savedMap) : text,
                    ).then((r) => loadBill(r, f.name));
                  }}
                />
                <button
                  className="btn"
                  disabled={isSigned || !billText.trim()}
                  onClick={() => {
                    const savedMap = adminName.trim() ? findColumnMap(localSettings.adminColumnMaps, adminName) : null;
                    void loadBill(parseBillCsv(savedMap ? applyColumnMapToCsv(billText, savedMap) : billText), "pasted rows");
                  }}
                >
                  Load pasted rows
                </button>
              </div>
              <Field label="Or paste rows">
                <textarea
                  placeholder={
                    "item_id,partner_id,category,reported_amount,description\nL-1,LP-02,MANAGEMENT_FEE,504109.59,Q3 2026 fee\nTOTAL,TOTAL,MANAGEMENT_FEE,504109.59,"
                  }
                  value={billText}
                  onChange={(e) => setBillText(e.target.value)}
                />
              </Field>
              {bill && (
                <>
                  <p className="small muted">
                    Loaded: v{bill.version} ({bill.fileName}), {bill.items.length} line(s) checked, total {fmt(bill.totalReported)}
                  </p>
                  {(bill.notChecked?.length ?? 0) > 0 && (
                    <div className="banner warn" role="status">
                      Present on the notice, not checked (saved with the bill, not in the checked total):{" "}
                      {bill.notChecked!.map((l) => `${l.type} ${l.amount} — ${l.description} (row ${l.row})`).join("; ")}.
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {view === "results" && (
            <>
              {isSigned && bill && !report && (
                <section className="card stack">
                  <div>
                    <h2>Signed bill and decisions, as recorded</h2>
                    <p className="small muted">
                      {chainOk ? "The sign-off still stands. " : `${signedLabel}. `}
                      This period cannot be recalculated, because some answers below are missing. To start the next
                      period, reopen this one in History, answer them and sign off again.
                    </p>
                  </div>
                  <SignedLines
                    lines={signedLines(ws, bill)}
                    fmt={fmt}
                    categoryLabel={(c) => c.charAt(0) + c.slice(1).replace(/_/g, " ").toLowerCase()}
                    decisionLabel={(a) => DECISION_LABELS[a as DecisionAction] ?? a}
                  />
                </section>
              )}
              <Problems messages={stops} />
              {!bill && <div className="banner">No bill is loaded yet.</div>}
              {bill && (bill.notChecked?.length ?? 0) > 0 && (
                <div className="banner warn" role="status">
                  Present on the notice, not checked (saved with the bill, not in the checked total):{" "}
                  {bill.notChecked!.map((l) => `${l.type} ${l.amount} — ${l.description} (row ${l.row})`).join("; ")}.
                  {" "}{GP_ONLY_CAVEAT}.
                </div>
              )}
              {!report && review.expected && (
                <section className="card">
                  <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
                    <h2>Expected fee, no bill checked</h2>
                    <span className="tag plain">Cannot be signed off without a bill</span>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Investor</th>
                          <th className="num">Expected fee</th>
                          <th className="num">Credit used</th>
                          <th className="num">Credit left over</th>
                          <th className="num">Waiver</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {review.expected.partners.map((p) => (
                          <tr key={p.partnerId}>
                            <td className="mono">{p.partnerId}</td>
                            <td className="num">{fmt(p.netFee)}</td>
                            <td className="num">{fmt(p.appliedOffset)}</td>
                            <td className="num">{fmt(p.carryforwardOut)}</td>
                            <td className="num">{fmt(p.waiverApplied)}</td>
                            <td className="num">
                              <button className="btn" onClick={() => setSelectedExpectedId(p.partnerId)}>
                                Working
                              </button>
                            </td>
                          </tr>
                        ))}
                        <tr>
                          <td><strong>Total</strong></td>
                          <td className="num"><strong>{fmt(review.expected.totalNetFee)}</strong></td>
                          <td className="num"><strong>{fmt(review.expected.totalAppliedOffset)}</strong></td>
                          <td className="num"><strong>{fmt(review.expected.totalCarryforwardOut)}</strong></td>
                          <td className="num"><strong>{fmt(review.expected.totalWaiverApplied)}</strong></td>
                          <td></td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
              {report && (
                <>
                  <section className="card">
                    <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
                      <div className="row">
                        <h2 style={{ margin: 0 }}>Results by investor</h2>
                        <span className={`tag ${REPORT_STATUS[report.status].tone}`}>{REPORT_STATUS[report.status].label}</span>
                      </div>
                      <div className="row">
                        <button
                          className="btn"
                          onClick={() => {
                            const selected = selectFees(report.items, feeView).rows;
                            const csv = exportFeesCsv(selected, bill?.notChecked ?? []);
                            const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement("a");
                            a.href = url;
                            a.download = `${terms.terms.fund_id}-fees.csv`;
                            a.click();
                            URL.revokeObjectURL(url);
                          }}
                        >
                          Export CSV
                        </button>
                        <button
                          className="btn"
                          onClick={() => {
                            const res = buildAllStatementsZip(terms.terms.partners ?? [], report, isSigned, bill?.notChecked ?? []);
                            if (!res.ok) {
                              setError(res.error);
                              return;
                            }
                            const copy = new Uint8Array(res.zipBytes.byteLength);
                            copy.set(res.zipBytes);
                            const blob = new Blob([copy.buffer], { type: "application/zip" });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement("a");
                            a.href = url;
                            a.download = `${terms.terms.fund_id}-statements.zip`;
                            a.click();
                            URL.revokeObjectURL(url);
                            say(`Exported ${res.count} investor statement(s) into one ZIP (cross-investor leak check passed).`);
                          }}
                        >
                          Statements ZIP
                        </button>
                        <button
                          className="btn"
                          onClick={() => {
                            const res = buildStandaloneAuditZip(ws, terms, bill, report, isSigned);
                            if (!res.ok) {
                              setError(res.error);
                              return;
                            }
                            const copy = new Uint8Array(res.zipBytes.byteLength);
                            copy.set(res.zipBytes);
                            const blob = new Blob([copy.buffer], { type: "application/zip" });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement("a");
                            a.href = url;
                            a.download = `${terms.terms.fund_id}-audit-packet.zip`;
                            a.click();
                            URL.revokeObjectURL(url);
                            say(`Exported standalone Audit ZIP (${res.fileCount} files, including PDF statements).`);
                          }}
                        >
                          Audit ZIP
                        </button>
                        {isSigned ? (
                          <>
                            <span className={`tag ${chainOk ? "plain" : "over"}`}>{chainOk ? "Signed off, name not proven" : signedLabel}</span>
                            <button className="btn" disabled={!chainOk} onClick={() => void handleStartNextPeriod()}>
                              Start next period
                            </button>
                          </>
                        ) : (
                          <>
                            {blocker && <span className="small muted">{blocker}</span>}
                            <button className="btn primary" disabled={blocker !== null} onClick={() => void signOff()}>
                              Sign off period
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="chips" style={{ marginBottom: 10 }} role="group" aria-label="Result filters">
                      {([["all", "All"], ["tier", "Dispute-ready"], ["ask", "Ask GP"], ["rounding", "Rounding"]] as const).map(([id, label]) => (
                        <button key={id} className={`chip ${resultChip === id ? "on" : ""}`} aria-pressed={resultChip === id}
                          onClick={() => setResultChip(id)}>{label}</button>
                      ))}
                      {resultChip !== "all" && (() => {
                        const rows = selectFees(report.items, feeView).rows.filter((i) =>
                          resultChip === "tier" ? Boolean(i.causeCode) && needsDecision(i)
                          : resultChip === "ask" ? needsDecision(i) && !i.causeCode
                          : i.varianceBucket === "ROUNDING_CONVENTION_DELTA");
                        const subtotal = rows.reduce((sum, i) => sum + Number(i.variance ?? 0), 0);
                        return <span className="small muted">Filtered subtotal ({rows.length} line(s)): {fmt(subtotal.toFixed(2))} variance — fund totals above are unchanged.</span>;
                      })()}
                    </div>
                    <div className="row" style={{ marginBottom: 10 }}>
                      <input
                        aria-label="Filter fees"
                        placeholder="Search investor, cause..."
                        value={feeView.search}
                        onChange={(e) => setFeeView((v) => ({ ...v, search: e.target.value }))}
                        style={{ minHeight: 34, padding: "4px 10px", borderRadius: 6, border: "1px solid var(--ctl)" }}
                      />
                      <select
                        aria-label="Sort fees"
                        value={feeView.sortField}
                        onChange={(e) => setFeeView((v) => ({ ...v, sortField: e.target.value as FeeSortField }))}
                        style={{ minHeight: 34, padding: "4px 8px", borderRadius: 6, border: "1px solid var(--ctl)" }}
                      >
                        <option value="partnerId">Sort: Investor</option>
                        <option value="reported">Sort: Billed</option>
                        <option value="expected">Sort: Expected</option>
                        <option value="variance">Sort: Difference</option>
                        <option value="status">Sort: Result</option>
                      </select>
                      {feeView.search && (
                        <button className="btn" onClick={() => setFeeView(DEFAULT_VIEW_STATE)}>
                          Clear filter
                        </button>
                      )}
                    </div>
                    {(() => {
                      const bl = computeBalanceLine(report);
                      return (
                        <div className="balance-bar" style={{ marginBottom: 10 }}>
                          <span>Correct: <strong>{fmt(bl.formatted.correct)}</strong></span>
                          <span>+ Overbilled: <strong>{fmt(bl.formatted.overbilled)}</strong></span>
                          <span>− Underbilled: <strong>{fmt(bl.formatted.underbilled)}</strong></span>
                          <span>− Missing: <strong>{fmt(bl.formatted.missing)}</strong></span>
                          <span>+ Rounding: <strong>{fmt(bl.formatted.rounding)}</strong></span>
                          <span>+ Not checked: <strong>{fmt(bl.formatted.notChecked)}</strong></span>
                          <span>= Billed: <strong>{fmt(bl.formatted.billed)}</strong></span>
                          <span className="tag plain">
                            {!bl.reconciled
                              ? "Check balance"
                              : !bl.allChecked
                                ? "Reconciled — some money not checked"
                                : "Balanced"}
                          </span>
                        </div>
                      );
                    })()}
                    <div className="card" style={{ marginBottom: 10 }} aria-label="Facts only the GP knows">
                      <h3 style={{ marginTop: 0 }}>Arithmetic checked. Facts only the GP knows — not verified</h3>
                      <p className="small muted">
                        A match above means the arithmetic matches the terms and amounts entered. It does not prove
                        these were disclosed to you:
                      </p>
                      <ul className="small">
                        {GP_ONLY_FACTS.map((fact) => (
                          <li key={fact}>{fact}</li>
                        ))}
                      </ul>
                      <label className="field">
                        <span className="field-label">Draft question to the GP / administrator (copy and send)</span>
                        <textarea
                          readOnly
                          rows={7}
                          value={gpFactsQuestion(terms.terms.fund_name ?? "", periodLabel(terms.terms.period_start, terms.terms.period_end))}
                        />
                      </label>
                    </div>
                    <div className="table-wrap">
                      <table className={`row-h-${localSettings.rowHeight}`}>
                        <thead>
                          <tr>
                            <th>Investor</th>
                            <th>Line</th>
                            <th className="num">Billed</th>
                            <th className="num">Expected</th>
                            <th className="num">Difference</th>
                            <th>Result</th>
                            <th>Decision</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectFees(report.items, feeView).rows.filter((i) =>
                            resultChip === "all" ? true
                            : resultChip === "tier" ? Boolean(i.causeCode) && needsDecision(i)
                            : resultChip === "ask" ? needsDecision(i) && !i.causeCode
                            : i.varianceBucket === "ROUNDING_CONVENTION_DELTA").map((item) => {
                            const dec = currentDecision(ws, item);
                            const status = LINE_STATUS[item.coverageStatus];
                            return (
                              <tr key={item.itemId}>
                                <td className="mono">{item.partnerId}</td>
                                <td>{CATEGORY_LABELS[item.category] ?? item.category}</td>
                                <td className="num">{fmt(item.reportedAmount)}</td>
                                <td className="num">{fmt(item.expectedAmount)}</td>
                                <td className="num">{fmt(item.variance)}</td>
                                <td>
                                  <span className={`tag ${status.tone}`}>{status.label}</span>
                                  {item.plainCause && <div className="small muted">{item.plainCause}</div>}
                                </td>
                                <td className="small">
                                  {!needsDecision(item) ? (
                                    <span className="muted">No arithmetic decision — see GP-only facts panel</span>
                                  ) : dec ? (
                                    <>
                                      <strong>{DECISION_LABELS[dec.action]}</strong>
                                      <div className="muted">
                                        {dec.secondApprover
                                          ? `Second: ${dec.secondApprover} (typed)`
                                          : needsSecondPerson(ws, item)
                                            ? "Second person needed"
                                            : ""}
                                      </div>
                                    </>
                                  ) : (
                                    "Needed"
                                  )}
                                </td>
                                <td className="num">
                                  <button className="btn" aria-label={`Open ${item.partnerId} ${item.itemId}`} onClick={() => setSelectedId(item.itemId)}>
                                    Open
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                  <DifferenceBarsChart
                    items={report.items}
                    fmt={fmt}
                    onSelectPartner={(pid) => setFeeView((v) => ({ ...v, search: pid }))}
                  />
                  {bill && (() => {
                    const priors = eligiblePriorBills(
                      ws.billVersions,
                      ws.activeTermsVersion,
                      bill.version,
                      ws.termsVersions,
                    );
                    if (priors.length === 0) return null;
                    const chosen =
                      priors.find((b) => b.version === compareBillVer) ?? priors[0]!;
                    const compRows = compareBills(chosen, bill, report);
                    return (
                      <section className="card stack">
                        <div className="row" style={{ justifyContent: "space-between" }}>
                          <h2 style={{ margin: 0 }}>Compare with an earlier bill</h2>
                          <label className="field" style={{ minWidth: 220 }}>
                            <span className="field-label">Compare with</span>
                            <select
                              value={chosen.version}
                              onChange={(e) => setCompareBillVer(Number(e.target.value))}
                            >
                              {priors.map((p) => (
                                <option key={p.version} value={p.version}>
                                  Bill v{p.version} ({p.fileName})
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <div className="table-wrap">
                          <table>
                            <thead>
                              <tr>
                                <th>Line</th>
                                <th className="num">First bill</th>
                                <th className="num">New bill</th>
                                <th className="num">Change</th>
                                <th className="num">Difference remaining</th>
                              </tr>
                            </thead>
                            <tbody>
                              {compRows.map((row) => (
                                <tr key={row.key}>
                                  <td>
                                    {row.label}
                                    {row.status === "ADDED" && <span className="tag plain" style={{ marginLeft: 6 }}>Added</span>}
                                    {row.status === "REMOVED" && <span className="tag plain" style={{ marginLeft: 6 }}>Removed</span>}
                                  </td>
                                  <td className="num">{row.oldAmount !== null ? fmt(row.oldAmount) : "—"}</td>
                                  <td className="num">{row.newAmount !== null ? fmt(row.newAmount) : "—"}</td>
                                  <td className="num">{row.change !== null ? fmt(row.change) : "Not certain"}</td>
                                  <td className="num">{row.remainingDifference !== null ? fmt(row.remainingDifference) : "—"}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    );
                  })()}
                  {adminMessage && chainOk && (
                    <section className="card stack">
                      <div className="row" style={{ justifyContent: "space-between" }}>
                        <h2>Message to administrator</h2>
                        <button className="btn" onClick={() => void copyMessage()}>
                          Copy message
                        </button>
                      </div>
                      {copyStatus && <div className="small muted">{copyStatus}</div>}
                      <pre className="mono message">{adminMessage}</pre>
                    </section>
                  )}
                </>
              )}
            </>
          )}

          {view === "tieout" && (
            <TieOutPanel
              key={`${terms.terms.fund_id}-${ws.activeTermsVersion}-${latestTieOut(ws, ws.activeTermsVersion)?.version ?? 0}`}
              saved={latestTieOut(ws, ws.activeTermsVersion)}
              onSave={saveTieOut}
              prefill={tieOutPrefill({
                fundName: terms.terms.fund_name ?? "",
                currency: cur,
                periodStart: terms.terms.period_start,
                periodEnd: terms.terms.period_end,
                basis: String(terms.terms.fee_basis_pre_step_down ?? ""),
                annualRate: String(terms.terms.annual_fee_rate_pre ?? ""),
                stepDownDate: terms.terms.step_down_date ?? null,
                rateAfter: String(terms.terms.annual_fee_rate_post ?? ""),
                totalCommitments: (terms.terms.partners ?? [])
                  .reduce((sum, x) => sum + Number(x.commitment_usd || 0), 0).toFixed(2),
                billingTiming: terms.facts.billingTiming ?? "",
                stepDownPeriodRule: terms.terms.step_down_period_rule ?? "",
              })}
              fmt={fmt}
            />
          )}

          {view === "history" && (
            <>
              <section className="card stack">
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <h2>Versions</h2>
                  {isSigned && (
                    <div className="row">
                      <button className="btn primary" disabled={!chainOk} onClick={() => void handleStartNextPeriod()}>
                        Start next period
                      </button>
                      <button
                        className="btn"
                        onClick={() =>
                          void newTermsVersion("REOPEN_PERIOD", (v) => `Reopened as terms v${v}. The signed version is unchanged.`)
                        }
                      >
                        Reopen as new version
                      </button>
                    </div>
                  )}
                </div>
                <div className="row">
                  <Field label="Terms version">
                    <select value={historyTerms ?? ws.activeTermsVersion} onChange={(e) => setHistoryTerms(Number(e.target.value))}>
                      {ws.termsVersions.map((v) => (
                        <option key={v.version} value={v.version}>
                          v{v.version}, {v.savedAt.slice(0, 10)}, {v.savedBy}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Bill version">
                    <select value={historyBill ?? ws.activeBillVersion} onChange={(e) => setHistoryBill(Number(e.target.value))}>
                      {ws.billVersions.length === 0 && <option value={0}>None loaded</option>}
                      {ws.billVersions.map((v) => (
                        <option key={v.version} value={v.version}>
                          v{v.version}, {v.fileName}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                {inspectedTerms && (
                  <div className="step-box">
                    <strong>Terms v{inspectedTerms.version}</strong>
                    <ul className="problem-list">
                      {requiredTermKeys(inspectedTerms.terms)
                        .filter((k) => k !== "offset_rule")
                        .map((k) => {
                          const raw = String(inspectedTerms.terms[k as Exclude<TermKey, "offset_rule">] ?? "Not entered");
                          return (
                            <li key={k}>
                              {TERM_LABELS[k]}: {TERM_OPTIONS[k]?.[raw] ?? raw}
                            </li>
                          );
                        })}
                      <li>
                        {inspectedTerms.terms.partners?.length ?? 0} investor(s), {inspectedTerms.facts.investments.length}{" "}
                        investment(s), {inspectedTerms.facts.companyFees.length} portfolio-company amount(s)
                      </li>
                    </ul>
                  </div>
                )}
                {inspectedBill && (
                  <div className="step-box">
                    <strong>Bill v{inspectedBill.version}</strong>: {inspectedBill.fileName}, {inspectedBill.items.length} line(s) checked,
                    total {fmt(inspectedBill.totalReported)}
                    {(inspectedBill.notChecked?.length ?? 0) > 0 && (
                      <div>
                        Present on the notice, not checked (saved with the bill):{" "}
                        {inspectedBill.notChecked!.map((l) => `${l.type} ${l.amount} — ${l.description} (row ${l.row})`).join("; ")}
                      </div>
                    )}
                    {inspectedBill.noticeMeta && (
                      <div className="small muted">
                        Notice investor {inspectedBill.noticeMeta.lpId}, commitment {inspectedBill.noticeMeta.lpCommitment || "not stated"},
                        notice date {inspectedBill.noticeMeta.noticeDate || "not stated"}, due {inspectedBill.noticeMeta.dueDate || "not stated"};
                        supplemental gross {inspectedBill.noticeMeta.supplemental.gross || "not given"}, waiver{" "}
                        {inspectedBill.noticeMeta.supplemental.waiver || "not given"}, offset{" "}
                        {inspectedBill.noticeMeta.supplemental.offset || "not given"}, net{" "}
                        {inspectedBill.noticeMeta.supplemental.net || "not given"}.
                      </div>
                    )}
                  </div>
                )}
                {(ws.tieOuts?.length ?? 0) > 0 && (
                  <div className="step-box">
                    <strong>Saved tie-outs</strong>
                    <ul className="problem-list">
                      {ws.tieOuts!.map((t) => (
                        <li key={t.version}>
                          {tieOutSummary(t)} — saved by {t.savedBy} at {t.savedAt.slice(0, 19)} (name typed, not proven)
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
              <section className="card stack">
                <h2>Audit ledger</h2>
                <div className="banner">Integrity check: {historyLabel}. Terms v{ws.activeTermsVersion} · Bill {ws.activeBillVersion ? `v${ws.activeBillVersion}` : "none"} · {ws.log.length} log entries{ws.log.length ? ` · chain head ${String((ws.log[ws.log.length - 1] as { hash?: string }).hash ?? "").slice(0, 8)}…` : ""}</div>
                {ws.signOffs.length > 0 && (
                  <ul className="problem-list">
                    {ws.signOffs.map((so) => (
                      <li key={so.version}>Signed off by {so.signedBy} (as typed) · {so.signedAt.slice(0, 10)} · terms v{so.termsVersion}, bill v{so.billVersion} — read-only; reopen creates a new version.</li>
                    ))}
                  </ul>
                )}
                <p className="small muted">Exports are formula-injection-safe and carry the caveat: {GP_ONLY_CAVEAT}. Investor statements are cross-investor leak-checked. Recorded approval is not verified identity.</p>
              </section>
              <section className="card">
                <h2>History</h2>
                <p className="small muted" style={{ marginBottom: 10 }}>
                  {chain.message} The check finds accidental and partial edits. It does not find a file that someone rebuilt from
                  the start, and it does not prove who typed a name.
                </p>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Who (typed)</th>
                        <th>When (UTC)</th>
                        <th>Action</th>
                        <th>Before</th>
                        <th>After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ws.log.map((e, i) => (
                        <tr key={i}>
                          <td>{e.seq}</td>
                          <td>{e.who}</td>
                          <td>{e.when.slice(0, 19).replace("T", " ")}</td>
                          <td>{e.action.replace(/_/g, " ").toLowerCase()}</td>
                          <td className="log-value">{e.oldValue}</td>
                          <td className="log-value">{e.newValue}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
        <footer className="app-footer small muted">
          Scrutra. — Every fee, under scrutiny. Personal portfolio project · Not advice · Not an audit ·
          v{CALIPER_VERSION} · build {CALIPER_BUILD_SHA.slice(0, 12)} · zero network calls ·
          documents stay on this computer · session autosave clears when this tab closes
        </footer>
      </main>

      {selectedExpectedId && review.expected && (() => {
        const p = review.expected.partners.find((x) => x.partnerId === selectedExpectedId);
        if (!p) return null;
        return (
          <div className="drawer-backdrop" onClick={() => setSelectedExpectedId(null)}>
            <div className="drawer" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} onKeyDown={trapTab}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <h2>{p.partnerId}: expected fee working</h2>
                <button className="btn" autoFocus onClick={() => setSelectedExpectedId(null)}>
                  Close
                </button>
              </div>
              <p className="small muted">Expected fee, no bill checked. {p.clauseRef}</p>
              <div className="stack">
                {p.working.map((step, i) => (
                  <div className="step-box" key={i}>
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <strong>{step.outputField}</strong>
                      <strong>{step.result}</strong>
                    </div>
                    <div className="small muted">{step.operation}</div>
                    <div className="small mono">{JSON.stringify(step.inputs)}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}
      {selected && (
        <div className="drawer-backdrop" onClick={() => setSelectedId(null)}>
          <div className="drawer" role="dialog" aria-modal="true" aria-label={`${selected.partnerId} working`} onClick={(e) => e.stopPropagation()} onKeyDown={trapTab}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2>
                {selected.partnerId}: {CATEGORY_LABELS[selected.category] ?? selected.category}
              </h2>
              <button className="btn" autoFocus onClick={() => setSelectedId(null)}>
                Close
              </button>
            </div>
            <p className="small">{selected.plainCause ?? selected.explanation}</p>
            <div className="kpi-grid">
              {(
                [
                  ["Billed", selected.reportedAmount],
                  ["Expected", selected.expectedAmount],
                  ["Difference", selected.variance],
                ] as const
              ).map(([label, value]) => (
                <div className="kpi" key={label}>
                  <div className="kpi-label">{label}</div>
                  <div className="kpi-val">{fmt(value)}</div>
                </div>
              ))}
            </div>
            {error && (
              <div className="banner err" role="alert">
                {error}
              </div>
            )}

            {needsDecision(selected) && !isSigned && (
              <div className="card stack">
                <h3>Decision</h3>
                <Field label="Reason">
                  <input value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} />
                </Field>
                <p className="small muted">
                  {selected.causeCode
                    ? "Tier 1: a proven cause recalculates to the billed amount exactly."
                    : "Cause not identified. Ask the GP/admin first — do not name a cause you cannot prove."}
                  {needsSecondPerson(ws, selected) ? " A second approver (maker ≠ approver) is required before dispute/sign-off." : ""}
                  {" "}Nothing is sent by Scrutra; copy-ready text only.
                </p>
                <div className="row">
                  <button className="btn primary" onClick={() => void decide(selected, "ASK_ADMIN")}>
                    Ask GP / administrator first
                  </button>
                  <button
                    className="btn danger"
                    disabled={!selected.causeCode || (needsSecondPerson(ws, selected) && !secondActor.trim() && !currentDecision(ws, selected)?.secondApprover)}
                    title={!selected.causeCode ? "Locked: cause not identified" : needsSecondPerson(ws, selected) ? "Enter the second approver's name below first" : ""}
                    onClick={() => void decide(selected, "DISPUTE")}
                  >
                    {selected.causeCode ? "Raise dispute" : "Raise dispute — locked"}
                  </button>
                  <button className="btn danger" onClick={() => void decide(selected, "ACCEPT")}>
                    Accept as billed
                  </button>
                </div>
                {currentDecision(ws, selected) && (
                  <p className="small muted">
                    Recorded: {DECISION_LABELS[currentDecision(ws, selected)!.action]} by {currentDecision(ws, selected)!.decidedBy}
                  </p>
                )}
                {needsSecondPerson(ws, selected) && (
                  <div className="stack second-person">
                    <p className="small">
                      {approvalLimitCents(ws) === null
                        ? "No limit is set in Fund setup, so a second person must approve."
                        : `This is above the limit of ${fmt(ws.approvalLimitUsd)}, or the difference is not known, so a second person must approve.`}
                    </p>
                    <Field label="Second person's name" hint="The name is recorded as typed, not proven.">
                      <input value={secondActor} onChange={(e) => setSecondActor(e.target.value)} />
                    </Field>
                    <div>
                      <button className="btn primary" disabled={!currentDecision(ws, selected)} onClick={() => void approve(selected)}>
                        Record second approval
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {selected.partnerWorking && (
              <div className="stack">
                <h3>How the expected figure was worked out</h3>
                {selected.partnerWorking.working.map((step, i) => (
                  <div className="step-box" key={i}>
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <strong>{step.outputField.replace(/([A-Z])/g, " $1").toLowerCase()}</strong>
                      <strong>{fmt(step.result)}</strong>
                    </div>
                    <div className="small muted">{step.operation}</div>
                    <div className="small mono">
                      {Object.entries(step.inputs).map(([k, v]) => (
                        <div key={k}>
                          {k}: {v}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {preparedTerms && (
              <DiagnosticsPanel
                terms={preparedTerms}
                item={selected}
                fmt={fmt}
              />
            )}
          </div>
        </div>
      )}
    </div>
      {undoWs && (
        <div className="toast" role="status">
          <span>{undoWs.label} Previous fund is still recoverable.</span>
          <button className="btn" onClick={() => { replace(undoWs.ws, undoWs.logged, undoWs.saved); setUndoWs(null); say("Restored the previous fund."); }}>Undo</button>
          <button className="btn" onClick={() => setUndoWs(null)}>Dismiss</button>
        </div>
      )}
      {paletteOpen && (
        <div className="drawer-backdrop" onClick={() => setPaletteOpen(false)}>
          <div className="drawer" role="dialog" aria-modal="true" aria-label="Search and go to" onClick={(e) => e.stopPropagation()} style={{ width: "min(440px,100%)" }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2>Go to</h2>
              <button className="btn" autoFocus onClick={() => setPaletteOpen(false)}>Close (Esc)</button>
            </div>
            <nav className="nav" aria-label="Quick navigation">
              {nav.map(([id, label, badge]) => (
                <button key={id} className="nav-item" aria-current={view === id ? "page" : undefined}
                  onClick={() => { setView(id); setPaletteOpen(false); }}>
                  <span>{label}</span>{badge && <span className="nav-badge">{badge}</span>}
                </button>
              ))}
            </nav>
            <div className="row">
              <button className="btn" onClick={() => { setPaletteOpen(false); void saveFile(); }}>Save fund file</button>
              <button className="btn" onClick={() => { setPaletteOpen(false); void newFund(); }}>New fund (blank)</button>
              <button className="btn" onClick={() => { setPaletteOpen(false); void loadSample(); }}>Load sample</button>
            </div>
            <p className="small muted">Real actions only. Documents never leave this computer.</p>
          </div>
        </div>
      )}
      <AuditorRecord
        ws={ws}
        terms={terms}
        bill={bill}
        report={report}
        expected={review.expected}
        chainOk={chainOk}
        isSigned={isSigned}
        fmt={fmt}
      />
    </>
  );
}
