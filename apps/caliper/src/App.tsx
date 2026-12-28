import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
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
import { compareBills, eligiblePriorBills } from "./compareBills.ts";
import { DEFAULT_VIEW_STATE, exportFeesCsv, selectFees, type FeeSortField, type FeeViewState } from "./rowModel.ts";
import { LAYOUT_LABELS, loadLocalSettings, saveLocalSettings, THEME_LABELS, type LayoutMode, type LocalSettings, type ThemeId } from "./settings.ts";
import { buildAllStatementsZip } from "./statements.ts";
import { CompanyIncomePanel, InvestmentsPanel, PeriodQuestionsPanel } from "./FactsPanels.tsx";
import { buildNextPeriod } from "./nextPeriod.ts";
import { EMPTY_FACTS, periodLabel, preparePeriod, type OffsetAnswer, type PeriodFacts } from "./facts.ts";
import { createTabLock, findHistoryDivergence } from "./workspaceGuards.ts";
import {
  currentDecision,
  decisionKey,
  downloadWorkspaceFile,
  record,
  verifyChain,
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
import {
  CALIPER_BUILD_SHA,
  CALIPER_VERSION,
  SAMPLE_VERDICT,
  loadSessionAutosave,
  saveSessionAutosave,
  sessionStore,
} from "./demo.ts";

type View = "home" | "overview" | "setup" | "bill" | "results" | "tieout" | "history";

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

/** Shows 0.015 as 1.5%, so a rate typed as 2 is seen to mean 200%. */
function asPercent(raw: string): string {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(raw.trim());
  if (!m) return "Enter 2% as 0.02";
  const frac = (m[2] ?? "").padEnd(2, "0");
  const whole = `${m[1]}${frac.slice(0, 2)}`.replace(/^0+(?=\d)/, "");
  const rest = frac.slice(2).replace(/0+$/, "");
  return `${whole}${rest ? `.${rest}` : ""}%`;
}

function makeEmptyWorkspace(): FundWorkspaceFile {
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
          period_label: "Q3 2026",
          period_start: "2026-07-01",
          period_end: "2026-09-30",
          fee_basis_pre_step_down: "COMMITTED_CAPITAL",
          fee_basis_post_step_down: "INVESTED_CAPITAL",
          annual_fee_rate_pre: "0.02",
          annual_fee_rate_post: "0.015",
          step_down_trigger: "INVESTMENT_PERIOD_END",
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
      <strong>No result yet. Caliper does not guess.</strong>
      <ul className="problem-list">
        {messages.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
    </div>
  );
}

export function App() {
  const { ws, unsaved, edit, run, replace, markSaved } = useWorkspace(
    () => loadSessionAutosave<FundWorkspaceFile>(sessionStore()) ?? makeEmptyWorkspace(),
  );
  const [view, setView] = useState<View>("home");
  const [dragging, setDragging] = useState(false);
  const [actor, setActor] = useState("");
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
  const priorPreparedTerms = useMemo(() => {
    const prevTv = [...ws.termsVersions]
      .filter((v) => v.version < terms.version)
      .sort((a, b) => b.version - a.version)[0];
    if (!prevTv) return null;
    return preparePeriod(prevTv.terms, prevTv.facts).terms;
  }, [ws.termsVersions, terms.version]);
  const { report, unconfirmed } = review;
  const chainOk = chain.ok && !ws.integrityFailure;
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

  useEffect(() => {
    void verifyChain(ws.log).then(setChain);
  }, [ws.log]);

  // Session-only autosave: survives reload in this tab, cleared on tab close.
  useEffect(() => {
    const t = setTimeout(() => saveSessionAutosave(sessionStore(), ws), 300);
    return () => clearTimeout(t);
  }, [ws]);

  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  useEffect(() => {
    document.documentElement.dataset.theme = localSettings.theme;
    saveLocalSettings(localSettings);
  }, [localSettings]);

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
    const next: BillVersion = {
      version,
      savedAt: new Date().toISOString(),
      savedBy: who,
      fileName,
      totalReported: res.totalCents ?? "0.00",
      termsVersion: ws.activeTermsVersion,
      items: res.items,
    };
    await act(
      "LOAD_BILL",
      ws.activeBillVersion ? `v${ws.activeBillVersion}` : "none",
      `v${version} (${fileName}, ${res.items.length} lines, total ${next.totalReported})`,
      (prev) => ({ ...prev, activeBillVersion: version, billVersions: [...prev.billVersions, next] }),
    );
    const notChecked = res.ilpa?.notChecked ?? [];
    say(
      `Loaded bill v${version}: ${res.items.length} line(s) checked, total ${fmt(next.totalReported)}.` +
        (notChecked.length
          ? ` Present, not checked: ${notChecked.map((l) => `${l.type} ${l.amount} (row ${l.row})`).join("; ")}.`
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
    if (!mayDiscard()) return;
    replace(await record(sampleWorkspace(who), who, "LOAD_SAMPLE", "empty", "Invented sample fund, terms v1, bill v1"));
    say("Loaded an invented fund.");
    setSelectedId(null);
    setView("results");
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
            <Field label="Share credited to investors" hint={asPercent(String(terms.terms.offset_percentage ?? ""))}>
              <input
                placeholder="1 means 100%"
                value={String(terms.terms.offset_percentage ?? "")}
                disabled={isSigned}
                onChange={(e) => updateTerm({ offset_percentage: e.target.value }, key)}
              />
            </Field>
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
    return (
      <Field label={TERM_LABELS[key]} hint={isRate ? asPercent(value) : undefined}>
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
    ["home", "Start", null],
    ["overview", "Overview", null],
    ["setup", "Fund setup", stops.length > 0 ? String(review.problems.length + unconfirmed.length) : null],
    ["bill", "Load bill", bill ? `v${bill.version}` : null],
    ["results", "Results and decisions", openLines > 0 ? String(openLines) : null],
    ["tieout", "Tie out fund total", null],
    ["history", "History", ws.log.length > 0 ? String(ws.log.length) : null],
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
    <div className={`shell layout-${localSettings.layout}`}>
      <aside className="rail">
        <div className="brand">
          <span className="brand-mark">C</span>
          <span>Caliper</span>
        </div>
        <nav className="nav" aria-label="Main">
          {nav.map(([id, label, badge]) => (
            <button key={id} className="nav-item" aria-current={view === id ? "page" : undefined} onClick={() => setView(id)}>
              <span>{label}</span>
              {badge && <span className={`nav-badge ${id === "bill" || id === "history" ? "muted" : ""}`}>{badge}</span>}
            </button>
          ))}
        </nav>
        <div className="rail-meta">
          <Field label="Your name" hint="Typed names are recorded, not proven.">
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
          <Field label="Layout">
            <select
              value={localSettings.layout}
              onChange={(e) => setLocalSettings((s) => ({ ...s, layout: e.target.value as LayoutMode }))}
            >
              {Object.entries(LAYOUT_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <div>
            <strong>Identity:</strong> not verified
          </div>
          <div>
            <strong>Data:</strong> stays on this computer
          </div>
          <div>
            <strong>History check:</strong> {chainOk ? "no edits detected" : "FAILED"}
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
            <h1>{terms.terms.fund_name}</h1>
            <p className="muted small">
              {terms.terms.period_label} · Terms v{ws.activeTermsVersion} · Bill{" "}
              {ws.activeBillVersion ? `v${ws.activeBillVersion}` : "not loaded"} · {isSigned ? signedLabel : "Draft"}
              {unsaved ? " · Not saved" : ""}
            </p>
          </div>
          <div className="row">
            <button className="btn" onClick={() => void loadSample()}>
              Load sample
            </button>
            <button className="btn" onClick={() => window.print()}>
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
              Another Caliper window is open in this browser. Save carefully to avoid conflicting copies.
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
                A mid-quarter step-down the biller ignored. See the full verdict, then drop your own
                ILPA notice or bill anywhere on this page — it is read locally, never uploaded.
              </p>
              <div className="row">
                <button className="btn primary" onClick={() => void loadSample()}>See sample verdict</button>
                <button className="btn" onClick={() => setView("setup")}>Start with my fund</button>
                <button className="btn" onClick={() => setView("bill")}>Load a bill</button>
              </div>
              <p className="small muted">Drag and drop a .csv, .xlsx or .xls bill onto this page to check it.</p>
            </section>
          )}

          {view === "overview" && (
            <>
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
                  <p className="small muted">Select two or more saved Caliper fund files to review their status side by side.</p>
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
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
                  <h2>Fund terms</h2>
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
                            disabled={isSigned || !src.document.trim() || !src.page.trim()}
                            onChange={(e) => updateSource(key, { confirmed: e.target.checked })}
                          />
                          <span>
                            {src.confirmed
                              ? `Confirmed by ${src.confirmedBy ?? "a name not given"}`
                              : "I checked this against the document"}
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
                    Needs <span className="mono">partner_id, commitment_usd</span>. May include{" "}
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
                            <td className="num">{asPercent(String(p.fee_discount_pct ?? "0"))}</td>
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
              <h2>Administrator's bill</h2>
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
                <p className="small muted">
                  Loaded: v{bill.version} ({bill.fileName}), {bill.items.length} line(s), total {fmt(bill.totalReported)}
                </p>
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
                            const csv = exportFeesCsv(selected);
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
                            const res = buildAllStatementsZip(terms.terms.partners ?? [], report, isSigned);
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
                          <span>+ Rounding: <strong>{fmt(bl.formatted.rounding)}</strong></span>
                          <span>= Billed: <strong>{fmt(bl.formatted.billed)}</strong></span>
                          <span className="tag plain">{bl.reconciled ? "Balanced" : "Check balance"}</span>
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
                          {selectFees(report.items, feeView).rows.map((item) => {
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

          {view === "tieout" && <TieOutPanel fundName={terms.terms.fund_name ?? ""} fmt={fmt} />}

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
                    <strong>Bill v{inspectedBill.version}</strong>: {inspectedBill.fileName}, {inspectedBill.items.length} line(s),
                    total {fmt(inspectedBill.totalReported)}
                  </div>
                )}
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
          Caliper v{CALIPER_VERSION} · build {CALIPER_BUILD_SHA.slice(0, 12)} · zero third-party requests ·
          documents stay on this computer · session autosave clears when this tab closes
        </footer>
      </main>

      {selectedExpectedId && review.expected && (() => {
        const p = review.expected.partners.find((x) => x.partnerId === selectedExpectedId);
        if (!p) return null;
        return (
          <div className="drawer-backdrop" onClick={() => setSelectedExpectedId(null)}>
            <div className="drawer" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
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
          <div className="drawer" role="dialog" aria-modal="true" aria-label={`${selected.partnerId} working`} onClick={(e) => e.stopPropagation()}>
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
                <div className="row">
                  <button className="btn" onClick={() => void decide(selected, "DISPUTE")}>
                    Dispute
                  </button>
                  <button className="btn" onClick={() => void decide(selected, "ASK_ADMIN")}>
                    Ask administrator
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
                priorTerms={priorPreparedTerms}
                item={selected}
                fmt={fmt}
              />
            )}
          </div>
        </div>
      )}
    </div>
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
