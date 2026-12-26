/* Caliper v0.6.0 — Private Fund Fee & Offset Workbench (Zero innerHTML, Strict CSP) */
"use strict";

const SVG_NS = "http://www.w3.org/2000/svg";
const ICONS = {
  home: "M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  upload: "M12 16V4m0 0-4 4m4-4 4 4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
  alert: "M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z",
  layers: "M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm10 2-4.35-4.35",
  moon: "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z",
  sun: "M12 3v2m0 14v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M3 12h2m14 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  close: "M18 6L6 18M6 6l12 12",
  menu: "M4 6h16M4 12h16M4 18h16",
};

const VIEW_BREADCRUMBS = {
  homeView: "Verification / Overview",
  inboxView: "Verification / Notice Intake",
  exceptionsView: "Verification / Exception Triage",
  fundsView: "Workspace / Funds & Audit Ledger",
};

const STATUS_LABELS = {
  VERIFIED: ["Verified", "pass"],
  DISAGREEMENTS_FOUND: ["Breaks Found", "fail"],
  INCOMPLETE_MISSING_PARTNERS: ["Incomplete — Missing Partners", "fail"],
  NOT_EVALUATED: ["Not Evaluated", "warn"],
};

let activeViewId = "homeView";
let activeCaseId = "TZP_2025";
let activeTermSheet = null;
let activeNoticeItems = [];
let activeReport = null;
let activeHypotheses = [];
let activeExportUrls = { excel: "/api/sec-cases/TZP_2025/report.xlsx", pdf: "/api/sec-cases/TZP_2025/report.pdf" };
let selectedTriageIdx = 0;
let triageFilter = "ALL";
let uploadedFile = null;
let stagedPdfLines = [];
let lastLpaDraft = null;
let anonymizeMode = false;
let currentManifestHash = "";
let currentInquiryPlain = "";
let secCasesCache = [];
let savedFundsCache = [];
let ledgerRunsCache = [];
let signoffsCache = [];
let isDirty = false;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clear(node) {
  while (node && node.firstChild) node.removeChild(node.firstChild);
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
  return node;
}

function renderIcon(name, size = 15) {
  const s = svgEl("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.85" });
  s.appendChild(svgEl("path", { d: ICONS[name] || ICONS.layers, "stroke-linecap": "round", "stroke-linejoin": "round" }));
  return s;
}

function initIcons() {
  document.querySelectorAll("[data-icon]").forEach((host) => {
    clear(host);
    host.appendChild(renderIcon(host.getAttribute("data-icon"), 15));
  });
}

function currSym(currency) {
  return { USD: "$", EUR: "€", GBP: "£" }[String(currency || "USD").toUpperCase()] || "$";
}

