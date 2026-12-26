import { useEffect, useMemo, useState } from "react";
import {
  computePeriodFees,
  formatCents,
  parseDecimal,
  ratToCents,
  verifyFeeNotice,
  type FeeBasisType,
  type FeeTermSheetInput,
  type NoticeVerificationItem,
  type NoticeVerificationReport,
  type StepDownTrigger,
} from "@caliper/engine";
import { parseBillCsv, parseInvestorsCsv } from "./csv.ts";
import { parseBillWorkbook, parseInvestorsWorkbook } from "./xlsxImport.ts";
import {
  buildPkceAuthorizeUrl,
  generatePkceSession,
  verifyIdTokenLocally,
  type IdentityProvider,
  type VerifiedIdentityClaim,
} from "./identity.ts";
import {
  buildRfc3161Request,
  checkReceiptMatchesImprint,
  downloadBinaryFile,
  type TimestampAnchor,
} from "./timestamping.ts";
import {
  appendLogEntry,
  downloadWorkspaceFile,
  signApprovalWithPasskey,
  verifyChain,
  type BillVersion,
  type ChainCheckResult,
  type DecisionAction,
  type FundWorkspaceFile,
  type LineDecision,
  type TermSourceRef,
  type TermsVersion,
} from "./ledger.ts";
import { SAMPLE_BILL, SAMPLE_SOURCES, SAMPLE_TERMS } from "./sampleFund.ts";

type View = "overview" | "setup" | "bill" | "results" | "history";

const CONFIRMED_TERM_KEYS = [
  { key: "currency", label: "Currency" },
  { key: "period_start", label: "Period start" },
  { key: "period_end", label: "Period end" },
  { key: "fee_basis_pre_step_down", label: "Pre-step-down basis" },
  { key: "fee_basis_post_step_down", label: "Post-step-down basis" },
  { key: "annual_fee_rate_pre", label: "Annual rate (pre)" },
  { key: "annual_fee_rate_post", label: "Annual rate (post)" },
  { key: "step_down_date", label: "Step-down date" },
  { key: "day_count", label: "Day-count convention" },
] as const;

function currencySymbol(currency: string): string {
  if (currency === "EUR") return "€";
  if (currency === "GBP") return "£";
  return "$";
}

function fmtMoney(currency: string, raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return "—";
  const r = parseDecimal(raw);
  if (r === null) return raw;
  const c = ratToCents(r);
  const neg = c < 0n;
  const abs = neg ? -c : c;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${neg ? "-" : ""}${currencySymbol(currency)}${whole}.${frac}`;
}

function absCentsOf(raw: string | null | undefined): bigint {
  if (!raw) return 0n;
  const r = parseDecimal(raw);
  if (!r) return 0n;
  const c = ratToCents(r);
  return c < 0n ? -c : c;
}

function makeEmptyWorkspace(): FundWorkspaceFile {
  return {
    schemaVersion: 1,
    identityStatus: "NOT_VERIFIED",
    approvalLimitUsd: "50000.00",
    activeTermsVersion: 1,
    activeBillVersion: 0,
    termsVersions: [
      {
        version: 1,
        savedAt: new Date().toISOString(),
        savedBy: "Local Controller",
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
          step_down_date: "2026-08-15",
          day_count: "ACT/365",
          basis_level: "SECURITY_LEVEL",
          fee_line_basis: "NET",
          rounding_tolerance_per_lp: "0.05",
          rounding_tolerance_fund: "0.50",
          partners: [],
          portfolio_fee_items: [],
        },
        sources: Object.fromEntries(
          CONFIRMED_TERM_KEYS.map((k) => [k.key, { document: "", page: "", confirmed: false }]),
        ),
      },
    ],
    billVersions: [],
    decisions: {},
    signOffs: [],
    log: [],
  };
}

export function App() {
  const [view, setView] = useState<View>("overview");
  const [actor, setActor] = useState("Local Controller");
  const [secondActor, setSecondActor] = useState("Second Reviewer");
  const [ws, setWs] = useState<FundWorkspaceFile>(() => makeEmptyWorkspace());
  const [chainCheck, setChainCheck] = useState<ChainCheckResult>({
    ok: true,
    message: "Log is empty (no entries recorded yet).",
  });
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [billText, setBillText] = useState("");
  const [investorText, setInvestorText] = useState("");
  const [selectedItem, setSelectedItem] = useState<NoticeVerificationItem | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [historyTermsView, setHistoryTermsView] = useState<number | null>(null);
  const [historyBillView, setHistoryBillView] = useState<number | null>(null);
  const [verifiedClaim, setVerifiedClaim] = useState<VerifiedIdentityClaim | null>(null);
  const [ssoProvider, setSsoProvider] = useState<IdentityProvider>("GOOGLE_WORKSPACE");
  const [ssoClientId, setSsoClientId] = useState(
    "689785814111-0848v4s7icn7r638o4vuh4gkftsavolr.apps.googleusercontent.com",
  );
  const [ssoIssuer, setSsoIssuer] = useState("");
  const [ssoAuthorizeEndpoint, setSsoAuthorizeEndpoint] = useState("");
  const [ssoRedirectUri, setSsoRedirectUri] = useState(
    () => (typeof window !== "undefined" ? `${window.location.origin}/` : ""),
  );
  const [ssoAuthUrl, setSsoAuthUrl] = useState("");
  const [ssoJwt, setSsoJwt] = useState("");
  const [ssoJwks, setSsoJwks] = useState("");
  const [tsaMode, setTsaMode] = useState<"MANUAL" | "RELAY">("MANUAL");
  const [tsAnchor, setTsAnchor] = useState<TimestampAnchor | null>(null);

  const activeTermsVer: TermsVersion =
    ws.termsVersions.find((v) => v.version === ws.activeTermsVersion) ?? ws.termsVersions[0]!;
  const activeBillVer: BillVersion | null =
    ws.billVersions.find((v) => v.version === ws.activeBillVersion) ?? null;

  const isSigned = ws.signOffs.some(
    (s) => s.termsVersion === ws.activeTermsVersion && s.billVersion === ws.activeBillVersion,
  );

  const unconfirmedKeys = CONFIRMED_TERM_KEYS.filter(
    (k) => !activeTermsVer.sources[k.key]?.confirmed,
  );

  const termsCheck = useMemo(() => {
    try {
      return computePeriodFees(activeTermsVer.terms);
    } catch (err) {
      return {
        status: "NOT_MODELLED" as const,
        notModelled: [
          {
            field: "terms",
            value: "",
            reason: err instanceof Error ? err.message : String(err),
          },
        ],
        partners: [],
      };
    }
  }, [activeTermsVer.terms]);

  const report: NoticeVerificationReport | null = useMemo(() => {
    if (!activeBillVer || activeBillVer.items.length === 0) return null;
    if (unconfirmedKeys.length > 0) return null;
    if (termsCheck.status === "NOT_MODELLED") return null;
    try {
      return verifyFeeNotice(activeTermsVer.terms, activeBillVer.items);
    } catch {
      return null;
    }
  }, [activeBillVer, activeTermsVer.terms, unconfirmedKeys.length, termsCheck.status]);

  useEffect(() => {
    void verifyChain(ws.log).then(setChainCheck);
  }, [ws.log]);

  const approvalLimitCents = absCentsOf(ws.approvalLimitUsd);

  const disagreements = report
    ? report.items.filter((i) => i.coverageStatus === "DISAGREEMENT")
    : [];

  const allDisagreementsResolved = disagreements.every((item) => {
    const dec = ws.decisions[item.itemId];
    if (!dec) return false;
    const needsSecond = absCentsOf(item.variance) > approvalLimitCents;
    if (needsSecond && !dec.secondApprover) return false;
    return true;
  });

  async function mutateWithLog(
    action: string,
    oldValue: string,
    newValue: string,
    updater: (prev: FundWorkspaceFile) => FundWorkspaceFile,
  ) {
    const nextLog = await appendLogEntry(ws.log, actor, action, oldValue, newValue);
    setWs((prev) => ({ ...updater(prev), log: nextLog }));
  }

  async function loadSampleFund() {
    setErrorMsg(null);
    let log = await appendLogEntry([], actor, "LOAD_SAMPLE_TERMS", "empty", `${SAMPLE_TERMS.fund_name} v1`);
    log = await appendLogEntry(log, actor, "LOAD_SAMPLE_BILL", "none", "Q3 2026 sample bill ($504,109.59)");
    setWs({
      schemaVersion: 1,
      identityStatus: "NOT_VERIFIED",
      approvalLimitUsd: "50000.00",
      activeTermsVersion: 1,
      activeBillVersion: 1,
      termsVersions: [
        {
          version: 1,
          savedAt: new Date().toISOString(),
          savedBy: actor,
          terms: SAMPLE_TERMS,
          sources: SAMPLE_SOURCES,
        },
      ],
      billVersions: [
        {
          version: 1,
          savedAt: new Date().toISOString(),
          savedBy: actor,
          fileName: "sample_q3_2026_bill.csv",
          totalReported: "504109.59",
          items: SAMPLE_BILL,
        },
      ],
      decisions: {},
      signOffs: [],
      log,
    });
    setBannerMsg("Loaded invented sample fund (Northstar Buyout IV, Q3 2026). All data stays in this browser.");
    setView("results");
  }

  function updateDraftTerm(patch: Partial<FeeTermSheetInput>, changedField?: string) {
    if (isSigned) {
      setErrorMsg("This quarter is signed. Reopen it from History & Versions to create a new version.");
      return;
    }
    setWs((prev) => ({
      ...prev,
      termsVersions: prev.termsVersions.map((tv) =>
        tv.version === prev.activeTermsVersion
          ? {
              ...tv,
              terms: { ...tv.terms, ...patch },
              sources: changedField
                ? {
                    ...tv.sources,
                    [changedField]: {
                      ...(tv.sources[changedField] ?? { document: "", page: "", confirmed: false }),
                      confirmed: false,
                    },
                  }
                : tv.sources,
            }
          : tv,
      ),
    }));
  }

  async function saveNewTermsVersion() {
    setErrorMsg(null);
    const nextVer = Math.max(...ws.termsVersions.map((v) => v.version)) + 1;
    const snap: TermsVersion = {
      version: nextVer,
      savedAt: new Date().toISOString(),
      savedBy: actor,
      terms: activeTermsVer.terms,
      sources: activeTermsVer.sources,
    };
    await mutateWithLog(
      "SAVE_TERMS_VERSION",
      `v${activeTermsVer.version}`,
      `v${nextVer}`,
      (prev) => ({
        ...prev,
        activeTermsVersion: nextVer,
        termsVersions: [...prev.termsVersions, snap],
      }),
    );
    setBannerMsg(`Saved terms as version v${nextVer}. Earlier versions stay readable in History & Versions.`);
  }

  function updateSource(key: string, patch: Partial<TermSourceRef>) {
    if (isSigned) return;
    setWs((prev) => ({
      ...prev,
      termsVersions: prev.termsVersions.map((tv) =>
        tv.version === prev.activeTermsVersion
          ? {
              ...tv,
              sources: {
                ...tv.sources,
                [key]: {
                  ...(tv.sources[key] ?? { document: "", page: "", confirmed: false }),
                  ...patch,
                  ...(patch.confirmed
                    ? { confirmedBy: actor, confirmedAt: new Date().toISOString() }
                    : {}),
                },
              },
            }
          : tv,
      ),
    }));
  }

  async function handleInvestorsCsv(text: string) {
    setErrorMsg(null);
    const parsed = parseInvestorsCsv(text);
    if (!parsed.ok) {
      setErrorMsg(parsed.error.message);
      return;
    }
    await mutateWithLog(
      "LOAD_INVESTORS_CSV",
      `${activeTermsVer.terms.partners?.length ?? 0} investors`,
      `${parsed.items.length} investors`,
      (prev) => ({
        ...prev,
        termsVersions: prev.termsVersions.map((tv) =>
          tv.version === prev.activeTermsVersion
            ? { ...tv, terms: { ...tv.terms, partners: parsed.items } }
            : tv,
        ),
      }),
    );
    setBannerMsg(`Loaded ${parsed.items.length} investor(s) from CSV.`);
  }

  async function handleInvestorsFile(file: File) {
    if (/\.(xlsx|xls)$/i.test(file.name)) {
      setErrorMsg(null);
      const parsed = await parseInvestorsWorkbook(await file.arrayBuffer());
      if (!parsed.ok) {
        setErrorMsg(parsed.error.message);
        return;
      }
      await mutateWithLog(
        "LOAD_INVESTORS_XLSX",
        `${activeTermsVer.terms.partners?.length ?? 0} investors`,
        `${parsed.items.length} investors (${file.name}, sheet ${parsed.sheetName ?? "1"})`,
        (prev) => ({
          ...prev,
          termsVersions: prev.termsVersions.map((tv) =>
            tv.version === prev.activeTermsVersion
              ? { ...tv, terms: { ...tv.terms, partners: parsed.items } }
              : tv,
          ),
        }),
      );
      setBannerMsg(`Loaded ${parsed.items.length} investor(s) from ${file.name} (sheet "${parsed.sheetName ?? ""}").`);
      return;
    }
    await handleInvestorsCsv(await file.text());
  }

  async function handleBillFile(file: File) {
    if (/\.(xlsx|xls)$/i.test(file.name)) {
      setErrorMsg(null);
      if (isSigned) {
        setErrorMsg("This quarter is signed. Reopen it from History & Versions before loading a new bill.");
        return;
      }
      const parsed = await parseBillWorkbook(await file.arrayBuffer());
      if (!parsed.ok) {
        setErrorMsg(parsed.error.message);
        return;
      }
      const nextVer = ws.billVersions.length > 0 ? Math.max(...ws.billVersions.map((b) => b.version)) + 1 : 1;
      const bill: BillVersion = {
        version: nextVer,
        savedAt: new Date().toISOString(),
        savedBy: actor,
        fileName: `${file.name} (${parsed.sheetName ?? "Sheet1"})`,
        totalReported: parsed.totalCents ?? "0.00",
        items: parsed.items,
      };
      await mutateWithLog(
        "LOAD_BILL_XLSX",
        ws.activeBillVersion ? `v${ws.activeBillVersion}` : "none",
        `v${nextVer} (${bill.fileName}, ${parsed.items.length} lines, total ${bill.totalReported})`,
        (prev) => ({
          ...prev,
          activeBillVersion: nextVer,
          billVersions: [...prev.billVersions, bill],
        }),
      );
      setBannerMsg(`Loaded bill v${nextVer} from ${bill.fileName} (${parsed.items.length} line(s), total ${fmtMoney(activeTermsVer.terms.currency ?? "USD", bill.totalReported)}).`);
      setView("results");
      return;
    }
    await handleBillCsv(await file.text(), file.name);
  }

  async function exportTimestampRequest() {
    setErrorMsg(null);
    if (ws.log.length === 0) {
      setErrorMsg("No log entries yet to timestamp.");
      return;
    }
    const tip = ws.log[ws.log.length - 1]!;
    const { tsqBytes, anchor } = await buildRfc3161Request(tip.hash, tip.seq);
    setTsAnchor(anchor);
    downloadBinaryFile(tsqBytes, `${activeTermsVer.terms.fund_id}-seq${tip.seq}.tsq`);
    setBannerMsg(`Exported RFC 3161 request (.tsq) containing only the 32-byte SHA-256 fingerprint of log entry #${tip.seq}.`);
  }

  async function importTimestampReceipt(file: File) {
    setErrorMsg(null);
    if (!tsAnchor) {
      setErrorMsg("Export a .tsq timestamp request first before importing a .tsr receipt.");
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const check = await checkReceiptMatchesImprint(bytes, tsAnchor.imprintSha256Hex);
    if (!check.matches) {
      setErrorMsg(`Receipt ${file.name} does NOT match log entry #${tsAnchor.seq} fingerprint (${tsAnchor.imprintSha256Hex.slice(0, 12)}…).`);
      return;
    }
    const updated: TimestampAnchor = {
      ...tsAnchor,
      receiptFileName: file.name,
      receiptSha256Hex: check.receiptSha256Hex,
      verifiedMatch: true,
    };
    setTsAnchor(updated);
    await mutateWithLog(
      "ATTACH_TIMESTAMP_RECEIPT",
      `seq #${tsAnchor.seq}: unanchored`,
      `seq #${tsAnchor.seq}: ${file.name} (sha256 ${check.receiptSha256Hex.slice(0, 12)}…)`,
      (prev) => prev,
    );
    setBannerMsg(`Receipt ${file.name} matches log entry #${tsAnchor.seq} SHA-256 imprint.`);
  }

  async function verifyLocalSsoToken() {
    setErrorMsg(null);
    const res = await verifyIdTokenLocally(ssoJwt, ssoJwks, {
      provider: ssoProvider,
      clientId: ssoClientId,
      issuer: ssoIssuer,
    });
    if (!res.ok) {
      setVerifiedClaim(null);
      setErrorMsg(`Identity verification failed: ${res.reason}`);
      return;
    }
    setVerifiedClaim(res.claim);
    setActor(res.claim.name || res.claim.email);
    await mutateWithLog(
      "VERIFY_SSO_IDENTITY",
      "NOT_VERIFIED",
      `${res.claim.provider}: ${res.claim.email || res.claim.sub}`,
      (prev) => prev,
    );
    setBannerMsg(`Verified identity locally via RS256: ${res.claim.email || res.claim.sub}.`);
  }

  async function preparePkceChallenge() {
    setErrorMsg(null);
    const pkce = await generatePkceSession();
    if (ssoAuthorizeEndpoint.trim() && ssoClientId.trim() && ssoRedirectUri.trim()) {
      try {
        const url = buildPkceAuthorizeUrl(
          {
            provider: ssoProvider,
            clientId: ssoClientId,
            issuer: ssoIssuer,
            authorizeEndpoint: ssoAuthorizeEndpoint,
            redirectUri: ssoRedirectUri,
          },
          pkce,
        );
        setSsoAuthUrl(url);
        setBannerMsg(`Built PKCE S256 sign-in URL for ${ssoProvider}. Open it in your separate auth window (no fund data is sent).`);
        return;
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
        return;
      }
    }
    setSsoAuthUrl("");
    setBannerMsg(`Generated local PKCE S256 challenge (${pkce.challenge.slice(0, 16)}…) with nonce (${pkce.nonce.slice(0, 12)}…). Enter authorizeEndpoint, clientId, and redirectUri to build the full sign-in URL.`);
  }

  async function handleBillCsv(text: string, fileName: string) {
    setErrorMsg(null);
    if (isSigned) {
      setErrorMsg("This quarter is signed. Reopen it from History & Versions before loading a new bill.");
      return;
    }
    const parsed = parseBillCsv(text);
    if (!parsed.ok) {
      setErrorMsg(parsed.error.message);
      return;
    }
    const nextVer = ws.billVersions.length > 0 ? Math.max(...ws.billVersions.map((b) => b.version)) + 1 : 1;
    const bill: BillVersion = {
      version: nextVer,
      savedAt: new Date().toISOString(),
      savedBy: actor,
      fileName,
      totalReported: parsed.totalCents ?? "0.00",
      items: parsed.items,
    };
    await mutateWithLog(
      "LOAD_BILL_CSV",
      ws.activeBillVersion ? `v${ws.activeBillVersion}` : "none",
      `v${nextVer} (${fileName}, ${parsed.items.length} lines, total ${bill.totalReported})`,
      (prev) => ({
        ...prev,
        activeBillVersion: nextVer,
        billVersions: [...prev.billVersions, bill],
      }),
    );
    setBannerMsg(`Loaded bill v${nextVer} (${parsed.items.length} line(s), total ${fmtMoney(activeTermsVer.terms.currency ?? "USD", bill.totalReported)}).`);
    setView("results");
  }

  async function recordDecision(item: NoticeVerificationItem, action: DecisionAction) {
    setErrorMsg(null);
    const oldDec = ws.decisions[item.itemId]?.action ?? "NONE";
    const dec: LineDecision = {
      itemId: item.itemId,
      action,
      note: decisionNote.trim(),
      decidedBy: actor,
      decidedAt: new Date().toISOString(),
    };
    await mutateWithLog(
      "RECORD_DECISION",
      `${item.itemId}: ${oldDec}`,
      `${item.itemId}: ${action}${dec.note ? ` (${dec.note})` : ""}`,
      (prev) => ({
        ...prev,
        decisions: { ...prev.decisions, [item.itemId]: dec },
      }),
    );
    setDecisionNote("");
    setBannerMsg(`Recorded decision ${action} for ${item.partnerId}.`);
  }

  async function approveWithSecondPerson(item: NoticeVerificationItem) {
    setErrorMsg(null);
    if (!secondActor.trim() || secondActor.trim().toLowerCase() === actor.trim().toLowerCase()) {
      setErrorMsg("Second-person approval requires a different name from the controller.");
      return;
    }
    const existing = ws.decisions[item.itemId];
    if (!existing) {
      setErrorMsg("Record a decision first before approving.");
      return;
    }
    const pk = await signApprovalWithPasskey(item.itemId, secondActor.trim());
    const updated: LineDecision = {
      ...existing,
      secondApprover: secondActor.trim(),
      secondApprovedAt: new Date().toISOString(),
      passkeyCredentialId: pk.credentialId,
    };
    const nextLog = await appendLogEntry(
      ws.log,
      secondActor.trim(),
      "SECOND_PERSON_APPROVAL",
      `${item.itemId}: awaiting approval`,
      `${item.itemId}: approved by ${secondActor.trim()} (${pk.signed ? `passkey ${pk.credentialId}` : "no passkey"})`,
    );
    setWs((prev) => ({
      ...prev,
      decisions: { ...prev.decisions, [item.itemId]: updated },
      log: nextLog,
    }));
    setBannerMsg(`Approved by ${secondActor.trim()}. ${pk.message}`);
  }

  async function signOffQuarter() {
    setErrorMsg(null);
    if (!report || !allDisagreementsResolved || !chainCheck.ok) {
      setErrorMsg("Cannot sign off until every difference is resolved, approved, and the history chain is intact.");
      return;
    }
    const pk = await signApprovalWithPasskey("Quarter sign-off", actor.trim());
    const signOff = {
      version: ws.signOffs.length + 1,
      signedBy: actor.trim(),
      signedAt: new Date().toISOString(),
      passkeyCredentialId: pk.credentialId,
      termsVersion: ws.activeTermsVersion,
      billVersion: ws.activeBillVersion,
    };
    await mutateWithLog(
      "SIGN_OFF_QUARTER",
      "OPEN",
      `SIGNED (terms v${signOff.termsVersion}, bill v${signOff.billVersion})${pk.signed ? ` passkey=${pk.credentialId}` : ""}`,
      (prev) => ({ ...prev, signOffs: [...prev.signOffs, signOff] }),
    );
    setBannerMsg(`Quarter signed off. ${pk.message}`);
  }

  async function reopenSignedQuarter() {
    const nextTermsVer = Math.max(...ws.termsVersions.map((v) => v.version)) + 1;
    const copy: TermsVersion = {
      version: nextTermsVer,
      savedAt: new Date().toISOString(),
      savedBy: actor,
      terms: structuredClone(activeTermsVer.terms),
      sources: structuredClone(activeTermsVer.sources),
    };
    await mutateWithLog(
      "REOPEN_QUARTER",
      `SIGNED terms v${activeTermsVer.version} / bill v${activeBillVer?.version ?? 0}`,
      `NEW DRAFT terms v${nextTermsVer}`,
      (prev) => ({
        ...prev,
        activeTermsVersion: nextTermsVer,
        reopenedFromVersion: prev.activeTermsVersion,
        termsVersions: [...prev.termsVersions, copy],
      }),
    );
    setBannerMsg(`Reopened as new draft terms v${nextTermsVer}. Previous signed version remains unchanged.`);
  }

  async function handleOpenFile(file: File) {
    setErrorMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as FundWorkspaceFile;
      if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.log)) {
        setErrorMsg("Not a valid Caliper workspace file.");
        return;
      }
      const check = await verifyChain(parsed.log);
      setWs(parsed);
      setChainCheck(check);
      if (!check.ok) {
        setErrorMsg(`WARNING: ${check.message}`);
      } else {
        setBannerMsg(`Opened ${file.name}. ${check.message}`);
      }
    } catch (err) {
      setErrorMsg(`Could not open file: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const adminMessage = useMemo(() => {
    if (!report || disagreements.length === 0) return "";
    const cur = report.currency;
    const lines = [
      `Subject: ${report.fundName} (${report.periodLabel}) — Management Fee Differences`,
      "",
      "Dear Fund Administrator,",
      "",
      `We reconciled the ${report.periodLabel} fee notice against the fund terms and found the following difference(s):`,
      "",
      ...disagreements.map(
        (d) =>
          `- ${d.partnerId}: billed ${fmtMoney(cur, d.reportedAmount)}, expected ${fmtMoney(cur, d.expectedAmount)}, difference ${fmtMoney(cur, d.variance)}. ${d.plainCause ?? d.explanation}`,
      ),
      "",
      "Please review and send a corrected notice or supporting calculation schedule.",
    ];
    return lines.join("\n");
  }, [report, disagreements]);

  async function copyAdminMessage() {
    try {
      await navigator.clipboard.writeText(adminMessage);
      setCopyStatus("Copied to clipboard.");
    } catch {
      setCopyStatus("Clipboard unavailable — select and copy manually.");
    }
  }

  const cur = activeTermsVer.terms.currency ?? "USD";

  return (
    <div className="shell">
      <aside className="rail">
        <div className="brand">
          <span className="brand-mark">C</span>
          <span>Caliper</span>
        </div>

        <button className="nav-item" aria-current={view === "overview" ? "page" : undefined} onClick={() => setView("overview")}>
          Overview
        </button>
        <button className="nav-item" aria-current={view === "setup" ? "page" : undefined} onClick={() => setView("setup")}>
          <span>Fund Setup</span>
          {unconfirmedKeys.length > 0 && <span className="nav-badge">{unconfirmedKeys.length}</span>}
        </button>
        <button className="nav-item" aria-current={view === "bill" ? "page" : undefined} onClick={() => setView("bill")}>
          <span>Load Bill</span>
          <span className="nav-badge muted">{activeBillVer ? `v${activeBillVer.version}` : "—"}</span>
        </button>
        <button className="nav-item" aria-current={view === "results" ? "page" : undefined} onClick={() => setView("results")}>
          <span>Results & Decisions</span>
          {disagreements.length > 0 && <span className="nav-badge">{disagreements.length}</span>}
        </button>
        <button className="nav-item" aria-current={view === "history" ? "page" : undefined} onClick={() => setView("history")}>
          <span>History & Versions</span>
          <span className="nav-badge muted">{ws.log.length}</span>
        </button>

        <div className="rail-meta">
          <div>
            <strong>Identity:</strong> {verifiedClaim ? `verified (${verifiedClaim.email || verifiedClaim.sub})` : "not verified"}
          </div>
          <div>
            <strong>Mode:</strong> Local browser only
          </div>
          <div>
            <strong>Chain:</strong> {chainCheck.ok ? "Intact" : "BROKEN"}
          </div>
          <label className="small">
            Controller name
            <input
              style={{ width: "100%", marginTop: 4, minHeight: 30, padding: "2px 6px" }}
              value={actor}
              onChange={(e) => setActor(e.target.value)}
            />
          </label>
        </div>
      </aside>

      <main className="main">
        <div className="topbar">
          <div>
            <h1>{activeTermsVer.terms.fund_name}</h1>
            <p className="muted small">
              {activeTermsVer.terms.period_label} · Terms v{ws.activeTermsVersion} · Bill{" "}
              {ws.activeBillVersion ? `v${ws.activeBillVersion}` : "not loaded"} ·{" "}
              {isSigned ? "Signed" : "Draft"}
            </p>
          </div>
          <div className="row">
            <button className="btn" onClick={() => void loadSampleFund()}>
              Load Sample (Q3 2026)
            </button>
            <button className="btn" onClick={() => downloadWorkspaceFile(ws)}>
              Save Fund File
            </button>
            <label className="btn" style={{ cursor: "pointer" }}>
              Open Fund File
              <input
                type="file"
                accept=".json"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleOpenFile(f);
                  e.currentTarget.value = "";
                }}
              />
            </label>
          </div>
        </div>

        <div className="stack">
          <div className={`banner ${verifiedClaim ? "ok" : "warn"}`}>
            {verifiedClaim ? (
              <><strong>Identity verified locally:</strong> {verifiedClaim.email || verifiedClaim.sub} ({verifiedClaim.provider}, RS256 signature verified against pinned JWKS). Fund data never leaves this computer.</>
            ) : (
              <><strong>Identity: not verified.</strong> Typed names are recorded locally in the append-only log, not proven by SSO. Fund data never leaves this computer.</>
            )}
          </div>

          {!chainCheck.ok && (
            <div className="banner err">
              <strong>History integrity check failed:</strong> {chainCheck.message}
            </div>
          )}
          {errorMsg && <div className="banner err">{errorMsg}</div>}
          {bannerMsg && <div className="banner ok">{bannerMsg}</div>}

          {view === "overview" && (
            <div className="stack">
              <div className="kpi-grid">
                <div className="kpi">
                  <div className="kpi-label">Billed total</div>
                  <div className="kpi-val">{report ? fmtMoney(cur, report.totalReported) : "—"}</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">Expected total</div>
                  <div className="kpi-val">{report ? fmtMoney(cur, report.totalExpected) : "—"}</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">Material difference</div>
                  <div className="kpi-val">{report ? fmtMoney(cur, report.totalMaterialVariance) : "—"}</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">Status</div>
                  <div className="kpi-val" style={{ fontSize: 16 }}>
                    {isSigned
                      ? "Signed"
                      : !report
                        ? "Not evaluated"
                        : report.status === "VERIFIED"
                          ? "Matched"
                          : report.status}
                  </div>
                </div>
              </div>

              <div className="card">
                <h2>Workflow</h2>
                <p className="muted small" style={{ marginBottom: 12 }}>
                  1. Enter terms and confirm each document & page in Fund Setup. 2. Load the administrator fee bill CSV. 3. Review differences and open any figure for its working. 4. Record decisions, obtain second-person approval above the fund limit ({fmtMoney(cur, ws.approvalLimitUsd)}), and sign off.
                </p>
                <div className="row">
                  <button className="btn primary" onClick={() => setView("setup")}>
                    Go to Fund Setup
                  </button>
                  <button className="btn" onClick={() => setView("results")}>
                    View Results & Decisions
                  </button>
                </div>
              </div>
            </div>
          )}

          {view === "setup" && (
            <div className="stack">
              <div className="card">
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
                  <h2>Fund terms & document confirmation</h2>
                  <button className="btn" disabled={isSigned} onClick={() => void saveNewTermsVersion()}>
                    Save as New Terms Version
                  </button>
                </div>

                {termsCheck.status === "NOT_MODELLED" && (
                  <div className="banner err" style={{ marginBottom: 12 }}>
                    <strong>Stopped — not modelled:</strong>{" "}
                    {termsCheck.notModelled.map((n) => `${n.field} (${n.reason})`).join(" ")}
                  </div>
                )}

                <div className="term-grid">
                  <div className="term-card">
                    <div className="field">
                      <label>Fund ID</label>
                      <input
                        value={activeTermsVer.terms.fund_id}
                        disabled={isSigned}
                        onChange={(e) => updateDraftTerm({ fund_id: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label>Fund name</label>
                      <input
                        value={activeTermsVer.terms.fund_name}
                        disabled={isSigned}
                        onChange={(e) => updateDraftTerm({ fund_name: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label>Second-person approval limit ({cur})</label>
                      <input
                        value={ws.approvalLimitUsd}
                        disabled={isSigned}
                        onChange={(e) => setWs((prev) => ({ ...prev, approvalLimitUsd: e.target.value }))}
                      />
                    </div>
                  </div>

                  {CONFIRMED_TERM_KEYS.map(({ key, label }) => {
                    const src = activeTermsVer.sources[key] ?? { document: "", page: "", confirmed: false };
                    const val = String((activeTermsVer.terms as unknown as Record<string, unknown>)[key] ?? "");
                    return (
                      <div className={`term-card ${src.confirmed ? "" : "unconfirmed"}`} key={key}>
                        <div className="field">
                          <label>{label}</label>
                          {key === "currency" ? (
                            <select
                              value={val}
                              disabled={isSigned}
                              onChange={(e) => updateDraftTerm({ currency: e.target.value }, key)}
                            >
                              <option value="USD">USD</option>
                              <option value="EUR">EUR</option>
                              <option value="GBP">GBP</option>
                            </select>
                          ) : key === "day_count" ? (
                            <select
                              value={val}
                              disabled={isSigned}
                              onChange={(e) =>
                                updateDraftTerm(
                                  { day_count: e.target.value as FeeTermSheetInput["day_count"] },
                                  key,
                                )
                              }
                            >
                              <option value="ACT/365">ACT/365</option>
                              <option value="ACT/360">ACT/360</option>
                              <option value="ACT/ACT">ACT/ACT</option>
                              <option value="30/360">30/360</option>
                              <option value="QUARTERLY_1_4">QUARTERLY_1_4</option>
                            </select>
                          ) : key === "fee_basis_pre_step_down" || key === "fee_basis_post_step_down" ? (
                            <select
                              value={val}
                              disabled={isSigned}
                              onChange={(e) =>
                                updateDraftTerm(
                                  { [key]: e.target.value as FeeBasisType },
                                  key,
                                )
                              }
                            >
                              <option value="COMMITTED_CAPITAL">COMMITTED_CAPITAL</option>
                              <option value="INVESTED_CAPITAL">INVESTED_CAPITAL</option>
                              <option value="NET_INVESTED_CAPITAL">NET_INVESTED_CAPITAL (not modelled)</option>
                              <option value="NAV">NAV (not modelled)</option>
                            </select>
                          ) : (
                            <input
                              value={val}
                              disabled={isSigned}
                              onChange={(e) =>
                                updateDraftTerm({ [key]: e.target.value } as Partial<FeeTermSheetInput>, key)
                              }
                            />
                          )}
                        </div>
                        <div className="doc-row">
                          <div className="field">
                            <label>Source document</label>
                            <input
                              placeholder="e.g. LPA 2024"
                              value={src.document}
                              disabled={isSigned}
                              onChange={(e) => updateSource(key, { document: e.target.value })}
                            />
                          </div>
                          <div className="field">
                            <label>Page</label>
                            <input
                              placeholder="42"
                              value={src.page}
                              disabled={isSigned}
                              onChange={(e) => updateSource(key, { page: e.target.value })}
                            />
                          </div>
                        </div>
                        <label className="confirm-check">
                          <input
                            type="checkbox"
                            checked={src.confirmed}
                            disabled={isSigned || !src.document.trim()}
                            onChange={(e) => updateSource(key, { confirmed: e.target.checked })}
                          />
                          <span>
                            {src.confirmed
                              ? `Confirmed${src.confirmedBy ? ` by ${src.confirmedBy}` : ""}`
                              : "Confirm term & source"}
                          </span>
                        </label>
                      </div>
                    );
                  })}

                  <div className="term-card">
                    <div className="field">
                      <label>Step-down trigger</label>
                      <select
                        value={activeTermsVer.terms.step_down_trigger ?? "INVESTMENT_PERIOD_END"}
                        disabled={isSigned}
                        onChange={(e) =>
                          updateDraftTerm({ step_down_trigger: e.target.value as StepDownTrigger })
                        }
                      >
                        <option value="NONE">NONE</option>
                        <option value="INVESTMENT_PERIOD_END">INVESTMENT_PERIOD_END</option>
                        <option value="COMMITMENT_EXPIRY_DATE">COMMITMENT_EXPIRY_DATE</option>
                        <option value="SUCCESSOR_FUND_CLOSE">SUCCESSOR_FUND_CLOSE</option>
                      </select>
                    </div>
                    <div className="field">
                      <label>Fee line shown on bill</label>
                      <select
                        value={activeTermsVer.terms.fee_line_basis ?? ""}
                        disabled={isSigned}
                        onChange={(e) =>
                          updateDraftTerm({
                            fee_line_basis: (e.target.value || null) as FeeTermSheetInput["fee_line_basis"],
                          })
                        }
                      >
                        <option value="">Not stated</option>
                        <option value="NET">NET (after offset)</option>
                        <option value="GROSS">GROSS (before offset)</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>

              <div className="card">
                <h2>Investors & commitments (CSV)</h2>
                <p className="muted small" style={{ marginBottom: 10 }}>
                  Required columns: <span className="mono">partner_id,commitment_usd</span>. Optional: <span className="mono">partner_name,is_gp,fee_exempt,fee_discount_pct,fee_rate_override,excused_deal_ids,prior_offset_carryforward</span>.
                </p>
                <div className="row" style={{ marginBottom: 10 }}>
                  <label className="btn">
                    Upload Investors (CSV / Excel)
                    <input
                      type="file"
                      accept=".csv,text/csv,.xlsx,.xls"
                      style={{ display: "none" }}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) await handleInvestorsFile(f);
                        e.currentTarget.value = "";
                      }}
                    />
                  </label>
                  <button className="btn" onClick={() => void handleInvestorsCsv(investorText)}>
                    Load Pasted CSV
                  </button>
                </div>
                <div className="field">
                  <textarea
                    placeholder="partner_id,partner_name,commitment_usd&#10;LP-02,Harbor State Pension,100000000.00"
                    value={investorText}
                    onChange={(e) => setInvestorText(e.target.value)}
                  />
                </div>
                {(activeTermsVer.terms.partners?.length ?? 0) > 0 && (
                  <div className="table-wrap" style={{ marginTop: 12 }}>
                    <table>
                      <thead>
                        <tr>
                          <th>Partner ID</th>
                          <th>Name</th>
                          <th className="num">Commitment</th>
                          <th className="num">Discount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeTermsVer.terms.partners!.map((p) => (
                          <tr key={p.partner_id}>
                            <td className="mono">{p.partner_id}</td>
                            <td>{p.partner_name ?? ""}</td>
                            <td className="num">{fmtMoney(cur, String(p.commitment_usd))}</td>
                            <td className="num">{String(p.fee_discount_pct ?? "0")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {view === "bill" && (
            <div className="card stack">
              <h2>Load administrator fee bill (CSV / Excel)</h2>
              <p className="muted small">
                Required columns: <span className="mono">partner_id,reported_amount</span>. Optional: <span className="mono">item_id,partner_name,category,deal_id,description</span>. Accepts <span className="mono">.csv</span>, <span className="mono">.xlsx</span>, and <span className="mono">.xls</span>. If a <span className="mono">TOTAL</span> row is present, the entire file is rejected unless all rows add up exactly to it.
              </p>
              <div className="row">
                <label className="btn primary">
                  Upload Bill (CSV / Excel)
                  <input
                    type="file"
                    accept=".csv,text/csv,.xlsx,.xls"
                    style={{ display: "none" }}
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) await handleBillFile(f);
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
                <button className="btn" onClick={() => void handleBillCsv(billText, "pasted_bill.csv")}>
                  Load Pasted Bill CSV
                </button>
              </div>
              <div className="field">
                <textarea
                  placeholder="item_id,partner_id,category,reported_amount,description&#10;L-1,LP-02,MANAGEMENT_FEE,504109.59,Q3 2026 fee&#10;TOTAL,TOTAL,MANAGEMENT_FEE,504109.59,"
                  value={billText}
                  onChange={(e) => setBillText(e.target.value)}
                />
              </div>
              {activeBillVer && (
                <div className="small muted">
                  Active bill: <strong>v{activeBillVer.version}</strong> ({activeBillVer.fileName}) · {activeBillVer.items.length} line(s) · Sum {fmtMoney(cur, activeBillVer.totalReported)}
                </div>
              )}
            </div>
          )}

          {view === "results" && (
            <div className="stack">
              {unconfirmedKeys.length > 0 && (
                <div className="banner warn">
                  <strong>Check blocked:</strong> confirm all {unconfirmedKeys.length} remaining term(s) with document and page in Fund Setup before running the fee check ({unconfirmedKeys.map((k) => k.label).join(", ")}).
                </div>
              )}
              {termsCheck.status === "NOT_MODELLED" && (
                <div className="banner err">
                  <strong>Stopped — not modelled:</strong>{" "}
                  {termsCheck.notModelled.map((n) => `${n.field}: ${n.reason}`).join(" | ")}
                </div>
              )}
              {!activeBillVer && (
                <div className="banner">Load a fee bill CSV (or click Load Sample) to see the investor-by-investor comparison.</div>
              )}

              {report && (
                <>
                  <div className="card">
                    <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
                      <h2>Results by investor</h2>
                      <div className="row">
                        <span className={`tag ${report.disagreementCount > 0 ? "over" : report.status === "VERIFIED" ? "ok" : "jud"}`}>
                          {report.status}
                        </span>
                        {!isSigned ? (
                          <button
                            className="btn primary"
                            disabled={!allDisagreementsResolved || !chainCheck.ok}
                            onClick={() => void signOffQuarter()}
                          >
                            Sign Off Quarter
                          </button>
                        ) : (
                          <span className="tag ok">Signed</span>
                        )}
                      </div>
                    </div>

                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Investor</th>
                            <th>Category</th>
                            <th className="num">Billed</th>
                            <th className="num">Correct</th>
                            <th className="num">Difference</th>
                            <th>Status / Cause</th>
                            <th>Decision</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {report.items.map((item) => {
                            const dec = ws.decisions[item.itemId];
                            const needsSecond =
                              item.coverageStatus === "DISAGREEMENT" &&
                              absCentsOf(item.variance) > approvalLimitCents;
                            return (
                              <tr key={item.itemId}>
                                <td className="mono">{item.partnerId}</td>
                                <td>{item.category}</td>
                                <td className="num">{fmtMoney(cur, item.reportedAmount)}</td>
                                <td className="num">{fmtMoney(cur, item.expectedAmount)}</td>
                                <td className="num">{fmtMoney(cur, item.variance)}</td>
                                <td>
                                  <span
                                    className={`tag ${
                                      item.coverageStatus === "DISAGREEMENT"
                                        ? "over"
                                        : item.coverageStatus === "VERIFIED_FULL"
                                          ? "ok"
                                          : "jud"
                                    }`}
                                  >
                                    {item.coverageStatus}
                                  </span>
                                  {item.plainCause && <div className="small muted">{item.plainCause}</div>}
                                </td>
                                <td>
                                  {dec ? (
                                    <div className="small">
                                      <strong>{dec.action}</strong>
                                      {needsSecond && !dec.secondApprover && (
                                        <div style={{ color: "var(--over)" }}>Needs 2nd approval</div>
                                      )}
                                      {dec.secondApprover && (
                                        <div style={{ color: "var(--ok)" }}>
                                          Approved: {dec.secondApprover}
                                        </div>
                                      )}
                                    </div>
                                  ) : item.coverageStatus === "DISAGREEMENT" ? (
                                    <span className="small muted">Pending</span>
                                  ) : (
                                    <span className="small muted">—</span>
                                  )}
                                </td>
                                <td className="num">
                                  <button className="btn" onClick={() => setSelectedItem(item)}>
                                    Working & Decide
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {disagreements.length > 0 && (
                    <div className="card stack">
                      <div className="row" style={{ justifyContent: "space-between" }}>
                        <h2>Message to administrator</h2>
                        <button className="btn" onClick={() => void copyAdminMessage()}>
                          Copy Message
                        </button>
                      </div>
                      {copyStatus && <div className="small muted">{copyStatus}</div>}
                      <pre className="mono" style={{ whiteSpace: "pre-wrap", margin: 0, background: "var(--sb)", padding: 12, borderRadius: 8 }}>
                        {adminMessage}
                      </pre>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {view === "history" && (
            <div className="stack">
              <div className="card">
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
                  <h2>Versions</h2>
                  {isSigned && (
                    <button className="btn" onClick={() => void reopenSignedQuarter()}>
                      Reopen Signed Quarter (New Version)
                    </button>
                  )}
                </div>
                <div className="row">
                  <div className="field">
                    <label>Inspect terms version (read-only)</label>
                    <select
                      value={historyTermsView ?? ws.activeTermsVersion}
                      onChange={(e) => setHistoryTermsView(Number(e.target.value))}
                    >
                      {ws.termsVersions.map((v) => (
                        <option key={v.version} value={v.version}>
                          v{v.version} — {v.savedAt.slice(0, 19)} ({v.savedBy})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Inspect bill version (read-only)</label>
                    <select
                      value={historyBillView ?? ws.activeBillVersion}
                      onChange={(e) => setHistoryBillView(Number(e.target.value))}
                    >
                      {ws.billVersions.length === 0 && <option value={0}>No bills loaded</option>}
                      {ws.billVersions.map((v) => (
                        <option key={v.version} value={v.version}>
                          v{v.version} — {v.fileName} ({fmtMoney(cur, v.totalReported)})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                {(() => {
                  const tv = ws.termsVersions.find((v) => v.version === (historyTermsView ?? ws.activeTermsVersion));
                  if (!tv) return null;
                  return (
                    <div className="step-box" style={{ marginTop: 12 }}>
                      <strong>Terms v{tv.version} (read-only)</strong> · {tv.terms.fund_name} · {tv.terms.period_label} · {tv.terms.period_start} to {tv.terms.period_end} · {tv.terms.day_count} · pre {String(tv.terms.annual_fee_rate_pre ?? "")} / post {String(tv.terms.annual_fee_rate_post ?? "")} · step-down {tv.terms.step_down_date ?? "none"} · {tv.terms.partners?.length ?? 0} investor(s)
                    </div>
                  );
                })()}
                {(() => {
                  const bv = ws.billVersions.find((v) => v.version === (historyBillView ?? ws.activeBillVersion));
                  if (!bv) return null;
                  return (
                    <div className="step-box" style={{ marginTop: 8 }}>
                      <strong>Bill v{bv.version} (read-only)</strong> · {bv.fileName} · {bv.items.length} line(s) · total {fmtMoney(cur, bv.totalReported)}
                    </div>
                  );
                })()}
              </div>

              <div className="card stack">
                <h2>RFC 3161 Log Timestamping (fingerprint only)</h2>
                <p className="small muted">
                  Exports a binary <span className="mono">.tsq</span> request containing only the 32-byte SHA-256 fingerprint of the latest log entry hash. Zero fund data leaves this computer.
                </p>
                <div className="field" style={{ maxWidth: 320 }}>
                  <label>Workflow mode</label>
                  <select value={tsaMode} onChange={(e) => setTsaMode(e.target.value as "MANUAL" | "RELAY")}>
                    <option value="MANUAL">Manual .tsq / .tsr file exchange (offline)</option>
                    <option value="RELAY">Owner-hosted relay (submit exported .tsq externally)</option>
                  </select>
                </div>
                <div className="row">
                  <button className="btn" disabled={ws.log.length === 0} onClick={() => void exportTimestampRequest()}>
                    Export .tsq Request
                  </button>
                  <label className="btn" style={{ cursor: tsAnchor ? "pointer" : "not-allowed", opacity: tsAnchor ? 1 : 0.6 }}>
                    Import .tsr Receipt
                    <input
                      type="file"
                      accept=".tsr,.der,application/timestamp-reply"
                      style={{ display: "none" }}
                      disabled={!tsAnchor}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) await importTimestampReceipt(f);
                        e.currentTarget.value = "";
                      }}
                    />
                  </label>
                </div>
                {tsAnchor && (
                  <div className="step-box small">
                    <strong>Entry #{tsAnchor.seq}</strong> · imprint <span className="mono">{tsAnchor.imprintSha256Hex.slice(0, 20)}…</span> · {tsAnchor.verifiedMatch ? `Receipt matched (${tsAnchor.receiptFileName})` : "Awaiting .tsr receipt"}
                  </div>
                )}
              </div>

              <div className="card stack">
                <h2>Local SSO Identity Check (Stage 4, offline JWKS)</h2>
                <p className="small muted">
                  Verifies an RS256 ID token locally against a pinned JWKS JSON snapshot using Web Crypto. Zero network calls are made by this app.
                </p>
                <div className="term-grid">
                  <div className="field">
                    <label>Provider</label>
                    <select value={ssoProvider} onChange={(e) => setSsoProvider(e.target.value as IdentityProvider)}>
                      <option value="ENTRA_ID">Microsoft Entra ID</option>
                      <option value="GOOGLE_WORKSPACE">Google Workspace</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Owner Client ID (audience)</label>
                    <input value={ssoClientId} placeholder="app-client-id" onChange={(e) => setSsoClientId(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Expected Issuer</label>
                    <input value={ssoIssuer} placeholder="issuer claim" onChange={(e) => setSsoIssuer(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Authorize Endpoint (owner-supplied)</label>
                    <input value={ssoAuthorizeEndpoint} placeholder="Registered IdP authorize URL" onChange={(e) => setSsoAuthorizeEndpoint(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Redirect URI (owner-supplied)</label>
                    <input value={ssoRedirectUri} placeholder="Registered SPA redirect URI" onChange={(e) => setSsoRedirectUri(e.target.value)} />
                  </div>
                </div>
                {ssoAuthUrl && (
                  <div className="step-box small mono">{ssoAuthUrl}</div>
                )}
                <div className="field">
                  <label>ID Token (JWT)</label>
                  <textarea value={ssoJwt} placeholder="eyJ..." onChange={(e) => setSsoJwt(e.target.value)} />
                </div>
                <div className="field">
                  <label>Pinned JWKS JSON</label>
                  <textarea value={ssoJwks} placeholder='{"keys":[...]}' onChange={(e) => setSsoJwks(e.target.value)} />
                </div>
                <div className="row">
                  <button className="btn" onClick={() => void preparePkceChallenge()}>
                    Generate PKCE Challenge
                  </button>
                  <button className="btn primary" disabled={!ssoJwt.trim() || !ssoJwks.trim()} onClick={() => void verifyLocalSsoToken()}>
                    Verify ID Token Locally
                  </button>
                </div>
              </div>

              <div className="card">
                <h2>Append-only hash-chained log</h2>
                <p className="small muted" style={{ marginBottom: 10 }}>
                  {chainCheck.message}
                </p>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Who</th>
                        <th>When</th>
                        <th>Action</th>
                        <th>Old → New</th>
                        <th>Prev Hash</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ws.log.map((e) => (
                        <tr key={e.seq}>
                          <td className="mono">{e.seq}</td>
                          <td>{e.who}</td>
                          <td className="mono">{e.when.slice(0, 19)}</td>
                          <td className="mono">{e.action}</td>
                          <td>
                            <span className="muted">{e.oldValue}</span> → <span>{e.newValue}</span>
                          </td>
                          <td className="mono">{e.prevHash.slice(0, 10)}…</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      {selectedItem && (
        <div className="drawer-backdrop" onClick={() => setSelectedItem(null)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2>{selectedItem.partnerId} — Working & Decision</h2>
              <button className="btn" onClick={() => setSelectedItem(null)}>
                Close
              </button>
            </div>
            <p className="small">{selectedItem.explanation}</p>
            <div className="kpi-grid">
              <div className="kpi">
                <div className="kpi-label">Billed</div>
                <div className="kpi-val">{fmtMoney(cur, selectedItem.reportedAmount)}</div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Correct</div>
                <div className="kpi-val">{fmtMoney(cur, selectedItem.expectedAmount)}</div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Difference</div>
                <div className="kpi-val">{fmtMoney(cur, selectedItem.variance)}</div>
              </div>
            </div>

            {selectedItem.partnerWorking && (
              <div className="stack">
                <h3>Calculation working</h3>
                {selectedItem.partnerWorking.working.map((step, i) => (
                  <div className="step-box" key={i}>
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <strong className="mono">{step.outputField}</strong>
                      <strong>{step.result}</strong>
                    </div>
                    <div className="small muted">{step.operation}</div>
                    <div className="small mono" style={{ marginTop: 4 }}>
                      {JSON.stringify(step.inputs)}
                    </div>
                    <div className="small muted" style={{ marginTop: 4 }}>
                      Clause: {step.clauseRef}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {selectedItem.coverageStatus === "DISAGREEMENT" && !isSigned && (
              <div className="card stack">
                <h3>Record decision</h3>
                <div className="field">
                  <label>Note / rationale</label>
                  <input
                    value={decisionNote}
                    onChange={(e) => setDecisionNote(e.target.value)}
                    placeholder="Reason for decision"
                  />
                </div>
                <div className="row">
                  <button className="btn" onClick={() => void recordDecision(selectedItem, "DISPUTE")}>
                    Dispute
                  </button>
                  <button className="btn" onClick={() => void recordDecision(selectedItem, "ASK_ADMIN")}>
                    Ask Admin
                  </button>
                  <button className="btn danger" onClick={() => void recordDecision(selectedItem, "ACCEPT")}>
                    Accept as Billed
                  </button>
                </div>

                {absCentsOf(selectedItem.variance) > approvalLimitCents && (
                  <div className="stack" style={{ borderTop: "1px solid var(--rule)", paddingTop: 12 }}>
                    <p className="small">
                      Difference exceeds fund approval limit ({fmtMoney(cur, ws.approvalLimitUsd)}). Second-person approval is required.
                    </p>
                    <div className="field">
                      <label>Second reviewer name</label>
                      <input
                        value={secondActor}
                        onChange={(e) => setSecondActor(e.target.value)}
                      />
                    </div>
                    <button
                      className="btn primary"
                      disabled={!ws.decisions[selectedItem.itemId]}
                      onClick={() => void approveWithSecondPerson(selectedItem)}
                    >
                      Approve (Second Person + Passkey)
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