function fmtMoney(val, currency = "USD") {
  const num = Number(val || 0);
  const abs = Math.abs(num).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${num < 0 ? "-" : ""}${currSym(currency)}${abs}`;
}

function pill(text, tone = "neutral") {
  return el("span", `pill pill-${tone}`, text);
}

function numCell(text) {
  return { __num: true, val: text };
}

function buildTable(headers, rows) {
  const table = el("table");
  const thead = el("thead");
  const hr = el("tr");
  headers.forEach((h) => {
    const th = el("th", typeof h === "object" && h.num ? "num" : null, typeof h === "object" ? h.label : h);
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  table.appendChild(thead);
  const tbody = el("tbody");
  rows.forEach((row) => {
    const tr = el("tr");
    row.forEach((cell) => {
      const td = el("td");
      if (cell && typeof cell === "object" && cell.__num) {
        td.className = "num";
        td.textContent = String(cell.val);
      } else if (cell instanceof Node) {
        td.appendChild(cell);
      } else {
        td.textContent = cell === null || cell === undefined ? "" : String(cell);
      }
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  return table;
}

function maskFundName(name) {
  return anonymizeMode ? "Confidential Fund" : (name || "");
}

function maskFundId(fid) {
  return anonymizeMode ? "CONFIDENTIAL-FUND" : (fid || "");
}

function maskPartner(pid) {
  return anonymizeMode ? `Redacted-${pid}` : pid;
}

function maskText(text, pid) {
  let out = String(text ?? "");
  if (!anonymizeMode) return out;
  if (pid) out = out.replaceAll(pid, `Redacted-${pid}`);
  if (activeReport?.fund_name) out = out.replaceAll(activeReport.fund_name, "Confidential Fund");
  if (activeReport?.fund_id) out = out.replaceAll(activeReport.fund_id, "CONFIDENTIAL-FUND");
  if (activeTermSheet?.fund_name) out = out.replaceAll(activeTermSheet.fund_name, "Confidential Fund");
  if (activeTermSheet?.fund_id) out = out.replaceAll(activeTermSheet.fund_id, "CONFIDENTIAL-FUND");
  return out;
}

function toast(msg) {
  const stack = document.getElementById("toastStack");
  const t = el("div", "toast", msg);
  stack.appendChild(t);
  setTimeout(() => t.remove(), 3400);
}

function showBanner(msg) {
  const b = document.getElementById("globalErrorBanner");
  if (!msg) { b.classList.add("hidden"); b.textContent = ""; return; }
  b.textContent = msg;
  b.classList.remove("hidden");
}

async function apiFetch(url, options = {}) {
  showBanner("");
  const res = await fetch(url, options);
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { detail: text }; }
  if (!res.ok) {
    const msg = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail || `HTTP ${res.status}`);
    showBanner(msg);
    throw new Error(msg);
  }
  return data;
}

function copyText(text, label) {
  if (!text) return;
  navigator.clipboard?.writeText(text).then(() => toast(`Copied ${label}`)).catch(() => toast(label));
}

function updateBreadcrumb() {
  const base = VIEW_BREADCRUMBS[activeViewId] || activeViewId;
  const activeName = activeReport?.fund_name || activeTermSheet?.fund_name || "";
  const fundLabel = activeName ? ` · ${maskFundName(activeName)}` : "";
  document.getElementById("topBreadcrumb").textContent = `${base}${fundLabel}`;
}

function resetVerificationState() {
  activeReport = null;
  activeHypotheses = [];
  selectedTriageIdx = 0;
  currentManifestHash = "";
  currentInquiryPlain = "";
  const feed = document.getElementById("copilotMessages");
  if (feed) clear(feed);
  updateRailBadges();
}

function buildDefaultNoticeLinesFromTerms(ts) {
  const partners = (ts?.partners || []).filter((p) => !p.fee_exempt && !(ts?.traps?.exclude_gp_commitment_from_fee_base && p.is_gp));
  return partners.map((p, idx) => ({
    item_id: `${ts.fund_id || "LINE"}-${String(idx + 1).padStart(2, "0")}`,
    partner_id: p.partner_id,
    partner_name: p.partner_name || "",
    category: "MANAGEMENT_FEE",
    reported_amount: "0.00",
    deal_id: "",
    description: `${ts.period_label || "Current"} Management Fee`,
    source_ref: null,
  }));
}

async function withBusyButton(btnId, fn) {
  const btn = document.getElementById(btnId);
  if (btn) btn.disabled = true;
  try {
    return await fn();
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ---- Navigation ---- */
function switchView(viewId) {
  activeViewId = viewId;
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.querySelectorAll(".rail-item").forEach((t) => t.classList.remove("active"));
  document.getElementById(viewId)?.classList.add("active");
  document.querySelector(`.rail-item[data-view="${viewId}"]`)?.classList.add("active");
  document.getElementById("osRail").classList.remove("open");
  updateBreadcrumb();
  window.scrollTo({ top: 0, behavior: "auto" });

  if (viewId === "homeView") loadHomeSummary();
  if (viewId === "inboxView") loadInboxView();
  if (viewId === "exceptionsView") renderExceptionsWorkbench();
  if (viewId === "fundsView") {
    loadFundsDirectory();
    loadAuditLedger();
    loadSettingsView();
  }
}

/* ---- Global Fund Selector & SEC Benchmarks ---- */
function renderFundSelectorOptions() {
  const sel = document.getElementById("fundSelector");
  if (!sel) return;
  clear(sel);

  const gSec = el("optgroup");
  gSec.label = anonymizeMode ? "Confidential Benchmarks" : "Examples based on SEC cases";
  secCasesCache.forEach((c) => {
    const label = anonymizeMode ? `Confidential Benchmark (${c.case_id})` : `${c.title} (${c.case_id})`;
    const o = el("option", null, label);
    o.value = `SEC:${c.case_id}`;
    if (!activeTermSheet || activeTermSheet.fund_id === c.case_id || activeCaseId === c.case_id) {
      if (`SEC:${c.case_id}` === `SEC:${activeCaseId}` && !savedFundsCache.some((f) => f.fund_id === activeTermSheet?.fund_id)) {
        o.selected = true;
      }
    }
    gSec.appendChild(o);
  });
  sel.appendChild(gSec);

  if (savedFundsCache.length) {
    const gSaved = el("optgroup");
    gSaved.label = "Saved Funds (.pecheck)";
    savedFundsCache.forEach((f) => {
      const label = anonymizeMode ? `Confidential Fund (${f.currency})` : `${f.fund_name} (${f.currency})`;
      const o = el("option", null, label);
      o.value = `FUND:${f.fund_id}`;
      if (activeTermSheet && activeTermSheet.fund_id === f.fund_id) o.selected = true;
      gSaved.appendChild(o);
    });
    sel.appendChild(gSaved);
  }
}

async function refreshFundSelector() {
  const [secRes, fundsRes] = await Promise.all([apiFetch("/api/sec-cases"), apiFetch("/api/funds")]);
  secCasesCache = Array.isArray(secRes) ? secRes : (secRes.cases || []);
  savedFundsCache = Array.isArray(fundsRes) ? fundsRes : (fundsRes.funds || []);
  renderFundSelectorOptions();

  const stack = document.getElementById("benchmarkStack");
  if (stack) {
    clear(stack);
    secCasesCache.forEach((c) => {
      const btn = el("button", "benchmark-btn");
      btn.type = "button";
      const top = el("div", "panel-head");
      top.appendChild(el("strong", null, anonymizeMode ? "Confidential Benchmark" : c.title));
      top.appendChild(pill(anonymizeMode ? "REDACTED" : c.case_id, "neutral"));
      btn.appendChild(top);
      btn.appendChild(el("span", "muted-text", `${anonymizeMode ? "SEC Reference Redacted" : c.sec_order_ref} · Returned ${c.returned_to_lps_usd}`));
      btn.addEventListener("click", async () => {
        await runBenchmarkCase(c.case_id);
        switchView("exceptionsView");
      });
      stack.appendChild(btn);
    });
  }
}

async function loadSecFixturePreview(caseId) {
  activeCaseId = caseId;
  const fx = await apiFetch(`/api/sec-cases/${encodeURIComponent(caseId)}/fixture`);
  activeTermSheet = fx.term_sheet;
  activeNoticeItems = fx.notice_items;
  isDirty = false;
  resetVerificationState();
  populateStep2FromState();
  updateBreadcrumb();
}

async function runBenchmarkCase(caseId) {
  activeCaseId = caseId;
  const [orch, fx] = await Promise.all([
    apiFetch("/api/orchestrate/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ case_id: caseId }),
    }),
    apiFetch(`/api/sec-cases/${encodeURIComponent(caseId)}/fixture`),
  ]);
  activeTermSheet = fx.term_sheet;
  activeNoticeItems = fx.notice_items;
  activeReport = orch.report;
  activeHypotheses = orch.hypotheses || [];
  activeExportUrls = { excel: orch.excel_url, pdf: orch.pdf_url };
  selectedTriageIdx = Math.max(0, (activeReport.items || []).findIndex((i) => i.variance_bucket === "MATERIAL_DISAGREEMENT"));
  isDirty = false;
  const feed = document.getElementById("copilotMessages");
  if (feed) clear(feed);
  populateStep2FromState();
  updateRailBadges();
  updateBreadcrumb();
  if (activeViewId === "homeView") loadHomeSummary();
  if (activeViewId === "exceptionsView") renderExceptionsWorkbench();
  toast(`Verified ${anonymizeMode ? "Benchmark" : caseId} (${orch.total_duration_ms} ms)`);
}

function updateRailBadges() {
  const excBadge = document.getElementById("railExcBadge");
  const count = (activeReport?.disagreement_count || 0) + (activeReport?.missing_partner_ids?.length || 0);
  excBadge.textContent = String(count);
  excBadge.classList.toggle("hidden", count === 0);
}

/* ---- VIEW 1: Overview (Currency-Safe) ---- */
async function loadHomeSummary() {
  const data = await apiFetch("/api/home/summary?available_cash=15000000.00");
  const r = data.rollup || {};
  const grid = document.getElementById("homeVerdictGrid");
  clear(grid);

  const openByCurr = r.open_variance_by_currency || {};
  const varEntries = Object.entries(openByCurr);
  const openVarText = varEntries.length
    ? varEntries.map(([c, v]) => fmtMoney(v, c)).join(" · ")
    : fmtMoney(0, "USD");

  const feesByCurr = r.total_fees_checked_by_currency || {};
  const feeEntries = Object.entries(feesByCurr);
  const feesText = feeEntries.length
    ? feeEntries.map(([c, v]) => fmtMoney(v, c)).join(" · ")
    : fmtMoney(0, "USD");

  const fundCount = Number(r.saved_funds_count || 0);
  const openCount = Number(r.open_exceptions_count || 0);
  const fundWord = fundCount === 1 ? "1 fund" : `${fundCount} funds`;
  const breakWord = openCount === 1 ? "1 open break" : `${openCount} open breaks`;

  [
    ["Open Material Variance", openVarText, openCount > 0 ? "text-danger" : ""],
    ["Latest-Run Fees Checked", feesText, ""],
    ["Saved Funds", fundWord, ""],
    ["Open Action Items", breakWord, openCount > 0 ? "text-danger" : ""],
  ].forEach(([lbl, val, cls]) => {
    const card = el("div", "mini-stat");
    card.appendChild(el("span", "metric-label", lbl));
    card.appendChild(el("span", `metric-value ${cls}`, val));
    grid.appendChild(card);
  });

  const aqWrap = document.getElementById("homeActionQueueWrap");
  clear(aqWrap);
  const queue = data.action_queue || [];
  if (!queue.length) {
    aqWrap.appendChild(el("p", "muted-text", "No unsigned material disagreements in queue. Run a benchmark or upload a notice in Notice Intake."));
    return;
  }
  const tbl = buildTable(
    ["Fund", "Partner", { label: "Variance", num: true }, "Status"],
    queue.slice(0, 8).map((q) => [
      maskFundName(q.fund_name),
      el("span", "mono", maskPartner(q.partner_id)),
      numCell(fmtMoney(q.variance, q.currency)),
      pill("Needs Review", "fail"),
    ])
  );
  tbl.querySelectorAll("tbody tr").forEach((tr, idx) => {
    tr.classList.add("clickable-row");
    tr.addEventListener("click", async () => {
      const loaded = await apiFetch(`/api/runs/${encodeURIComponent(queue[idx].run_id)}`);
      activeReport = loaded.report;
      if (loaded.term_sheet) activeTermSheet = loaded.term_sheet;
      activeHypotheses = loaded.hypotheses || [];
      activeNoticeItems = (activeReport.items || []).map((it) => ({
        item_id: it.item_id, partner_id: it.partner_id, partner_name: "",
        category: it.category, reported_amount: it.reported_amount, deal_id: "", description: it.lpa_clause_ref || "",
      }));
      activeExportUrls = { excel: loaded.excel_url, pdf: loaded.pdf_url };
      selectedTriageIdx = Math.max(0, (activeReport.items || []).findIndex((it) => it.item_id === queue[idx].item_id));
      isDirty = false;
      const feed = document.getElementById("copilotMessages");
      if (feed) clear(feed);
      populateStep2FromState();
      updateRailBadges();
      switchView("exceptionsView");
    });
  });
  aqWrap.appendChild(tbl);
}

/* ---- VIEW 2: Notice Intake ---- */
async function loadInboxView() {
  const data = await apiFetch("/api/control/jobs");
  renderBatchJobsTable(data.jobs || []);
}

async function handleUpload(file, overrides = {}) {
  if (!file) return;
  uploadedFile = file;
  if (activeViewId !== "inboxView") switchView("inboxView");
  const statusEl = document.getElementById("uploadStatus");
  statusEl.classList.remove("hidden");
  statusEl.textContent = `Scanning ${file.name}...`;

  if (file.name.toLowerCase().endsWith(".pdf")) {
    const fdPdf = new FormData();
    fdPdf.append("file", file);
    const staged = await apiFetch("/api/intake/pdf-stage", { method: "POST", body: fdPdf });
    stagedPdfLines = staged.staged_items || [];
    statusEl.textContent = `${staged.file_name} · ${staged.page_count} page(s) · ${stagedPdfLines.length} line(s) staged`;
    document.getElementById("mapperControls").classList.add("hidden");
    const pdfBox = document.getElementById("pdfConfirmBox");
    pdfBox.classList.remove("hidden");
    const tblHost = document.getElementById("pdfStagedTable");
    clear(tblHost);
    if (stagedPdfLines.length) {
      tblHost.appendChild(
        buildTable(
          ["Confirm", "Partner", "Category", { label: "Amount", num: true }, "Page", "Verbatim Quote", "Value-in-Quote"],
          stagedPdfLines.map((row) => {
            const chk = el("input");
            chk.type = "checkbox";
            chk.checked = Boolean(row.value_in_quote_verified);
            row.confirmed_by_user = chk.checked;
            chk.addEventListener("change", () => { row.confirmed_by_user = chk.checked; });
            return [
              chk, el("span", "mono", maskPartner(row.partner_id)), row.category,
              numCell(fmtMoney(row.reported_amount, row.currency)), `p.${row.page_number}`,
              el("span", "mono muted-text", maskText(row.verbatim_quote, row.partner_id)),
              pill(row.value_in_quote_verified ? "Digits found" : "Check", row.value_in_quote_verified ? "neutral" : "warn"),
            ];
          })
        )
      );
    } else {
      tblHost.appendChild(el("p", "muted-text", (staged.advisory_warnings || ["No rows extracted."]).join(" ")));
    }
    return;
  }

  document.getElementById("pdfConfirmBox").classList.add("hidden");
  const fd = new FormData();
  fd.append("file", file);
  if (overrides.sheet_name) fd.append("sheet_name", overrides.sheet_name);
  if (overrides.header_row) fd.append("header_row", String(overrides.header_row));
  if (overrides.locale) fd.append("locale", overrides.locale);
  if (overrides.column_mapping) fd.append("column_mapping_json", JSON.stringify(overrides.column_mapping));

  const data = await apiFetch("/api/workbook/explore-upload", { method: "POST", body: fd });
  const prof = data.profile;
  const imp = data.import;
  statusEl.textContent = `${prof.file_name} · ${imp.detected_format} · Locale ${imp.detected_locale}`;
  document.getElementById("mapperControls").classList.remove("hidden");

  const mSheet = document.getElementById("mSheet");
  clear(mSheet);
  prof.sheet_names.forEach((s) => {
    const o = el("option", null, s);
    o.value = s;
    if (s === imp.sheet_used || s === prof.primary_sheet) o.selected = true;
    mSheet.appendChild(o);
  });
  document.getElementById("mHeaderRow").value = String(imp.header_row_used || prof.suggested_header_row || 1);
  document.getElementById("mLocale").value = imp.detected_locale || "US";

  const populateCol = (id, val, allowNone = false) => {
    const sel = document.getElementById(id);
    clear(sel);
    if (allowNone) sel.appendChild(el("option", null, "— None —")).value = "";
    prof.headers.forEach((h) => {
      if (!h) return;
      const o = el("option", null, h);
      o.value = h;
      if (val && h === val) o.selected = true;
      sel.appendChild(o);
    });
  };
  populateCol("mPartnerCol", prof.suggested_mapping.partner_id);
  populateCol("mAmountCol", prof.suggested_mapping.reported_amount || prof.suggested_mapping.net_fee, true);
  populateCol("mOffsetCol", prof.suggested_mapping.fee_offset, true);

  const badge = document.getElementById("subtotalGateBadge");
  badge.textContent = imp.subtotal_tied ? `Subtotal Tied (${imp.items.length} items)` : "Subtotal Mismatch";
  badge.className = `pill ${imp.subtotal_tied ? "pill-pass" : "pill-warn"}`;
  activeNoticeItems = imp.items;
  renderEditableLines();

  const wrap = document.getElementById("rawPreviewWrap");
  clear(wrap);
  wrap.appendChild(
    buildTable(
      ["Item", "Partner", "Category", { label: "Amount", num: true }, "Source Cell"],
      imp.items.slice(0, 10).map((it) => [
        it.item_id, maskPartner(it.partner_id), it.category, numCell(fmtMoney(it.reported_amount, activeTermSheet?.currency || "USD")),
        it.source_ref ? `${it.source_ref.sheet_name}!${it.source_ref.cell_ref}` : "—",
      ])
    )
  );
}

function renderBatchJobsTable(jobs) {
  const host = document.getElementById("batchJobsTable");
  clear(host);
  if (!jobs.length) {
    host.appendChild(el("p", "muted-text", "No batch inbox jobs processed yet."));
    return;
  }
  host.appendChild(
    buildTable(
      ["File", "Fund", "Status", { label: "Variance", num: true }, "Run ID / Notes"],
      jobs.map((j) => [
        el("span", "mono", anonymizeMode ? "confidential_notice" : j.file_name),
        el("span", "mono", j.matched_fund_id ? maskFundId(j.matched_fund_id) : "—"),
        pill(j.status, j.status === "VERIFIED" ? "pass" : j.status === "SKIPPED_DUPLICATE" ? "neutral" : "warn"),
        numCell(fmtMoney(j.total_variance || "0.00", j.currency || "USD")),
        el("span", "mono muted-text", j.run_id || j.reason || "—"),
      ])
    )
  );
}

/* ---- VIEW 3: Synchronized 3-Pane Exception Triage ---- */
function getFilteredTriageItems() {
  if (!activeReport) return [];
  const items = activeReport.items || [];
  if (triageFilter === "DISAGREEMENT") return items.filter((i) => i.coverage_status === "DISAGREEMENT");
  if (triageFilter === "VERIFIED") return items.filter((i) => i.coverage_status === "VERIFIED_FULL");
  return items;
}

function renderExceptionsWorkbench() {
  const missingBanner = document.getElementById("missingPartnersBanner");
  const warnBanner = document.getElementById("reportWarningsBanner");
  if (!activeReport) {
    document.getElementById("dossierEmpty").classList.remove("hidden");
    document.getElementById("dossierContent").classList.add("hidden");
    missingBanner.classList.add("hidden");
    warnBanner.classList.add("hidden");
    return;
  }
  document.getElementById("dossierEmpty").classList.add("hidden");
  document.getElementById("dossierContent").classList.remove("hidden");

  const r = activeReport;
  const curr = r.currency || "USD";
  document.getElementById("dossierTitle").textContent = `${maskFundName(r.fund_name)} (${r.period_label})`;

  const [stText, stTone] = STATUS_LABELS[r.verification_status] || [r.verification_status || "Pending", "neutral"];
  const stBadge = document.getElementById("dossierStatusBadge");
  stBadge.textContent = stText;
  stBadge.className = `pill pill-${stTone}`;
  document.getElementById("dossierAmendBadge").textContent = `Amendments: ${r.amendment_status}`;

  currentManifestHash = r.manifest_sha256;
  document.getElementById("dossierRunMeta").textContent = `${r.run_id} · SHA-256 ${r.manifest_sha256.slice(0, 14)}...`;

  if (r.missing_partner_ids?.length) {
    missingBanner.textContent = `Completeness Gate Blocked: missing management-fee notice line(s) for ${r.missing_partner_ids.map(maskPartner).join(", ")}.`;
    missingBanner.classList.remove("hidden");
  } else {
    missingBanner.classList.add("hidden");
  }

  if (r.warnings?.length) {
    warnBanner.textContent = r.warnings.join(" ");
    warnBanner.classList.remove("hidden");
  } else {
    warnBanner.classList.add("hidden");
  }

  const anonSuffix = anonymizeMode ? "?anonymize=true" : "";
  document.getElementById("dossierExcelLink").setAttribute("href", `${activeExportUrls.excel}${anonSuffix}`);
  document.getElementById("dossierPdfLink").setAttribute("href", `${activeExportUrls.pdf}${anonSuffix}`);
  const grossAbsVar = Number(r.total_abs_material_variance || 0);
  const netMatVar = Number(r.total_material_variance || 0);
  document.getElementById("spotlightVariance").textContent =
    grossAbsVar > Math.abs(netMatVar)
      ? `${fmtMoney(r.total_abs_material_variance, curr)} gross (${fmtMoney(r.total_material_variance, curr)} net)`
      : fmtMoney(r.total_material_variance, curr);
  document.getElementById("statReported").textContent = fmtMoney(r.total_reported, curr);
  const nothingChecked = (r.items || []).length > 0 && r.items.every((it) => it.expected_amount == null);
  document.getElementById("statExpected").textContent = nothingChecked ? "Not known" : fmtMoney(r.total_expected, curr);
  if (nothingChecked) document.getElementById("spotlightVariance").textContent = "Not known";
  const uncheckedLines = (r.items || []).filter(
    (it) => it.expected_amount == null || it.coverage_status === "NOT_EVALUATED"
  );
  const uncheckedNote = document.getElementById("statUncheckedNote");
  if (uncheckedNote) {
    uncheckedNote.textContent = uncheckedLines.length
      ? ` · ${uncheckedLines.length} line(s) not checked`
      : "";
  }

  const cBar = document.getElementById("coverageBar");
  clear(cBar);
  document.getElementById("coverageLegendText").textContent = `${r.verified_full_count}/${r.items_checked} verified · ${r.disagreement_count} breaks · ${r.not_evaluated_count} not evaluated`;
  const total = Math.max(r.items_checked || 1, 1);
  [
    [r.verified_full_count || 0, "seg-verified"],
    [r.rounding_delta_count || 0, "seg-rounding"],
    [r.disagreement_count || 0, "seg-fail"],
    [r.not_evaluated_count || 0, "seg-unverified"],
  ].forEach(([cnt, cls]) => {
    if (cnt > 0) {
      const seg = el("div", cls);
      seg.style.width = `${(cnt / total) * 100}%`;
      cBar.appendChild(seg);
    }
  });

  const hypWrap = document.getElementById("secHypotheses");
  clear(hypWrap);
  if (!activeHypotheses.length) {
    hypWrap.appendChild(el("p", "muted-text", r.disagreement_count > 0 ? "No counterfactual candidates matched." : "Zero material disagreements detected."));
  } else {
    activeHypotheses.forEach((h) => {
      const card = el("div", `hyp-card${h.exact_match ? " matched" : ""}`);
      const head = el("div", "hyp-head");
      head.appendChild(el("span", "hyp-title", h.title));
      const bw = el("div", "inline-controls");
      if (h.ambiguous_tie) bw.appendChild(pill("AMBIGUOUS_MATCH", "warn"));
      bw.appendChild(pill(h.exact_match ? "Exact Match" : "Unclassified Candidate", h.exact_match ? "pass" : "warn"));
      head.appendChild(bw);
      card.appendChild(head);
      card.appendChild(el("p", "hyp-evidence", h.evidence));
      if (h.shapley && Object.keys(h.shapley.shares || {}).length > 0) {
        const shBox = el("div", "shapley-box");
        const rows = Object.keys(h.shapley.shares).map((fid) => [
          el("span", "mono", fid),
          numCell(fmtMoney((h.shapley.standalone || {})[fid] || "0.00", curr)),
          numCell(fmtMoney(h.shapley.shares[fid], curr)),
        ]);
        rows.push([
          el("span", "mono", "Cross-Factor Interaction"),
          numCell(fmtMoney(h.shapley.interaction_effect || "0.00", curr)),
          numCell("—"),
        ]);
        shBox.appendChild(buildTable(["Factor", { label: "Standalone", num: true }, { label: "Shapley Split", num: true }], rows));
        card.appendChild(shBox);
      }
      hypWrap.appendChild(card);
    });
  }

  const discBox = document.getElementById("disclosureRequestsBox");
  const discList = document.getElementById("disclosureRequestsList");
  clear(discList);
  if (r.disclosure_requests?.length) {
    discBox.classList.remove("hidden");
    r.disclosure_requests.forEach((d) => {
      const c = el("div", "hyp-card");
      c.appendChild(el("div", "hyp-title", `${d.field_name} (${d.ilpa_v2_ref})`));
      c.appendChild(el("p", "hyp-evidence", d.reason));
      discList.appendChild(c);
    });
  } else {
    discBox.classList.add("hidden");
  }

  const execUl = document.getElementById("execSummaryList");
  clear(execUl);
  (r.executive_summary || []).forEach((line) => execUl.appendChild(el("li", null, maskText(line))));

  const inqWrap = document.getElementById("secInquiryCards");
  clear(inqWrap);
  if (r.audit_inquiry_letters?.length) {
    r.audit_inquiry_letters.forEach((l) => {
      const card = el("div", "inquiry-card");
      card.appendChild(el("h5", null, maskText(l.subject, l.partner_id)));
      maskText(l.body_markdown, l.partner_id).split("\n").forEach((raw) => {
        if (raw.trim()) card.appendChild(el("p", "muted-text", raw.trim()));
      });
      inqWrap.appendChild(card);
    });
    currentInquiryPlain = r.audit_inquiry_letters.map((l) => maskText(`${l.subject}\n${l.body_markdown}`, l.partner_id)).join("\n---\n");
  } else {
    inqWrap.appendChild(el("p", "muted-text", "Zero material disagreements — no inquiry letter generated."));
    currentInquiryPlain = "";
  }

  renderTriageQueue();
}

function renderTriageQueue() {
  const list = document.getElementById("triageQueueList");
  clear(list);
  const items = getFilteredTriageItems();
  if (!items.length) {
    list.appendChild(el("p", "muted-text", "No items match this filter."));
    return;
  }
  if (selectedTriageIdx >= items.length) selectedTriageIdx = 0;

  const curr = activeReport?.currency || "USD";
  items.forEach((it, idx) => {
    const btn = el("button", `queue-item${idx === selectedTriageIdx ? " active" : ""}`);
    btn.type = "button";
    const top = el("div", "queue-item-top");
    top.appendChild(el("span", "mono", `${it.item_id} · ${maskPartner(it.partner_id)}`));
    const tone = it.coverage_status === "DISAGREEMENT" ? "fail" : it.coverage_status === "VERIFIED_FULL" ? "pass" : "warn";
    const lbl = it.coverage_status === "DISAGREEMENT" ? "Break" : it.coverage_status === "VERIFIED_FULL" ? "Verified" : it.coverage_status;
    top.appendChild(pill(lbl, tone));
    btn.appendChild(top);
    btn.appendChild(el("span", "mono muted-text", `Var: ${it.variance !== null ? fmtMoney(it.variance, curr) : "N/A"} · ${it.category}`));
    btn.addEventListener("click", () => {
      selectedTriageIdx = idx;
      renderTriageQueue();
      renderSelectedTriageDetail(items[idx]);
    });
    list.appendChild(btn);
  });
  renderSelectedTriageDetail(items[selectedTriageIdx]);
}

async function renderSelectedTriageDetail(item) {
  if (!item || !activeReport) return;
  const curr = activeReport.currency || "USD";

  const alreadySigned = signoffsCache.some((s) => s.run_id === activeReport.run_id && s.item_id === item.item_id);
  const signBtn = document.getElementById("signoffActiveBreakBtn");
  if (signBtn) {
    signBtn.disabled = alreadySigned;
    signBtn.textContent = alreadySigned ? "Sign-off recorded" : "Record sign-off";
  }

  const head = document.getElementById("selectedItemHeader");
  clear(head);
  const top = el("div", "panel-head");
  top.appendChild(el("h3", "panel-title", `${item.item_id} · ${maskPartner(item.partner_id)} (${item.category})`));
  top.appendChild(pill(item.coverage_status, item.coverage_status === "DISAGREEMENT" ? "fail" : item.coverage_status === "VERIFIED_FULL" ? "pass" : "warn"));
  head.appendChild(top);
  head.appendChild(el("p", "top-gap", maskText(item.explanation || item.lpa_clause_ref, item.partner_id)));
  const stats = el("div", "kpi-grid-4 top-gap");
  [
    ["Notice Reported", fmtMoney(item.reported_amount, curr)],
    ["LPA Expected", item.expected_amount !== null ? fmtMoney(item.expected_amount, curr) : "N/A"],
    ["Variance", item.variance !== null ? fmtMoney(item.variance, curr) : "N/A"],
    ["Governing Clause", item.lpa_clause_ref || "LPA"],
  ].forEach(([l, v]) => {
    const s = el("div", "mini-stat");
    s.appendChild(el("span", "metric-label", l));
    s.appendChild(el("span", "mono", v));
    stats.appendChild(s);
  });
  head.appendChild(stats);

  const proofHost = document.getElementById("centerProofDetail");
  clear(proofHost);
  if (item.calculation_proof?.formula_steps?.length) {
    item.calculation_proof.formula_steps.forEach((step) => {
      proofHost.appendChild(el("div", "info-callout top-gap", maskText(step, item.partner_id)));
    });
  } else {
    proofHost.appendChild(el("p", "muted-text", "No formula lineage attached."));
  }

  const srcHost = document.getElementById("inspectorSourceCard");
  clear(srcHost);
  const sCard = el("div", "panel-sub-card");
  sCard.appendChild(el("span", "section-eyebrow", "Source Cell & LPA Quote Provenance"));
  const srcText = item.source_ref
    ? `${anonymizeMode ? "confidential_notice" : item.source_ref.file_name} → ${item.source_ref.sheet_name}!${item.source_ref.cell_ref} (Raw: ${item.source_ref.raw_value})`
    : "Built-in invented example / manual entry";
  sCard.appendChild(el("p", "mono top-gap", srcText));
  sCard.appendChild(el("p", "muted-text top-gap", `Clause: ${item.lpa_clause_ref}`));
  srcHost.appendChild(sCard);

  const wiHost = document.getElementById("centerWhatIfWrap");
  clear(wiHost);
  if (activeTermSheet && activeNoticeItems.length) {
    try {
      const wi = await apiFetch("/api/fees/what-if-convention", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ term_sheet: activeTermSheet, notice_items: activeNoticeItems.map((n) => ({ ...n, source_ref: null })) }),
      });
      wiHost.appendChild(
        buildTable(
          ["Convention", { label: "LPA Expected", num: true }, { label: "Variance", num: true }],
          (wi.conventions || []).map((s) => [
            el("span", "mono", s.convention),
            numCell(s.total_expected === null ? "Not known" : fmtMoney(s.total_expected, curr)),
            numCell(s.total_material_variance === null ? "Not known" : fmtMoney(s.total_material_variance, curr)),
          ])
        )
      );
    } catch { /* non-blocking */ }
  }
}

/* ---- VIEW 4: Funds Directory, LPA Terms & Audit Ledger ---- */
async function loadFundsDirectory() {
  const res = await apiFetch("/api/funds");
  savedFundsCache = Array.isArray(res) ? res : (res.funds || []);
  renderFundSelectorOptions();

  const host = document.getElementById("fundsDirectoryTable");
  clear(host);
  if (!savedFundsCache.length) {
    host.appendChild(el("p", "muted-text", "No custom funds saved yet. Click '+ New Fund' or 'Save Active Fund'."));
    return;
  }
  host.appendChild(
    buildTable(
      ["Fund ID", "Fund Name", "Currency", "Day Count", "Actions"],
      savedFundsCache.map((f) => {
        const ts = f.term_sheet || {};
        const acts = el("div", "inline-controls");
        const loadBtn = el("button", "mini-action", "Load");
        loadBtn.type = "button";
        loadBtn.addEventListener("click", () => {
          if (isDirty && !window.confirm("Discard unsaved edits to the active fund?")) return;
          activeTermSheet = JSON.parse(JSON.stringify(ts));
          activeNoticeItems = buildDefaultNoticeLinesFromTerms(activeTermSheet);
          isDirty = false;
          resetVerificationState();
          populateStep2FromState();
          updateBreadcrumb();
          renderFundSelectorOptions();
          toast(`Loaded ${maskFundName(f.fund_name)}`);
        });
        const delBtn = el("button", "mini-action", "Delete");
        delBtn.type = "button";
        delBtn.addEventListener("click", async () => {
          if (!window.confirm(`Delete saved fund ${maskFundId(f.fund_id)}?`)) return;
          await apiFetch(`/api/funds/${encodeURIComponent(f.fund_id)}`, { method: "DELETE" });
          await loadFundsDirectory();
          toast("Deleted saved fund");
        });
        acts.appendChild(loadBtn);
        acts.appendChild(delBtn);
        return [
          el("span", "mono", maskFundId(f.fund_id)),
          maskFundName(f.fund_name),
          f.currency,
          el("span", "mono", ts.day_count || "ACT/365"),
          acts,
        ];
      })
    )
  );
}

function pctStrToDec(str) {
  const clean = String(str || "0").replace("%", "").trim();
  const n = Number(clean);
  return Number.isFinite(n) ? (n / 100).toFixed(4) : "0.0000";
}

function decToPctStr(val) {
  const n = Number(val || 0);
  return Number.isFinite(n) ? `${(n * 100).toFixed(2)}%` : "0.00%";
}

function populateStep2FromState() {
  if (!activeTermSheet) return;
  const ts = activeTermSheet;
  const fIdEl = document.getElementById("fFundId");
  const fNameEl = document.getElementById("fFundName");
  fIdEl.value = anonymizeMode ? "CONFIDENTIAL-FUND" : (ts.fund_id || "");
  fNameEl.value = anonymizeMode ? "Confidential Fund" : (ts.fund_name || "");
  fIdEl.readOnly = anonymizeMode;
  fNameEl.readOnly = anonymizeMode;

  document.getElementById("fPeriod").value = ts.period_label || "";
  document.getElementById("fCurrency").value = ts.currency || "USD";
  document.getElementById("fPerspective").value = ts.perspective || "GP_PRE_RELEASE";
  document.getElementById("fDayCount").value = ts.day_count || "QUARTERLY_1_4";
  document.getElementById("fRatePre").value = decToPctStr(ts.annual_fee_rate_pre ?? "0.02");
  document.getElementById("fRatePost").value = decToPctStr(ts.annual_fee_rate_post ?? "0.015");
  document.getElementById("fStepTrigger").value = ts.step_down_trigger || "NONE";
  document.getElementById("fStepDate").value = ts.step_down_date || "";
  document.getElementById("fBasisPost").value = ts.fee_basis_post_step_down || "INVESTED_CAPITAL";
  document.getElementById("fBasisLevel").value = ts.basis_level || "PORTFOLIO_COMPANY_LEVEL";
  document.getElementById("fExcuseMode").value = ts.excuse_allocation_mode || "REDUCE_DEAL_BASIS";
  document.getElementById("fBillingTiming").value = ts.billing_timing || "IN_ARREARS";
  document.getElementById("fFeeLineBasis").value = ts.fee_line_basis || "";
  document.getElementById("fOffsetPct").value = decToPctStr(ts.offset_percentage ?? "1.0");
  document.getElementById("fTrueUp").value = String(ts.prior_period_true_up || "0.00");
  document.getElementById("fFeeWaiver").value = String(ts.fee_waiver_amount || "0.00");
  document.getElementById("fIncludeDefInt").checked = Boolean(ts.traps?.include_deferred_fee_interest_in_offset ?? true);
  document.getElementById("fExcludeGp").checked = Boolean(ts.traps?.exclude_gp_commitment_from_fee_base ?? true);

  const tol = Number(ts.rounding_tolerance_per_lp ?? 0.05);
  document.getElementById("fTolerancePreset").value = tol === 0 ? "STRICT" : (tol >= 100 ? "MATERIAL" : "ADMIN");

  applyPerspectiveVisibility();
  renderPartnerMatrix();
  renderPortCoMatrix();
  renderEditableLines();
}

function applyPerspectiveVisibility() {
  const isLp = document.getElementById("fPerspective").value === "LP_ONLY";
  document.querySelectorAll(".gp-only-field").forEach((n) => n.classList.toggle("hidden", isLp));
  document.getElementById("lpModeCallout").classList.toggle("hidden", !isLp);
}

function renderPartnerMatrix() {
  const host = document.getElementById("partnerMatrixWrap");
  clear(host);
  const partners = activeTermSheet?.partners || [];
  host.appendChild(
    buildTable(
      ["Partner ID", "Name", "Commitment", "Discount %", "Rate Override %", "Excused Deals", ""],
      partners.map((p, idx) => {
        const idIn = el("input", "mono"); idIn.type = "text"; idIn.value = maskPartner(p.partner_id || "");
        idIn.readOnly = anonymizeMode;
        idIn.addEventListener("change", () => { p.partner_id = idIn.value.trim(); isDirty = true; });

        const nmIn = el("input"); nmIn.type = "text"; nmIn.value = anonymizeMode ? "Redacted Partner" : (p.partner_name || "");
        nmIn.readOnly = anonymizeMode;
        nmIn.addEventListener("change", () => { p.partner_name = nmIn.value.trim(); isDirty = true; });

        const cIn = el("input", "mono"); cIn.type = "text"; cIn.value = String(p.commitment_usd ?? "0.00");
        cIn.addEventListener("change", () => { p.commitment_usd = cIn.value.trim() || "0"; isDirty = true; });

        const dIn = el("input", "mono"); dIn.type = "text"; dIn.placeholder = "0%";
        dIn.value = Number(p.fee_discount_pct || 0) > 0 ? decToPctStr(p.fee_discount_pct) : "";
        dIn.addEventListener("change", () => {
          p.fee_discount_pct = dIn.value.trim() ? pctStrToDec(dIn.value) : "0.00";
          isDirty = true;
        });

        const rIn = el("input", "mono"); rIn.type = "text"; rIn.placeholder = "—";
        rIn.value = p.fee_rate_override !== null && p.fee_rate_override !== undefined ? decToPctStr(p.fee_rate_override) : "";
        rIn.addEventListener("change", () => {
          p.fee_rate_override = rIn.value.trim() ? pctStrToDec(rIn.value) : null;
          isDirty = true;
        });

        const eIn = el("input", "mono"); eIn.type = "text"; eIn.value = (p.excused_deal_ids || []).join(", ");
        eIn.addEventListener("change", () => {
          p.excused_deal_ids = eIn.value.split(",").map((s) => s.trim()).filter(Boolean);
          isDirty = true;
        });

        const delBtn = el("button", "mini-action", "Remove");
        delBtn.type = "button";
        delBtn.addEventListener("click", () => {
          activeTermSheet.partners.splice(idx, 1);
          isDirty = true;
          renderPartnerMatrix();
        });
        return [idIn, nmIn, cIn, dIn, rIn, eIn, delBtn];
      })
    )
  );
}

function renderPortCoMatrix() {
  const host = document.getElementById("portCoMatrixWrap");
  clear(host);
  const deals = activeTermSheet?.portfolio_fee_items || [];
  host.appendChild(
    buildTable(
      ["Company", "Type", "Basis", "Write-Down", "Offset Gross", ""],
      deals.map((d, idx) => {
        const coIn = el("input"); coIn.type = "text"; coIn.value = anonymizeMode ? `Deal-${idx + 1}` : (d.portfolio_company || "");
        coIn.readOnly = anonymizeMode;
        coIn.addEventListener("change", () => { d.portfolio_company = coIn.value.trim() || "Deal"; isDirty = true; });

        const typeSel = el("select");
        ["MONITORING", "TRANSACTION", "DIRECTORS_FEE", "BREAKUP_FEE", "OTHER"].forEach((t) => {
          const o = el("option", null, t); o.value = t;
          if (d.fee_type === t) o.selected = true;
          typeSel.appendChild(o);
        });
        typeSel.addEventListener("change", () => { d.fee_type = typeSel.value; isDirty = true; });

        const bIn = el("input", "mono"); bIn.type = "text"; bIn.value = String(d.lpa_basis_amount ?? "0.00");
        bIn.addEventListener("change", () => { d.lpa_basis_amount = bIn.value.trim() || "0.00"; isDirty = true; });

        const wIn = el("input", "mono"); wIn.type = "text"; wIn.value = String(d.write_down_amount ?? "0.00");
        wIn.addEventListener("change", () => { d.write_down_amount = wIn.value.trim() || "0.00"; isDirty = true; });

        const gIn = el("input", "mono"); gIn.type = "text"; gIn.value = String(d.gross_amount ?? "0.00");
        gIn.addEventListener("change", () => { d.gross_amount = gIn.value.trim() || "0.00"; isDirty = true; });

        const delBtn = el("button", "mini-action", "Remove");
        delBtn.type = "button";
        delBtn.addEventListener("click", () => {
          activeTermSheet.portfolio_fee_items.splice(idx, 1);
          isDirty = true;
          renderPortCoMatrix();
        });
        return [coIn, typeSel, bIn, wIn, gIn, delBtn];
      })
    )
  );
}

function renderEditableLines() {
  const host = document.getElementById("editableLinesWrap");
  clear(host);
  document.getElementById("lineCount").textContent = String(activeNoticeItems.length);
  activeNoticeItems.forEach((it, idx) => {
    const row = el("div", "line-editor-row");
    row.appendChild(el("span", "mono", it.item_id));

    const pidIn = el("input", "mono"); pidIn.type = "text"; pidIn.value = maskPartner(it.partner_id || "");
    pidIn.readOnly = anonymizeMode;
    pidIn.addEventListener("change", () => { it.partner_id = pidIn.value.trim(); isDirty = true; });
    row.appendChild(pidIn);

    const catSel = el("select");
    ["MANAGEMENT_FEE", "FEE_OFFSET", "CAPITAL_CALL", "DISTRIBUTION", "RECALLABLE_DISTRIBUTION"].forEach((c) => {
      const o = el("option", null, c); o.value = c;
      if (it.category === c) o.selected = true;
      catSel.appendChild(o);
    });
    catSel.addEventListener("change", () => { it.category = catSel.value; isDirty = true; });
    row.appendChild(catSel);

    const inp = el("input", "mono"); inp.type = "text"; inp.value = String(it.reported_amount);
    inp.addEventListener("change", () => { it.reported_amount = inp.value.trim() || "0.00"; isDirty = true; });
    row.appendChild(inp);

    const delBtn = el("button", "mini-action", "Remove");
    delBtn.type = "button";
    delBtn.addEventListener("click", () => {
      activeNoticeItems.splice(idx, 1);
      isDirty = true;
      renderEditableLines();
    });
    row.appendChild(delBtn);

    host.appendChild(row);
  });
}

function syncFormToTermSheet() {
  if (!activeTermSheet) return;
  const ts = activeTermSheet;
  if (!anonymizeMode) {
    ts.fund_id = document.getElementById("fFundId").value.trim();
    ts.fund_name = document.getElementById("fFundName").value.trim();
  }
  ts.period_label = document.getElementById("fPeriod").value.trim();
  ts.currency = document.getElementById("fCurrency").value;
  ts.perspective = document.getElementById("fPerspective").value;
  ts.day_count = document.getElementById("fDayCount").value;
  ts.annual_fee_rate_pre = pctStrToDec(document.getElementById("fRatePre").value);
  ts.annual_fee_rate_post = pctStrToDec(document.getElementById("fRatePost").value);
  ts.step_down_trigger = document.getElementById("fStepTrigger").value;
  ts.step_down_date = document.getElementById("fStepDate").value || null;
  ts.fee_basis_post_step_down = document.getElementById("fBasisPost").value;
  ts.basis_level = document.getElementById("fBasisLevel").value;
  ts.excuse_allocation_mode = document.getElementById("fExcuseMode").value;
  ts.billing_timing = document.getElementById("fBillingTiming").value;
  ts.fee_line_basis = document.getElementById("fFeeLineBasis").value || null;
  ts.offset_percentage = pctStrToDec(document.getElementById("fOffsetPct").value);
  ts.prior_period_true_up = document.getElementById("fTrueUp").value.trim() || "0.00";
  ts.fee_waiver_amount = document.getElementById("fFeeWaiver").value.trim() || "0.00";

  const tolPreset = document.getElementById("fTolerancePreset").value;
  ts.rounding_tolerance_per_lp = tolPreset === "STRICT" ? "0.00" : (tolPreset === "MATERIAL" ? "100.00" : "0.05");

  ts.traps = ts.traps || {};
  ts.traps.include_deferred_fee_interest_in_offset = document.getElementById("fIncludeDefInt").checked;
  ts.traps.exclude_gp_commitment_from_fee_base = document.getElementById("fExcludeGp").checked;
}

/* ---- Verification Ledger & Runtime Mode ---- */
function renderLedgerRunsTable(query = "") {
  const runsHost = document.getElementById("ledgerRunsTable");
  clear(runsHost);
  const q = query.trim().toLowerCase();
  const runs = ledgerRunsCache.filter((r) => !q || `${r.run_id} ${r.fund_id} ${r.period_label}`.toLowerCase().includes(q));
  if (!runs.length) {
    runsHost.appendChild(el("p", "muted-text", q ? "No matching verification runs." : "No verification runs stored yet."));
    return;
  }
  runsHost.appendChild(
    buildTable(
      ["Run ID", "Fund", "Period", "Currency", { label: "Breaks", num: true }, { label: "Variance", num: true }, "Actions"],
      runs.map((r) => {
        const acts = el("div", "inline-controls");
        const openBtn = el("button", "mini-action", "Open Triage");
        openBtn.type = "button";
        openBtn.addEventListener("click", async () => {
          const loaded = await apiFetch(`/api/runs/${encodeURIComponent(r.run_id)}`);
          activeReport = loaded.report;
          if (loaded.term_sheet) activeTermSheet = loaded.term_sheet;
          activeHypotheses = loaded.hypotheses || [];
          activeNoticeItems = (activeReport.items || []).map((it) => ({
            item_id: it.item_id, partner_id: it.partner_id, partner_name: "",
            category: it.category, reported_amount: it.reported_amount, deal_id: "", description: it.lpa_clause_ref || "",
          }));
          activeExportUrls = { excel: loaded.excel_url, pdf: loaded.pdf_url };
          selectedTriageIdx = 0;
          isDirty = false;
          const feed = document.getElementById("copilotMessages");
          if (feed) clear(feed);
          populateStep2FromState();
          updateRailBadges();
          switchView("exceptionsView");
        });
        const verBtn = el("button", "mini-action", "Check totals");
        verBtn.type = "button";
        verBtn.addEventListener("click", async () => {
          const res = await apiFetch(`/api/runs/${encodeURIComponent(r.run_id)}/verify-manifest`, { method: "POST" });
          if (res.status === "OLDER_CHECKSUM") {
            toast("This report has an older checksum. It does not cover individual lines.");
          } else {
            toast(res.covers ? `Checksum ${res.intact ? "matches" : "does not match"}. It covers ${res.covers}.` : "No terms were stored, so there is no checksum to compare.");
          }
        });
        acts.appendChild(openBtn);
        acts.appendChild(verBtn);
        return [
          el("span", "mono", r.run_id),
          el("span", "mono", maskFundId(r.fund_id)),
          r.period_label,
          r.currency || "USD",
          numCell(String(r.disagreement_count)),
          numCell(fmtMoney(r.total_material_variance, r.currency || "USD")),
          acts,
        ];
      })
    )
  );
}

async function loadAuditLedger() {
  const [ledgerData, ctrlData] = await Promise.all([
    apiFetch("/api/audit-ledger"),
    apiFetch("/api/control/jobs"),
  ]);
  ledgerRunsCache = ledgerData.runs || [];
  signoffsCache = ctrlData.signoffs || [];
  const q = document.getElementById("ledgerSearchInput")?.value || "";
  renderLedgerRunsTable(q);

  const sigHost = document.getElementById("controlSignoffsTable");
  clear(sigHost);
  if (!signoffsCache.length) sigHost.appendChild(el("p", "muted-text", "No exception sign-offs recorded yet."));
  else {
    sigHost.appendChild(
      buildTable(
        ["Signoff ID", "Run", "Item", "Status", "Preparer", "Reviewer"],
        signoffsCache.map((s) => [
          el("span", "mono", s.signoff_id),
          el("span", "mono", s.run_id),
          el("span", "mono", s.item_id),
          pill(s.status, "pass"),
          s.preparer,
          s.reviewer,
        ])
      )
    );
  }
}

async function loadSettingsView() {
  const data = await apiFetch("/api/system/deployment-mode");
  const host = document.getElementById("deploymentModeCard");
  if (!host) return;
  clear(host);
  [
    ["Engine Version", data.version],
    ["Storage Mode", data.deployment_mode],
    ["AI provider", data.llm_provider],
    ["State Store", data.sqlite_path],
  ].forEach(([k, v]) => {
    const row = el("div", "mini-stat-row top-gap");
    row.appendChild(el("span", "muted-text", k));
    row.appendChild(el("span", "mono", v));
    host.appendChild(row);
  });
  host.appendChild(el("div", "info-callout top-gap", data.team_collaboration_note));
}

/* ---- Modals, Drawers & Command Palette ---- */
async function openOfflineProofModal() {
  document.getElementById("offlineModal").classList.remove("hidden");
  const data = await apiFetch("/api/system/offline-proof");
  const body = document.getElementById("offlineProofBody");
  clear(body);
  [
    ["Engine Version", data.engine_version],
    ["Storage Mode", data.deployment_mode],
    ["AI provider", data.llm_provider],
    ["Network", data.network_check],
    ["CSP Policy", data.csp_policy],
  ].forEach(([k, v]) => {
    const r = el("div", "mini-stat-row top-gap");
    r.appendChild(el("span", "muted-text", k));
    r.appendChild(el("span", "mono", v));
    body.appendChild(r);
  });
}

function setTheme(next) {
  document.documentElement.setAttribute("data-theme", next);
  try { localStorage.setItem("caliper_theme", next); } catch { /* ignore */ }
  const ic = document.getElementById("themeIcon");
  clear(ic);
  ic.appendChild(renderIcon(next === "dark" ? "sun" : "moon", 15));
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") || "light";
  setTheme(cur === "dark" ? "light" : "dark");
}

function applyNdaMaskUi() {
  const btn = document.getElementById("anonymizeToggleBtn");
  btn.textContent = `NDA Mask: ${anonymizeMode ? "On" : "Off"}`;
  btn.classList.toggle("active", anonymizeMode);
  updateBreadcrumb();
  renderFundSelectorOptions();
  if (activeViewId === "homeView") loadHomeSummary();
  if (activeViewId === "inboxView") loadInboxView();
  if (activeViewId === "exceptionsView") renderExceptionsWorkbench();
  if (activeViewId === "fundsView") {
    loadFundsDirectory();
    populateStep2FromState();
    loadAuditLedger();
  }
}

function openNewFundDrawer() {
  document.getElementById("inferSummaryBox").classList.add("hidden");
  document.getElementById("inferSummaryBox").textContent = "";
  document.getElementById("lpaRawTextarea").value = "";
  clear(document.getElementById("lpaWarningsWrap"));
  clear(document.getElementById("lpaCitationsWrap"));
  document.getElementById("applyLpaDraftBtn").classList.add("hidden");
  lastLpaDraft = null;
  document.getElementById("newFundBackdrop").classList.remove("hidden");
  document.getElementById("newFundDrawer").classList.remove("hidden");
}

function closeNewFundDrawer() {
  document.getElementById("newFundBackdrop").classList.add("hidden");
  document.getElementById("newFundDrawer").classList.add("hidden");
}

function openCmdPalette() {
  document.getElementById("cmdModal").classList.remove("hidden");
  const inp = document.getElementById("cmdSearchInput");
  inp.value = "";
  renderCmdResults("");
  inp.focus();
}

function renderCmdResults(query) {
  const host = document.getElementById("cmdResults");
  clear(host);
  const q = query.trim().toLowerCase();
  const cmds = [
    ["Overview — Portfolio Verdict", "View", () => switchView("homeView")],
    ["Notice Intake — Drop or Batch Verify", "View", () => switchView("inboxView")],
    ["Exception Triage — Split-Screen Workbench", "View", () => switchView("exceptionsView")],
    ["Funds & Audit Ledger", "View", () => switchView("fundsView")],
    ["Add New Fund (Guided Setup)", "Action", openNewFundDrawer],
    ["Toggle Daylight / Obsidian Theme", "Theme", toggleTheme],
    ["Toggle NDA Mask", "Privacy", () => {
      anonymizeMode = !anonymizeMode;
      try { localStorage.setItem("caliper_nda_mask", String(anonymizeMode)); } catch { /* ignore */ }
      applyNdaMaskUi();
    }],
  ];
  secCasesCache.forEach((c) => {
    cmds.push([`Run ${anonymizeMode ? "Benchmark" : c.case_id}`, "Benchmark", async () => {
      await runBenchmarkCase(c.case_id);
      switchView("exceptionsView");
    }]);
  });
  savedFundsCache.forEach((f) => {
    cmds.push([`Load Fund: ${maskFundName(f.fund_name)} (${maskFundId(f.fund_id)})`, "Saved Fund", () => {
      activeTermSheet = JSON.parse(JSON.stringify(f.term_sheet));
      activeNoticeItems = buildDefaultNoticeLinesFromTerms(activeTermSheet);
      isDirty = false;
      resetVerificationState();
      populateStep2FromState();
      switchView("fundsView");
    }]);
  });

  const filtered = cmds.filter(([lbl]) => lbl.toLowerCase().includes(q));
  if (!filtered.length) {
    host.appendChild(el("p", "muted-text", "No matching commands or funds."));
    return;
  }
  filtered.forEach(([lbl, tag, fn]) => {
    const b = el("button", "cmd-item"); b.type = "button";
    b.appendChild(el("span", null, lbl));
    b.appendChild(pill(tag, "neutral"));
    b.addEventListener("click", () => { document.getElementById("cmdModal").classList.add("hidden"); fn(); });
    host.appendChild(b);
  });
}

/* ---- Init ---- */
async function loadTemplatesCatalog() {
  const sel = document.getElementById("ilpaTemplateSelect");
  if (!sel) return;
  const data = await apiFetch("/api/templates");
  clear(sel);
  (data.templates || []).forEach((t) => {
    const o = el("option", null, t.name);
    o.value = t.template_id;
    sel.appendChild(o);
  });
}

function init() {
  initIcons();
  try {
    const savedTheme = localStorage.getItem("caliper_theme");
    if (savedTheme === "dark" || savedTheme === "light") setTheme(savedTheme);
    if (localStorage.getItem("caliper_nda_mask") === "true") {
      anonymizeMode = true;
      document.getElementById("anonymizeToggleBtn").textContent = "NDA Mask: On";
      document.getElementById("anonymizeToggleBtn").classList.add("active");
    }
  } catch { /* ignore */ }

  document.querySelectorAll(".rail-item").forEach((b) => b.addEventListener("click", () => switchView(b.getAttribute("data-view"))));
  document.getElementById("mobileRailBtn").addEventListener("click", () => document.getElementById("osRail").classList.toggle("open"));
  document.getElementById("homeRefreshBtn").addEventListener("click", loadHomeSummary);
  document.getElementById("homeGoExceptionsBtn").addEventListener("click", () => switchView("exceptionsView"));
  document.getElementById("globalUploadBtn").addEventListener("click", () => { switchView("inboxView"); document.getElementById("fileInput").click(); });
  document.getElementById("openNewFundBtn").addEventListener("click", openNewFundDrawer);
  document.getElementById("fundsOpenNewBtn").addEventListener("click", openNewFundDrawer);
  document.getElementById("newFundCloseBtn").addEventListener("click", closeNewFundDrawer);
  document.getElementById("newFundBackdrop").addEventListener("click", closeNewFundDrawer);

  document.getElementById("lpaForm").addEventListener("input", () => { isDirty = true; });
  document.getElementById("lpaForm").addEventListener("change", () => { isDirty = true; });

  // Global drag-anywhere overlay
  window.addEventListener("dragover", (e) => { e.preventDefault(); document.getElementById("globalDropOverlay").classList.remove("hidden"); });
  document.getElementById("globalDropOverlay").addEventListener("dragleave", () => document.getElementById("globalDropOverlay").classList.add("hidden"));
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    document.getElementById("globalDropOverlay").classList.add("hidden");
    const f = e.dataTransfer?.files?.[0];
    if (f) handleUpload(f);
  });

  // Topbar Fund Switcher (immediate selection + Run Benchmark)
  document.getElementById("fundSelector").addEventListener("change", async (e) => {
    const val = e.target.value;
    if (isDirty && !window.confirm("Discard unsaved edits to the active fund?")) {
      renderFundSelectorOptions();
      return;
    }
    if (val.startsWith("SEC:")) {
      await loadSecFixturePreview(val.slice(4));
    } else if (val.startsWith("FUND:")) {
      const found = savedFundsCache.find((f) => f.fund_id === val.slice(5));
      if (found) {
        activeTermSheet = JSON.parse(JSON.stringify(found.term_sheet));
        activeNoticeItems = buildDefaultNoticeLinesFromTerms(activeTermSheet);
        isDirty = false;
        resetVerificationState();
        populateStep2FromState();
        updateBreadcrumb();
      }
    }
  });

  document.getElementById("quickRunBenchmarkBtn").addEventListener("click", () => withBusyButton("quickRunBenchmarkBtn", async () => {
    const val = document.getElementById("fundSelector").value;
    if (val.startsWith("SEC:")) {
      await runBenchmarkCase(val.slice(4));
      switchView("exceptionsView");
    } else {
      document.getElementById("verifyStep2Btn").click();
    }
  }));

  // Upload & Mapper
  const uZone = document.getElementById("uploadZone");
  const fInp = document.getElementById("fileInput");
  uZone.addEventListener("click", () => fInp.click());
  fInp.addEventListener("change", (e) => handleUpload(e.target.files?.[0]));
  document.getElementById("reparseBtn").addEventListener("click", () => {
    if (!uploadedFile) return;
    handleUpload(uploadedFile, {
      sheet_name: document.getElementById("mSheet").value,
      header_row: Number(document.getElementById("mHeaderRow").value),
      locale: document.getElementById("mLocale").value,
      column_mapping: {
        partner_id: document.getElementById("mPartnerCol").value,
        reported_amount: document.getElementById("mAmountCol").value || undefined,
        fee_offset: document.getElementById("mOffsetCol").value || undefined,
      },
    });
  });
  document.getElementById("confirmStep1Btn").addEventListener("click", () => document.getElementById("verifyStep2Btn").click());
  document.getElementById("confirmPdfLinesBtn").addEventListener("click", () => {
    const confirmed = stagedPdfLines.filter((r) => r.confirmed_by_user);
    if (!confirmed.length) return toast("Select at least one confirmed PDF line");
    activeNoticeItems = confirmed.map((r) => ({
      item_id: r.item_id, partner_id: r.partner_id, partner_name: "", category: r.category,
      reported_amount: r.reported_amount, deal_id: "", description: `PDF p.${r.page_number}: ${r.verbatim_quote}`,
      source_ref: { file_name: uploadedFile?.name || "notice.pdf", sheet_name: "PDF", cell_ref: `p.${r.page_number}:L${r.line_number}`, page_number: r.page_number, raw_value: r.reported_amount },
    }));
    renderEditableLines();
    document.getElementById("verifyStep2Btn").click();
  });

  // Batch Inbox (always reload full jobs ledger)
  document.getElementById("runBatchDemoBtn").addEventListener("click", () => withBusyButton("runBatchDemoBtn", async () => {
    const res = await apiFetch("/api/control/batch-run?demo=true", { method: "POST" });
    await loadInboxView();
    toast(`Batch complete: ${res.counts.EXCEPTIONS} exceptions, ${res.counts.QUARANTINED} quarantined, ${res.counts.SKIPPED_DUPLICATE} skipped`);
  }));
  document.getElementById("batchFilesInput").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    await apiFetch("/api/control/batch-run", { method: "POST", body: fd });
    await loadInboxView();
  });

  // Triage Queue & Inspector Tabs
  document.querySelectorAll("#triageFilters .pill-btn").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("#triageFilters .pill-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    triageFilter = b.getAttribute("data-tfilter");
    selectedTriageIdx = 0;
    renderTriageQueue();
  }));
  document.querySelectorAll("#inspectorTabs .pill-btn").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("#inspectorTabs .pill-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    const tab = b.getAttribute("data-itab");
    document.querySelectorAll(".inspector-body").forEach((p) => p.classList.remove("active"));
    document.getElementById(`itab-${tab}`)?.classList.add("active");
  }));
  document.getElementById("copyManifestBtn").addEventListener("click", () => copyText(currentManifestHash, "SHA-256"));
  document.getElementById("copyInquiryBtn").addEventListener("click", () => copyText(currentInquiryPlain, "GP Inquiry"));
  document.getElementById("printDossierBtn").addEventListener("click", () => window.print());

  document.getElementById("signoffActiveBreakBtn").addEventListener("click", () => withBusyButton("signoffActiveBreakBtn", async () => {
    const items = getFilteredTriageItems();
    const brk = items[selectedTriageIdx];
    if (!brk || !activeReport) return;
    const prep = document.getElementById("ctrlPreparerInput").value.trim();
    const rev = document.getElementById("ctrlReviewerInput").value.trim();
    if (!prep || !rev) return toast("Both Preparer and Reviewer IDs are required");
    await apiFetch("/api/control/signoff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ run_id: activeReport.run_id, item_id: brk.item_id, fund_id: activeReport.fund_id, status: "APPROVED", preparer: prep, reviewer: rev, note: "Names typed by the user, not authenticated" }),
    });
    await loadAuditLedger();
    renderSelectedTriageDetail(brk);
    toast(`Signed off ${brk.item_id} (${rev})`);
  }));

  // Zero-Digit Copilot
  const askCopilot = async (q) => {
    if (!activeReport) return toast("Run verification first");
    const feed = document.getElementById("copilotMessages");
    feed.appendChild(el("div", "chat-msg chat-user", q));
    const res = await apiFetch("/api/copilot/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: q, report: activeReport, term_sheet: activeTermSheet }),
    });
    const bot = el("div", "chat-msg chat-bot");
    const meta = el("div", "inline-controls");
    meta.appendChild(pill(res.template_id, "neutral"));
    meta.appendChild(pill(res.zero_digit_template_verified ? "Zero-Digit Template" : "Template", "pass"));
    bot.appendChild(meta);
    bot.appendChild(el("div", "top-gap", maskText(res.answer)));
    feed.appendChild(bot);
  };
  document.querySelectorAll(".prompt-chips .chip-btn[data-prompt]").forEach((b) => b.addEventListener("click", () => askCopilot(b.getAttribute("data-prompt"))));
  document.getElementById("copilotForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const inp = document.getElementById("copilotInput");
    const q = inp.value.trim();
    if (!q) return;
    inp.value = "";
    await askCopilot(q);
  });

  // Funds Sub-Tabs & LPA Actions
  document.querySelectorAll("#fundDetailTabs .pill-btn").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("#fundDetailTabs .pill-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    const tab = b.getAttribute("data-ftab");
    document.querySelectorAll(".fund-subtab").forEach((p) => p.classList.remove("active"));
    document.getElementById(`ftab-${tab}`)?.classList.add("active");
    if (tab === "ledger") { loadAuditLedger(); loadSettingsView(); }
  }));
  document.getElementById("fPerspective").addEventListener("change", applyPerspectiveVisibility);

  document.getElementById("saveFundBtn").addEventListener("click", () => withBusyButton("saveFundBtn", async () => {
    syncFormToTermSheet();
    await apiFetch("/api/funds", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(activeTermSheet) });
    isDirty = false;
    await loadFundsDirectory();
    updateBreadcrumb();
    toast(`Saved ${maskFundName(activeTermSheet.fund_name)}`);
  }));

  document.getElementById("verifyStep2Btn").addEventListener("click", () => withBusyButton("verifyStep2Btn", async () => {
    syncFormToTermSheet();
    const data = await apiFetch("/api/fees/verify-custom", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ term_sheet: activeTermSheet, notice_items: activeNoticeItems.map((n) => ({ ...n, source_ref: null })), save_to_ledger: true }),
    });
    activeReport = data.report;
    activeHypotheses = data.hypotheses || [];
    activeExportUrls = { excel: data.excel_url, pdf: data.pdf_url };
    selectedTriageIdx = 0;
    const feed = document.getElementById("copilotMessages");
    if (feed) clear(feed);
    updateRailBadges();
    updateBreadcrumb();
    switchView("exceptionsView");
  }));

  document.getElementById("addPartnerBtn").addEventListener("click", () => {
    if (!activeTermSheet) return;
    const nextNum = activeTermSheet.partners.filter((p) => !p.is_gp).length + 1;
    let candidate = `LP-${String(nextNum).padStart(2, "0")}`;
    const existing = new Set(activeTermSheet.partners.map((p) => p.partner_id));
    let n = nextNum;
    while (existing.has(candidate)) { n += 1; candidate = `LP-${String(n).padStart(2, "0")}`; }
    activeTermSheet.partners.push({ partner_id: candidate, partner_name: "New LP", commitment_usd: "10000000.00", is_gp: false, fee_exempt: false, fee_discount_pct: "0.00", excused_deal_ids: [] });
    isDirty = true;
    renderPartnerMatrix();
  });

  document.getElementById("addPortCoBtn").addEventListener("click", () => {
    if (!activeTermSheet) return;
    activeTermSheet.portfolio_fee_items.push({ item_id: `D-${activeTermSheet.portfolio_fee_items.length + 1}`, portfolio_company: "New Co", deal_id: `DEAL-${activeTermSheet.portfolio_fee_items.length + 1}`, fee_type: "MONITORING", gross_amount: "0.00", lpa_basis_amount: "10000000.00", write_down_amount: "0.00" });
    isDirty = true;
    renderPortCoMatrix();
  });

  document.getElementById("addNoticeLineBtn").addEventListener("click", () => {
    if (!activeTermSheet) return;
    const firstLp = activeTermSheet.partners.find((p) => !p.is_gp)?.partner_id || "LP-01";
    activeNoticeItems.push({
      item_id: `${activeTermSheet.fund_id || "LINE"}-${String(activeNoticeItems.length + 1).padStart(2, "0")}`,
      partner_id: firstLp,
      partner_name: "",
      category: "MANAGEMENT_FEE",
      reported_amount: "0.00",
      deal_id: "",
      description: `${activeTermSheet.period_label || "Current"} Management Fee`,
      source_ref: null,
    });
    isDirty = true;
    renderEditableLines();
  });

  // + New Fund Guided Wizard
  document.getElementById("createBlankFundBtn").addEventListener("click", () => {
    const fid = document.getElementById("blankFundId").value.trim() || "CUSTOM-FUND-I";
    const fname = document.getElementById("blankFundName").value.trim() || "Custom Private Fund I, L.P.";
    const curr = document.getElementById("blankCurrency").value || "USD";
    activeTermSheet = {
      fund_id: fid,
      fund_name: fname,
      currency: curr,
      period_label: "Q1 2026",
      period_start: "2026-01-01",
      period_end: "2026-03-31",
      perspective: "LP_ONLY",
      day_count: "QUARTERLY_1_4",
      annual_fee_rate_pre: "0.0200",
      annual_fee_rate_post: "0.0150",
      fee_basis_pre_step_down: "COMMITTED_CAPITAL",
      fee_basis_post_step_down: "INVESTED_CAPITAL",
      step_down_trigger: "NONE",
      step_down_date: null,
      basis_level: "PORTFOLIO_COMPANY_LEVEL",
      excuse_allocation_mode: "REDUCE_DEAL_BASIS",
      billing_timing: "IN_ARREARS",
      fee_line_basis: null,
      offset_percentage: "1.00",
      rounding_tolerance_per_lp: "0.05",
      prior_period_true_up: "0.00",
      fee_waiver_amount: "0.00",
      partners: [
        { partner_id: "GP-01", partner_name: "General Partner, LLC", commitment_usd: "2000000.00", is_gp: true, fee_exempt: true, fee_discount_pct: "0.00", excused_deal_ids: [] },
        { partner_id: "LP-01", partner_name: "Limited Partner 1", commitment_usd: "50000000.00", is_gp: false, fee_exempt: false, fee_discount_pct: "0.00", excused_deal_ids: [] },
      ],
      portfolio_fee_items: [],
      traps: { include_deferred_fee_interest_in_offset: true, exclude_gp_commitment_from_fee_base: true },
    };
    activeNoticeItems = buildDefaultNoticeLinesFromTerms(activeTermSheet);
    isDirty = true;
    resetVerificationState();
    populateStep2FromState();
    closeNewFundDrawer();
    switchView("fundsView");
    toast(`Created blank fund ${maskFundName(fname)}`);
  });

  document.getElementById("applyTemplateBtn").addEventListener("click", async () => {
    const tid = document.getElementById("ilpaTemplateSelect").value || "ILPA_2020_WOF";
    const res = await apiFetch(`/api/templates/${encodeURIComponent(tid)}/build`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
    activeTermSheet = res.term_sheet;
    activeNoticeItems = buildDefaultNoticeLinesFromTerms(activeTermSheet);
    isDirty = true;
    resetVerificationState();
    populateStep2FromState();
    closeNewFundDrawer();
    switchView("fundsView");
    toast(`Loaded ${tid}`);
  });

  document.getElementById("inferDemoTermsBtn").addEventListener("click", async () => {
    const partners = [{ partner_id: "LP-01", commitment_usd: "50000000.00" }, { partner_id: "LP-02", commitment_usd: "50000000.00" }];
    const comm = 100000000;
    const sample = [
      { period_label: "Q1 2025", period_start: "2025-01-01", period_end: "2025-03-31", invested_capital: String(comm * 0.6), reported_fees_by_partner: { "LP-01": String(comm * 0.0025), "LP-02": String(comm * 0.0025) } },
      { period_label: "Q2 2025", period_start: "2025-04-01", period_end: "2025-06-30", invested_capital: String(comm * 0.7), reported_fees_by_partner: { "LP-01": String(comm * 0.0025), "LP-02": String(comm * 0.0025) } },
      { period_label: "Q3 2025", period_start: "2025-07-01", period_end: "2025-09-30", invested_capital: String(comm * 0.65), reported_fees_by_partner: { "LP-01": String(comm * 0.65 * 0.00375 * 0.5), "LP-02": String(comm * 0.65 * 0.00375 * 0.5) } },
      { period_label: "Q4 2025", period_start: "2025-10-01", period_end: "2025-12-31", invested_capital: String(comm * 0.60), reported_fees_by_partner: { "LP-01": String(comm * 0.60 * 0.00375 * 0.5), "LP-02": String(comm * 0.60 * 0.00375 * 0.5) } },
    ];
    const res = await apiFetch("/api/intake/infer-terms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ partners, historical_notices: sample }) });
    activeTermSheet = res.term_sheet;
    activeNoticeItems = buildDefaultNoticeLinesFromTerms(activeTermSheet);
    isDirty = true;
    resetVerificationState();
    populateStep2FromState();
    const box = document.getElementById("inferSummaryBox");
    box.classList.remove("hidden");
    box.textContent = res.ambiguity_note;
  });

  document.getElementById("loadSampleLpaBtn").addEventListener("click", async () => {
    const res = await apiFetch("/api/lpa/samples/TZP_2025");
    document.getElementById("lpaRawTextarea").value = res.lpa_text;
  });
  document.getElementById("extractLpaBtn").addEventListener("click", async () => {
    const txt = document.getElementById("lpaRawTextarea").value || "";
    if (!txt.trim()) return toast("Paste LPA text first");
    const draft = await apiFetch("/api/lpa/extract", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lpa_text: txt }) });
    lastLpaDraft = draft;
    const wh = document.getElementById("lpaWarningsWrap"); clear(wh);
    (draft.advisory_warnings || []).forEach((w) => wh.appendChild(el("div", "info-callout", w)));
    const ch = document.getElementById("lpaCitationsWrap"); clear(ch);
    ch.appendChild(buildTable(["Field", "Proposed", "Quote", "Value-in-Quote"], (draft.citations || []).map((c) => [el("span", "mono", c.field_name), el("span", "mono", c.proposed_value), pill(c.substring_verified ? "Verified" : "Missing", c.substring_verified ? "pass" : "fail"), pill(c.value_in_quote_verified ? "Matched" : "Unverified", c.value_in_quote_verified ? "pass" : "warn")])));
    document.getElementById("applyLpaDraftBtn").classList.remove("hidden");
  });
  document.getElementById("applyLpaDraftBtn").addEventListener("click", () => {
    if (!lastLpaDraft || !activeTermSheet) return;
    Object.assign(activeTermSheet, lastLpaDraft.proposed_fields || {});
    isDirty = true;
    resetVerificationState();
    populateStep2FromState();
    closeNewFundDrawer();
    switchView("fundsView");
    toast("Applied verified LPA citations");
  });

  // Ledger Search, Backup, NDA Mask & Shortcuts
  document.getElementById("ledgerSearchInput")?.addEventListener("input", (e) => renderLedgerRunsTable(e.target.value));
  document.getElementById("exportWorkspaceBtn").addEventListener("click", async () => {
    const bundle = await apiFetch("/api/workspace/export");
    const a = el("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }));
    a.download = "caliper_workspace_backup.pecheck.json";
    a.click();
  });
  document.getElementById("importWorkspaceInput").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const bundle = JSON.parse(await f.text());
    await apiFetch("/api/workspace/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bundle }) });
    await refreshFundSelector();
    await loadFundsDirectory();
    await loadAuditLedger();
  });
  document.getElementById("anonymizeToggleBtn").addEventListener("click", () => {
    anonymizeMode = !anonymizeMode;
    try { localStorage.setItem("caliper_nda_mask", String(anonymizeMode)); } catch { /* ignore */ }
    applyNdaMaskUi();
  });
  document.getElementById("offlineProofBtn").addEventListener("click", openOfflineProofModal);
  document.getElementById("offlineCloseBtn").addEventListener("click", () => document.getElementById("offlineModal").classList.add("hidden"));
  document.getElementById("themeToggleBtn").addEventListener("click", toggleTheme);
  document.getElementById("cmdBtn").addEventListener("click", openCmdPalette);
  document.getElementById("cmdModal").addEventListener("click", (e) => { if (e.target.id === "cmdModal") document.getElementById("cmdModal").classList.add("hidden"); });
  document.getElementById("cmdSearchInput").addEventListener("input", (e) => renderCmdResults(e.target.value));
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openCmdPalette(); return; }
    if (e.key === "Escape") { document.getElementById("cmdModal").classList.add("hidden"); document.getElementById("offlineModal").classList.add("hidden"); closeNewFundDrawer(); return; }
    if (activeViewId === "exceptionsView" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName || "")) {
      const items = getFilteredTriageItems();
      if (e.key.toLowerCase() === "j" && items.length) { selectedTriageIdx = (selectedTriageIdx + 1) % items.length; renderTriageQueue(); }
      if (e.key.toLowerCase() === "k" && items.length) { selectedTriageIdx = (selectedTriageIdx - 1 + items.length) % items.length; renderTriageQueue(); }
      if (e.key.toLowerCase() === "e" && currentInquiryPlain) copyText(currentInquiryPlain, "GP Inquiry");
    }
  });

  Promise.all([
    refreshFundSelector(),
    loadTemplatesCatalog(),
    loadHomeSummary(),
    loadSecFixturePreview("TZP_2025"),
  ]).catch((err) => showBanner(err.message));
}

document.addEventListener("DOMContentLoaded", init);
