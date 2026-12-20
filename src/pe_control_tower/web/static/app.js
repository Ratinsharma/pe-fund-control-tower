/* Caliper v0.5.0 — 2026 Financial OS Controller (Zero innerHTML, Strict CSP, Pure SVG) */
"use strict";

const SVG_NS = "http://www.w3.org/2000/svg";
const ICONS = {
  home: "M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  upload: "M12 16V4m0 0-4 4m4-4 4 4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
  alert: "M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z",
  layers: "M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5",
  chart: "M3 3v18h18M7 14l4-4 4 3 5-6",
  journal: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20M4 4.5A2.5 2.5 0 0 1 6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15z",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm10 2-4.35-4.35",
  moon: "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z",
  sun: "M12 3v2m0 14v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M3 12h2m14 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  close: "M18 6L6 18M6 6l12 12",
  menu: "M4 6h16M4 12h16M4 18h16",
};

const VIEW_BREADCRUMBS = {
  homeView: "Operations / Home",
  inboxView: "Operations / Notice Inbox",
  exceptionsView: "Operations / Exception Triage",
  fundsView: "Portfolio / Funds Directory",
  liquidityView: "Portfolio / Liquidity & Pacing",
  auditView: "Governance / Audit & Controls",
  settingsView: "Governance / Settings & Storage",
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
let currentClosePkg = null;
let reconFilter = "ALL";
let lastCompiledRule = null;
let anonymizeMode = false;
let currentManifestHash = "";
let currentInquiryPlain = "";
let secCasesCache = [];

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

function maskPartner(pid) {
  return anonymizeMode ? `Redacted-${pid}` : pid;
}

function maskText(text, pid) {
  let out = String(text ?? "");
  if (!anonymizeMode) return out;
  if (pid) out = out.replaceAll(pid, `Redacted-${pid}`);
  if (activeReport?.fund_name) out = out.replaceAll(activeReport.fund_name, "Confidential Fund");
  if (activeReport?.fund_id) out = out.replaceAll(activeReport.fund_id, "CONFIDENTIAL-FUND");
  if (activeTermSheet?.lpa_name) out = out.replaceAll(activeTermSheet.lpa_name, "Confidential LPA");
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

/* ---- Navigation & Breadcrumb ---- */
function switchView(viewId) {
  activeViewId = viewId;
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.querySelectorAll(".rail-item").forEach((t) => t.classList.remove("active"));
  document.getElementById(viewId)?.classList.add("active");
  document.querySelector(`.rail-item[data-view="${viewId}"]`)?.classList.add("active");
  document.getElementById("osRail").classList.remove("open");

  const fundLabel = activeReport ? ` · ${anonymizeMode ? "Confidential Fund" : activeReport.fund_name}` : "";
  document.getElementById("topBreadcrumb").textContent = `${VIEW_BREADCRUMBS[viewId] || viewId}${fundLabel}`;
  window.scrollTo({ top: 0, behavior: "auto" });

  if (viewId === "homeView") loadHomeSummary();
  if (viewId === "inboxView") loadInboxView();
  if (viewId === "exceptionsView") renderExceptionsWorkbench();
  if (viewId === "fundsView") loadFundsDirectory();
  if (viewId === "liquidityView" && activeTermSheet) runForecast();
  if (viewId === "auditView") loadAuditLedger();
  if (viewId === "settingsView") loadSettingsView();
}

/* ---- Global Fund Selector & SEC Benchmarks ---- */
async function refreshFundSelector() {
  const [secRes, fundsRes] = await Promise.all([apiFetch("/api/sec-cases"), apiFetch("/api/funds")]);
  secCasesCache = Array.isArray(secRes) ? secRes : (secRes.cases || []);
  const sel = document.getElementById("fundSelector");
  clear(sel);

  const gSec = el("optgroup");
  gSec.label = "SEC Enforcement Benchmarks";
  secCasesCache.forEach((c) => {
    const o = el("option", null, `${c.title} (${c.case_id})`);
    o.value = `SEC:${c.case_id}`;
    if (c.case_id === activeCaseId) o.selected = true;
    gSec.appendChild(o);
  });
  sel.appendChild(gSec);

  const saved = fundsRes.funds || [];
  if (saved.length) {
    const gSaved = el("optgroup");
    gSaved.label = "My Saved Funds (.pecheck)";
    saved.forEach((f) => {
      const o = el("option", null, `${f.fund_name} (${f.currency})`);
      o.value = `FUND:${f.fund_id}`;
      gSaved.appendChild(o);
    });
    sel.appendChild(gSaved);
  }

  const stack = document.getElementById("benchmarkStack");
  clear(stack);
  secCasesCache.forEach((c) => {
    const btn = el("button", "benchmark-btn");
    btn.type = "button";
    const top = el("div", "panel-head");
    top.appendChild(el("strong", null, c.title));
    top.appendChild(pill(c.case_id, "neutral"));
    btn.appendChild(top);
    btn.appendChild(el("span", "muted-text", `${c.sec_order_ref} · Returned ${c.returned_to_lps_usd}`));
    btn.addEventListener("click", async () => {
      await runBenchmarkCase(c.case_id);
      switchView("exceptionsView");
    });
    stack.appendChild(btn);
  });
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
  populateStep2FromState();
  updateRailBadges();
  if (activeViewId === "homeView") loadHomeSummary();
  if (activeViewId === "exceptionsView") renderExceptionsWorkbench();
  toast(`Verified ${caseId} (${orch.total_duration_ms} ms)`);
}

function updateRailBadges() {
  const excBadge = document.getElementById("railExcBadge");
  const count = activeReport?.disagreement_count || 0;
  excBadge.textContent = String(count);
  excBadge.classList.toggle("hidden", count === 0);
}

/* ---- VIEW 1: Home (3-Second Portfolio Verdict) ---- */
async function loadHomeSummary() {
  const cash = document.getElementById("fcCashBuffer")?.value.trim() || "15000000.00";
  const data = await apiFetch(`/api/home/summary?available_cash=${encodeURIComponent(cash)}`);
  const r = data.rollup;
  const liq = r.liquidity || {};
  const grid = document.getElementById("homeVerdictGrid");
  clear(grid);

  const openVar = Number(r.open_exceptions_variance || 0);
  [
    ["Open Material Variance", fmtMoney(r.open_exceptions_variance, "USD"), openVar > 0 ? "text-danger" : ""],
    ["Next-4Q Calls (Base / Stress)", `${fmtMoney(liq.next_4q_calls_base || 0, "USD")} / ${fmtMoney(liq.next_4q_calls_high || 0, "USD")}`, ""],
    ["Projected Remaining Fees", fmtMoney(r.projected_remaining_fees || 0, "USD"), ""],
    ["Saved Funds / Open Breaks", `${r.saved_funds_count} funds · ${r.open_exceptions_count} open`, ""],
  ].forEach(([lbl, val, cls]) => {
    const card = el("div", "mini-stat");
    card.appendChild(el("span", "metric-label", lbl));
    card.appendChild(el("span", `metric-value ${cls}`, val));
    grid.appendChild(card);
  });

  renderHomeRunwaySvg(liq);

  const aqWrap = document.getElementById("homeActionQueueWrap");
  clear(aqWrap);
  const queue = data.action_queue || [];
  if (!queue.length) {
    aqWrap.appendChild(el("p", "muted-text", "No unverified disagreements in queue. Run a benchmark or upload a notice in Inbox."));
    return;
  }
  const tbl = buildTable(
    ["Fund", "Partner", { label: "Variance", num: true }, "Status"],
    queue.slice(0, 8).map((q) => [
      anonymizeMode ? "Confidential Fund" : q.fund_name,
      el("span", "mono", maskPartner(q.partner_id)),
      numCell(fmtMoney(q.variance, q.currency)),
      pill(q.signed_off ? "Signed Off" : "Needs Review", q.signed_off ? "pass" : "fail"),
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
      populateStep2FromState();
      updateRailBadges();
      switchView("exceptionsView");
    });
  });
  aqWrap.appendChild(tbl);
}

function renderHomeRunwaySvg(liq) {
  const host = document.getElementById("homeRunwaySvgWrap");
  clear(host);
  const cash = Number(liq.available_cash_buffer || 15000000);
  const base = Number(liq.next_4q_calls_base || 0);
  const high = Number(liq.next_4q_calls_high || 0);
  const maxV = Math.max(cash, high, base, 1);

  const svg = svgEl("svg", { viewBox: "0 0 460 120" });
  const rows = [
    ["Cash Buffer", cash, "#0f766e"],
    ["4Q Calls (Base)", base, "#475569"],
    ["4Q Calls (Stress)", high, "#b45309"],
  ];
  rows.forEach(([label, val, color], i) => {
    const y = 18 + i * 34;
    const lbl = svgEl("text", { x: 4, y: y + 13, fill: "currentColor", "font-size": "11", "font-weight": "600" });
    lbl.textContent = label;
    svg.appendChild(lbl);
    svg.appendChild(svgEl("rect", { x: 118, y, width: 220, height: 16, rx: 6, fill: "var(--surface-subtle)" }));
    svg.appendChild(svgEl("rect", { x: 118, y, width: Math.max(4, (val / maxV) * 220), height: 16, rx: 6, fill: color }));
    const txt = svgEl("text", { x: 348, y: y + 12, fill: "currentColor", "font-size": "11", "font-family": "JetBrains Mono, monospace" });
    txt.textContent = fmtMoney(val, "USD");
    svg.appendChild(txt);
  });
  host.appendChild(svg);
}

/* ---- VIEW 2: Inbox & Staging ---- */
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
              chk, el("span", "mono", row.partner_id), row.category,
              numCell(fmtMoney(row.reported_amount, row.currency)), `p.${row.page_number}`,
              el("span", "mono muted-text", row.verbatim_quote),
              pill(row.value_in_quote_verified ? "Verified" : "Check", row.value_in_quote_verified ? "pass" : "warn"),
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
        it.item_id, it.partner_id, it.category, numCell(fmtMoney(it.reported_amount)),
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
      ["File", "Fund", "Status", { label: "Variance", num: true }, "Run ID"],
      jobs.map((j) => [
        el("span", "mono", j.file_name),
        el("span", "mono", j.matched_fund_id || "—"),
        pill(j.status, j.status === "VERIFIED" ? "pass" : j.status === "SKIPPED_DUPLICATE" ? "neutral" : "warn"),
        numCell(fmtMoney(j.total_variance || "0.00", j.currency || "USD")),
        el("span", "mono muted-text", j.run_id || j.reason || "—"),
      ])
    )
  );
}

/* ---- VIEW 3: Synchronized 3-Pane Split-Screen Exception Triage ---- */
function getFilteredTriageItems() {
  if (!activeReport) return [];
  const items = activeReport.items || [];
  if (triageFilter === "DISAGREEMENT") return items.filter((i) => i.coverage_status === "DISAGREEMENT");
  if (triageFilter === "VERIFIED") return items.filter((i) => i.coverage_status === "VERIFIED_FULL");
  return items;
}

function renderExceptionsWorkbench() {
  if (!activeReport) {
    document.getElementById("dossierEmpty").classList.remove("hidden");
    document.getElementById("dossierContent").classList.add("hidden");
    return;
  }
  document.getElementById("dossierEmpty").classList.add("hidden");
  document.getElementById("dossierContent").classList.remove("hidden");

  const r = activeReport;
  const curr = r.currency || "USD";
  document.getElementById("dossierTitle").textContent = anonymizeMode
    ? `Confidential Fund (${r.period_label})`
    : `${r.fund_name} (${r.period_label})`;
  document.getElementById("dossierAmendBadge").textContent = r.amendment_status;
  currentManifestHash = r.manifest_sha256;
  document.getElementById("dossierRunMeta").textContent = `${r.run_id} · SHA-256 ${r.manifest_sha256.slice(0, 14)}...`;

  const anonSuffix = anonymizeMode ? "?anonymize=true" : "";
  document.getElementById("dossierExcelLink").setAttribute("href", `${activeExportUrls.excel}${anonSuffix}`);
  document.getElementById("dossierPdfLink").setAttribute("href", `${activeExportUrls.pdf}${anonSuffix}`);
  document.getElementById("spotlightVariance").textContent = fmtMoney(r.total_material_variance, curr);
  document.getElementById("statReported").textContent = fmtMoney(r.total_reported, curr);
  document.getElementById("statExpected").textContent = fmtMoney(r.total_expected, curr);

  // Coverage Bar & Legend
  const cBar = document.getElementById("coverageBar");
  clear(cBar);
  document.getElementById("coverageLegendText").textContent = `${r.verified_full_count}/${r.items_checked} verified · ${r.disagreement_count} breaks`;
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

  // 175-Combo Hypotheses & Shapley Attribution
  const hypWrap = document.getElementById("secHypotheses");
  clear(hypWrap);
  if (!activeHypotheses.length) {
    hypWrap.appendChild(el("p", "muted-text", r.disagreement_count > 0 ? "Re-run verification to view 175-combo sensitivity attribution." : "Zero material disagreements detected."));
  } else {
    activeHypotheses.forEach((h) => {
      const card = el("div", `hyp-card${h.exact_match ? " matched" : ""}`);
      const head = el("div", "hyp-head");
      head.appendChild(el("span", "hyp-title", h.title));
      const bw = el("div", "inline-controls");
      if (h.ambiguous_tie) bw.appendChild(pill("AMBIGUOUS_MATCH", "warn"));
      bw.appendChild(pill(h.exact_match ? "Exact Match" : "Candidate", h.exact_match ? "pass" : "neutral"));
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

  // Disclosure Requests & Executive Summary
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

  // GP Inquiry Letters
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
    currentInquiryPlain = r.audit_inquiry_letters.map((l) => `${l.subject}\n${l.body_markdown}`).join("\n---\n");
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
    top.appendChild(pill(it.coverage_status === "DISAGREEMENT" ? "Break" : it.coverage_status === "VERIFIED_FULL" ? "Verified" : it.coverage_status, it.coverage_status === "DISAGREEMENT" ? "fail" : it.coverage_status === "VERIFIED_FULL" ? "pass" : "warn"));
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

  // Center Verdict Card
  const head = document.getElementById("selectedItemHeader");
  clear(head);
  const top = el("div", "panel-head");
  top.appendChild(el("h3", "panel-title", `${item.item_id} · ${maskPartner(item.partner_id)} (${item.category})`));
  top.appendChild(pill(item.coverage_status, item.coverage_status === "DISAGREEMENT" ? "fail" : "pass"));
  head.appendChild(top);
  head.appendChild(el("p", "top-gap", item.explanation || item.lpa_clause_ref));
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

  // Center Step-by-Step Decimal Formula
  const proofHost = document.getElementById("centerProofDetail");
  clear(proofHost);
  if (item.calculation_proof?.formula_steps?.length) {
    item.calculation_proof.formula_steps.forEach((step) => {
      proofHost.appendChild(el("div", "info-callout top-gap", step));
    });
  } else {
    proofHost.appendChild(el("p", "muted-text", "No formula lineage attached."));
  }

  // Right Inspector: Source Provenance
  const srcHost = document.getElementById("inspectorSourceCard");
  clear(srcHost);
  const sCard = el("div", "panel-sub-card");
  sCard.appendChild(el("span", "section-eyebrow", "Source Cell & LPA Quote Provenance"));
  const srcText = item.source_ref
    ? `${item.source_ref.file_name} → ${item.source_ref.sheet_name}!${item.source_ref.cell_ref} (Raw: ${item.source_ref.raw_value})`
    : "Built-in SEC Synthetic Benchmark / Manual Entry";
  sCard.appendChild(el("p", "mono top-gap", srcText));
  sCard.appendChild(el("p", "muted-text top-gap", `Clause: ${item.lpa_clause_ref}`));
  srcHost.appendChild(sCard);

  // Day-Count What-If Table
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
          (wi.conventions || wi.scenarios || []).map((s) => [
            el("span", "mono", s.convention || s.day_count),
            numCell(fmtMoney(s.total_expected, curr)),
            numCell(fmtMoney(s.total_material_variance, curr)),
          ])
        )
      );
    } catch { /* non-blocking */ }
  }
}

/* ---- VIEW 4: Funds Directory, LPA Form, Close & Clause Presets ---- */
async function loadFundsDirectory() {
  const res = await apiFetch("/api/funds");
  const host = document.getElementById("fundsDirectoryTable");
  clear(host);
  const funds = res.funds || [];
  if (!funds.length) {
    host.appendChild(el("p", "muted-text", "No custom funds saved yet. Click '+ New Fund' or 'Save Active Fund'."));
    return;
  }
  host.appendChild(
    buildTable(
      ["Fund ID", "Fund Name", "Currency", "Day Count", "Actions"],
      funds.map((f) => {
        const ts = f.term_sheet || {};
        const btn = el("button", "mini-action", "Load into Editor");
        btn.type = "button";
        btn.addEventListener("click", () => {
          activeTermSheet = ts;
          populateStep2FromState();
          toast(`Loaded ${f.fund_name}`);
        });
        return [
          el("span", "mono", f.fund_id),
          anonymizeMode ? "Confidential Fund" : f.fund_name,
          f.currency,
          el("span", "mono", ts.day_count || "ACT/365"),
          btn,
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
  document.getElementById("fFundId").value = ts.fund_id || "";
  document.getElementById("fFundName").value = ts.fund_name || "";
  document.getElementById("fPeriod").value = ts.period_label || "";
  document.getElementById("fCurrency").value = ts.currency || "USD";
  document.getElementById("fPerspective").value = ts.perspective || "GP_PRE_RELEASE";
  document.getElementById("fDayCount").value = ts.day_count || "QUARTERLY_1_4";
  document.getElementById("fRatePre").value = decToPctStr(ts.annual_fee_rate_pre || "0.02");
  document.getElementById("fRatePost").value = decToPctStr(ts.annual_fee_rate_post || "0.015");
  document.getElementById("fStepTrigger").value = ts.step_down_trigger || "NONE";
  document.getElementById("fStepDate").value = ts.step_down_date || "";
  document.getElementById("fBasisLevel").value = ts.basis_level || "PORTFOLIO_COMPANY_LEVEL";
  document.getElementById("fBillingTiming").value = ts.billing_timing || "IN_ARREARS";
  document.getElementById("fOffsetPct").value = decToPctStr(ts.offset_percentage ?? "1.0");
  document.getElementById("fTrueUp").value = String(ts.prior_period_true_up || "0.00");
  document.getElementById("fFeeWaiver").value = String(ts.fee_waiver_amount || "0.00");
  document.getElementById("fIncludeDefInt").checked = Boolean(ts.traps?.include_deferred_fee_interest_in_offset ?? true);
  document.getElementById("fExcludeGp").checked = Boolean(ts.traps?.exclude_gp_commitment_from_fee_base ?? true);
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
      ["Partner", "Commitment", "Discount %", "Excused Deals"],
      partners.map((p) => {
        const cIn = el("input", "mono"); cIn.type = "text"; cIn.value = String(p.commitment_usd || "0");
        cIn.addEventListener("change", () => { p.commitment_usd = cIn.value.trim() || "0"; });
        const rIn = el("input", "mono"); rIn.type = "text"; rIn.value = p.fee_rate_override ? decToPctStr(p.fee_rate_override) : "";
        rIn.addEventListener("change", () => { p.fee_rate_override = rIn.value.trim() ? pctStrToDec(rIn.value) : null; });
        const eIn = el("input", "mono"); eIn.type = "text"; eIn.value = (p.excused_deal_ids || []).join(", ");
        eIn.addEventListener("change", () => { p.excused_deal_ids = eIn.value.split(",").map((s) => s.trim()).filter(Boolean); });
        return [el("span", "mono", maskPartner(p.partner_id)), cIn, rIn, eIn];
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
      ["Company", "Type", "Basis", "Write-Down", "Offset Gross"],
      deals.map((d) => [
        d.portfolio_company, d.fee_type,
        numCell(fmtMoney(d.lpa_basis_amount, activeTermSheet?.currency)),
        numCell(fmtMoney(d.write_down_amount, activeTermSheet?.currency)),
        numCell(fmtMoney(d.gross_amount, activeTermSheet?.currency)),
      ])
    )
  );
}

function renderEditableLines() {
  const host = document.getElementById("editableLinesWrap");
  clear(host);
  document.getElementById("lineCount").textContent = String(activeNoticeItems.length);
  activeNoticeItems.forEach((it) => {
    const row = el("div", "line-editor-row");
    row.appendChild(el("span", "mono", it.item_id));
    row.appendChild(el("span", "mono", maskPartner(it.partner_id)));
    row.appendChild(pill(it.category, "neutral"));
    row.appendChild(el("span", "muted-text", it.description || ""));
    const inp = el("input", "mono"); inp.type = "text"; inp.value = String(it.reported_amount);
    inp.addEventListener("change", () => { it.reported_amount = inp.value.trim() || "0.00"; });
    row.appendChild(inp);
    host.appendChild(row);
  });
}

function syncFormToTermSheet() {
  if (!activeTermSheet) return;
  const ts = activeTermSheet;
  ts.fund_id = document.getElementById("fFundId").value.trim() || "CUSTOM-FUND";
  ts.fund_name = document.getElementById("fFundName").value.trim() || "Custom Fund";
  ts.period_label = document.getElementById("fPeriod").value.trim() || "Q2 2025";
  ts.currency = document.getElementById("fCurrency").value;
  ts.perspective = document.getElementById("fPerspective").value;
  ts.day_count = document.getElementById("fDayCount").value;
  ts.annual_fee_rate_pre = pctStrToDec(document.getElementById("fRatePre").value);
  ts.annual_fee_rate_post = pctStrToDec(document.getElementById("fRatePost").value);
  ts.step_down_trigger = document.getElementById("fStepTrigger").value;
  ts.step_down_date = document.getElementById("fStepDate").value || null;
  ts.basis_level = document.getElementById("fBasisLevel").value;
  ts.billing_timing = document.getElementById("fBillingTiming").value;
  ts.offset_percentage = pctStrToDec(document.getElementById("fOffsetPct").value);
  ts.prior_period_true_up = document.getElementById("fTrueUp").value.trim() || "0.00";
  ts.fee_waiver_amount = document.getElementById("fFeeWaiver").value.trim() || "0.00";
  ts.traps = ts.traps || {};
  ts.traps.include_deferred_fee_interest_in_offset = document.getElementById("fIncludeDefInt").checked;
  ts.traps.exclude_gp_commitment_from_fee_base = document.getElementById("fExcludeGp").checked;
}

/* ---- Quarter-End Close & Waterfall Sub-Tab ---- */
async function loadClose() {
  const pkg = await apiFetch("/api/close");
  currentClosePkg = pkg;
  renderClosePackage(pkg);
}

async function runClose() {
  const pkg = await apiFetch("/api/close/run", { method: "POST" });
  currentClosePkg = pkg;
  renderClosePackage(pkg);
  toast("Executed Q3 2026 Close");
}

function renderClosePackage(pkg) {
  document.getElementById("closeHeaderTitle").textContent = `${pkg.fund_name} — ${pkg.quarter_label} Close`;
  const st = document.getElementById("closeStatusPill");
  st.textContent = pkg.close_status;
  st.className = `pill ${pkg.close_status === "VERIFIED_TIE_OUT" ? "pill-pass" : "pill-warn"}`;

  const kpi = document.getElementById("closeKpiGrid");
  clear(kpi);
  [
    ["Fund NAV", fmtMoney(pkg.fund_nav)],
    ["Portfolio FV", fmtMoney(pkg.total_portfolio_fv)],
    ["Ending Cash", fmtMoney(pkg.ending_cash)],
    ["HLBV Accrued Carry", fmtMoney(pkg.waterfall.hlbv_accrued_carry_itd)],
  ].forEach(([l, v]) => {
    const c = el("div", "mini-stat");
    c.appendChild(el("span", "metric-label", l));
    c.appendChild(el("span", "metric-value", v));
    kpi.appendChild(c);
  });

  renderWaterfallDetails(pkg.waterfall);
  const cGrid = document.getElementById("controlGrid");
  clear(cGrid);
  pkg.controls.forEach((c) => {
    const row = el("div", "panel-sub-card");
    const top = el("div", "panel-head");
    top.appendChild(el("span", "mono", c.control_id));
    top.appendChild(pill(c.passed ? "Pass" : "Blocked", c.passed ? "pass" : "fail"));
    row.appendChild(top);
    row.appendChild(el("div", "muted-text top-gap", c.name));
    cGrid.appendChild(row);
  });
  renderReconQueue(pkg);
}

function renderWaterfallDetails(wf) {
  const sm = document.getElementById("stressMetrics");
  clear(sm);
  [
    ["Total Proceeds", fmtMoney(wf.total_distributable_proceeds)],
    ["Total GP Carry", fmtMoney(wf.total_gp_carry)],
    ["Clawback Exposure", fmtMoney(wf.potential_clawback_exposure)],
  ].forEach(([l, v]) => {
    const s = el("div", "mini-stat");
    s.appendChild(el("span", "metric-label", l));
    s.appendChild(el("span", "mono", v));
    sm.appendChild(s);
  });
  const wb = document.getElementById("waterfallBars");
  clear(wb);
  const maxT = Math.max(1, ...wf.tiers.map((t) => Number(t.total_tier_amount || 0)));
  wf.tiers.forEach((t) => {
    const row = el("div", "wf-row");
    row.appendChild(el("span", null, t.tier_name));
    const trk = el("div", "bar-track");
    const fl = el("div", "bar-fill-exp");
    fl.style.width = `${Math.max((Number(t.total_tier_amount) / maxT) * 100, 2)}%`;
    trk.appendChild(fl);
    row.appendChild(trk);
    row.appendChild(el("span", "mono", fmtMoney(t.total_tier_amount)));
    wb.appendChild(row);
  });
}

function renderReconQueue(pkg) {
  const host = document.getElementById("reconTable");
  clear(host);
  const filtered = pkg.recon_breaks.filter((b) => {
    if (reconFilter === "OPEN") return b.signoff_status === "OPEN" || b.signoff_status === "ESCALATED";
    if (reconFilter === "CLEARED") return b.signoff_status !== "OPEN" && b.signoff_status !== "ESCALATED";
    return true;
  });
  const signOff = async (bid, act) => {
    const rev = document.getElementById("reviewerNameInput").value.trim() || "Controller_Admin";
    currentClosePkg = await apiFetch(`/api/recon/${encodeURIComponent(bid)}/signoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: act, reviewer: rev, note: `Action ${act} in Caliper` }),
    });
    renderClosePackage(currentClosePkg);
    toast(`${bid}: ${act}`);
  };
  host.appendChild(
    buildTable(
      ["Break ID", "Category", "Variance", "Status", "Actions"],
      filtered.map((b) => {
        const acts = el("div", "inline-controls");
        if (b.signoff_status === "OPEN" || b.signoff_status === "ESCALATED") {
          const b1 = el("button", "mini-action", b.classification === "TIMING" ? "Clear Timing" : "Approve AJE");
          b1.type = "button";
          b1.addEventListener("click", () => signOff(b.break_id, b.classification === "TIMING" ? "MARK_TIMING_CLEARED" : "APPROVE_AJE"));
          acts.appendChild(b1);
        } else if (b.signoff_status !== "AUTO_CLEARED") {
          const bR = el("button", "mini-action", "Reset");
          bR.type = "button";
          bR.addEventListener("click", () => signOff(b.break_id, "RESET"));
          acts.appendChild(bR);
        }
        return [
          el("span", "mono", b.break_id), b.category, numCell(fmtMoney(b.variance)),
          pill(b.signoff_status, b.signoff_status === "OPEN" ? "warn" : "pass"), acts,
        ];
      })
    )
  );
}

/* ---- VIEW 5: Liquidity & Pacing (Pure SVG Charts) ---- */
async function runForecast() {
  if (!activeTermSheet) return;
  const cash = document.getElementById("fcCashBuffer")?.value.trim() || "15000000.00";
  const res = await apiFetch("/api/forecast/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ term_sheet: activeTermSheet, available_cash: cash }),
  });
  const feeFc = res.fee_forecast;
  const cfFc = res.cashflow_forecast;
  const liq = res.liquidity_view;
  const curr = feeFc.currency || "USD";

  const kpis = document.getElementById("forecastKpis");
  clear(kpis);
  [
    ["Remaining Net Fees", fmtMoney(feeFc.total_net_fees, curr)],
    ["LP Fee Drag (% Comm)", `${feeFc.lp_fee_drag_pct}%`],
    ["Next-4Q Calls (Base / High)", `${fmtMoney(cfFc.next_4q_calls_base, curr)} / ${fmtMoney(cfFc.next_4q_calls_high, curr)}`],
    ["Liquidity Coverage (Base)", `${liq.liquidity_coverage_ratio_base}x`],
  ].forEach(([lbl, val]) => {
    const card = el("div", "mini-stat");
    card.appendChild(el("span", "metric-label", lbl));
    card.appendChild(el("span", "metric-value", val));
    kpis.appendChild(card);
  });

  renderTakahashiSvg(cfFc.base_band || [], curr);
  renderFeeStepDownSvg((feeFc.quarters || []).slice(0, 20), curr);

  const cfWrap = document.getElementById("fcCashflowTable");
  clear(cfWrap);
  cfWrap.appendChild(
    buildTable(
      ["Quarter", { label: "Calls", num: true }, { label: "Distributions", num: true }, { label: "Mgmt Fee", num: true }, { label: "Ending NAV", num: true }],
      (cfFc.base_band || []).map((pt) => [
        pt.quarter_label, numCell(fmtMoney(pt.call_amount, curr)),
        numCell(fmtMoney(pt.distribution_amount, curr)), numCell(fmtMoney(pt.management_fee, curr)),
        numCell(fmtMoney(pt.ending_nav, curr)),
      ])
    )
  );
  const feeWrap = document.getElementById("fcFeeTable");
  clear(feeWrap);
  feeWrap.appendChild(
    buildTable(
      ["Quarter", "Phase", { label: "Gross", num: true }, { label: "Offset", num: true }, { label: "Net Fee", num: true }],
      (feeFc.quarters || []).slice(0, 8).map((q) => [
        q.quarter_label, q.phase, numCell(fmtMoney(q.gross_fee, curr)),
        numCell(fmtMoney(q.expected_offset, curr)), numCell(fmtMoney(q.net_fee, curr)),
      ])
    )
  );
  document.getElementById("fcAssumptionsBox").textContent =
    `Model: ${cfFc.assumptions.model} · RC=${cfFc.assumptions.annual_rc} · Growth=${cfFc.assumptions.annual_growth} · Bow=${cfFc.assumptions.bow_factor} · Back-test: ${cfFc.backtest_summary.status}`;
}

function renderTakahashiSvg(pts, curr) {
  const host = document.getElementById("taChartSvgWrap");
  clear(host);
  if (!pts.length) return;
  const W = 560, H = 200, padL = 50, padB = 28, padT = 16, padR = 36;
  const cw = W - padL - padR, ch = H - padT - padB;
  const maxY = Math.max(1, ...pts.map((p) => Math.max(Number(p.call_amount) * 1.35, Number(p.distribution_amount))));
  const xOf = (i) => padL + (i / Math.max(pts.length - 1, 1)) * cw;
  const yOf = (v) => padT + ch - (v / maxY) * ch;

  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}` });
  // Gridlines
  [0, 0.5, 1].forEach((f) => {
    const y = padT + ch * (1 - f);
    svg.appendChild(svgEl("line", { x1: padL, y1: y, x2: W - padR, y2: y, stroke: "var(--border)", "stroke-dasharray": "3 3" }));
  });
  // Shaded Low-High Call Band (0.70x..1.35x Base)
  const polyPts = [
    ...pts.map((p, i) => `${xOf(i)},${yOf(Number(p.call_amount) * 1.35)}`),
    ...[...pts].reverse().map((p, ri) => `${xOf(pts.length - 1 - ri)},${yOf(Number(p.call_amount) * 0.7)}`),
  ].join(" ");
  svg.appendChild(svgEl("polygon", { points: polyPts, fill: "var(--accent)", opacity: "0.14" }));

  const callPath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(i)},${yOf(Number(p.call_amount))}`).join(" ");
  const distPath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(i)},${yOf(Number(p.distribution_amount))}`).join(" ");
  svg.appendChild(svgEl("path", { d: callPath, fill: "none", stroke: "#0f766e", "stroke-width": "2.4" }));
  svg.appendChild(svgEl("path", { d: distPath, fill: "none", stroke: "#b45309", "stroke-width": "2.2", "stroke-dasharray": "5 3" }));

  pts.forEach((p, i) => {
    const dot = svgEl("circle", { cx: xOf(i), cy: yOf(Number(p.call_amount)), r: 4, fill: "#0f766e" });
    dot.addEventListener("mouseenter", () => {
      document.getElementById("svgHoverReadout").textContent = `${p.quarter_label}: Call ${fmtMoney(p.call_amount, curr)} · Dist ${fmtMoney(p.distribution_amount, curr)}`;
    });
    svg.appendChild(dot);
    if (i % 2 === 0 || i === pts.length - 1) {
      const lbl = svgEl("text", { x: xOf(i), y: H - 6, "text-anchor": "middle", fill: "var(--text-muted)", "font-size": "10" });
      lbl.textContent = p.quarter_label;
      svg.appendChild(lbl);
    }
  });
  host.appendChild(svg);
}

function renderFeeStepDownSvg(quarters, curr) {
  const host = document.getElementById("feeCurveSvgWrap");
  clear(host);
  if (!quarters.length) return;
  const W = 560, H = 200, padL = 20, padB = 28, padT = 16, padR = 16;
  const cw = W - padL - padR, ch = H - padT - padB;
  const maxF = Math.max(1, ...quarters.map((q) => Number(q.gross_fee)));
  const bw = cw / quarters.length;

  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}` });
  quarters.forEach((q, i) => {
    const hNet = (Number(q.net_fee) / maxF) * ch;
    const x = padL + i * bw + 2;
    const y = padT + ch - hNet;
    const color = q.phase === "POST_STEP_DOWN" ? "#475569" : "#0f766e";
    svg.appendChild(svgEl("rect", { x, y, width: Math.max(bw - 4, 4), height: Math.max(hNet, 2), rx: 3, fill: color }));
    if (i === 0 || i === quarters.length - 1 || (i > 0 && q.phase !== quarters[i - 1].phase)) {
      const lbl = svgEl("text", { x: x + bw / 2, y: H - 6, "text-anchor": "middle", fill: "var(--text-muted)", "font-size": "10" });
      lbl.textContent = q.quarter_label;
      svg.appendChild(lbl);
    }
  });
  host.appendChild(svg);
}

/* ---- VIEW 6 & 7: Audit & Controls + Settings & Storage ---- */
async function loadAuditLedger() {
  const [ledgerData, ctrlData] = await Promise.all([
    apiFetch("/api/audit-ledger"),
    apiFetch("/api/control/jobs"),
  ]);
  const runsHost = document.getElementById("ledgerRunsTable");
  clear(runsHost);
  const runs = ledgerData.runs || [];
  if (!runs.length) {
    runsHost.appendChild(el("p", "muted-text", "No verification runs stored yet."));
  } else {
    runsHost.appendChild(
      buildTable(
        ["Run ID", "Fund", "Period", "Currency", { label: "Disagreements", num: true }, { label: "Variance", num: true }, "Actions"],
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
            populateStep2FromState();
            updateRailBadges();
            switchView("exceptionsView");
          });
          const verBtn = el("button", "mini-action", "Verify Hash");
          verBtn.type = "button";
          verBtn.addEventListener("click", async () => {
            const res = await apiFetch(`/api/runs/${encodeURIComponent(r.run_id)}/verify-manifest`, { method: "POST" });
            toast(`Manifest ${res.status}`);
          });
          acts.appendChild(openBtn);
          acts.appendChild(verBtn);
          return [
            el("span", "mono", r.run_id), el("span", "mono", r.fund_id), r.period_label, r.currency || "USD",
            numCell(String(r.disagreement_count)), numCell(fmtMoney(r.total_material_variance, r.currency || "USD")), acts,
          ];
        })
      )
    );
  }

  const sigHost = document.getElementById("controlSignoffsTable");
  clear(sigHost);
  const sigs = ctrlData.signoffs || [];
  if (!sigs.length) sigHost.appendChild(el("p", "muted-text", "No exception sign-offs recorded yet."));
  else sigHost.appendChild(buildTable(["Signoff ID", "Run", "Item", "Status", "Preparer", "Reviewer"], sigs.map((s) => [el("span", "mono", s.signoff_id), el("span", "mono", s.run_id), el("span", "mono", s.item_id), pill(s.status, "pass"), s.preparer, s.reviewer])));

  const auditHost = document.getElementById("ledgerAuditTable");
  clear(auditHost);
  auditHost.appendChild(buildTable(["Timestamp", "Event", "Actor", "Details"], (ledgerData.audit_log || []).slice(-12).reverse().map((ev) => [el("span", "mono muted-text", ev.timestamp_utc), ev.event_type, ev.actor, ev.details])));
}

async function loadSettingsView() {
  const data = await apiFetch("/api/system/deployment-mode");
  const host = document.getElementById("deploymentModeCard");
  clear(host);
  [
    ["Engine Version", data.version],
    ["Storage Mode", data.deployment_mode],
    ["Local Only (0 LLM Math)", String(data.local_only)],
    ["SQLite State Path", data.sqlite_path],
    ["MCP Workspace Sandbox", data.workspace_sandbox_dir],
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
    ["Local-Only Residency", String(data.local_only)],
    ["LLM Provider", `${data.llm_provider} (zero LLM ledger math)`],
    ["Outbound Requests", String(data.outbound_network_requests)],
    ["CSP Policy", data.csp_policy],
  ].forEach(([k, v]) => {
    const r = el("div", "mini-stat-row top-gap");
    r.appendChild(el("span", "muted-text", k));
    r.appendChild(el("span", "mono", v));
    body.appendChild(r);
  });
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") || "light";
  const next = cur === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  const ic = document.getElementById("themeIcon");
  clear(ic);
  ic.appendChild(renderIcon(next === "dark" ? "sun" : "moon", 15));
}

function openNewFundDrawer() {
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
  const cmds = [
    ["Home — Portfolio Verdict", "View", () => switchView("homeView")],
    ["Inbox — Drop or Batch Verify", "View", () => switchView("inboxView")],
    ["Exceptions — Split-Screen Triage", "View", () => switchView("exceptionsView")],
    ["Funds — Directory & Terms", "View", () => switchView("fundsView")],
    ["Liquidity & Pacing — SVG Forecast", "View", () => switchView("liquidityView")],
    ["Audit & Controls — Ledger", "View", () => switchView("auditView")],
    ["Settings & Storage", "View", () => switchView("settingsView")],
    ["Add New Fund (3-Way Wizard)", "Action", openNewFundDrawer],
    ["Run TZP_2025 SEC Benchmark", "Benchmark", async () => { await runBenchmarkCase("TZP_2025"); switchView("exceptionsView"); }],
    ["Toggle Daylight / Obsidian Theme", "Theme", toggleTheme],
  ].filter(([lbl]) => lbl.toLowerCase().includes(query.trim().toLowerCase()));
  cmds.forEach(([lbl, tag, fn]) => {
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
  document.querySelectorAll(".rail-item").forEach((b) => b.addEventListener("click", () => switchView(b.getAttribute("data-view"))));
  document.getElementById("mobileRailBtn").addEventListener("click", () => document.getElementById("osRail").classList.toggle("open"));
  document.getElementById("homeRefreshBtn").addEventListener("click", loadHomeSummary);
  document.getElementById("homeGoExceptionsBtn").addEventListener("click", () => switchView("exceptionsView"));
  document.getElementById("homeGoLiquidityBtn").addEventListener("click", () => switchView("liquidityView"));
  document.getElementById("globalUploadBtn").addEventListener("click", () => { switchView("inboxView"); document.getElementById("fileInput").click(); });
  document.getElementById("openNewFundBtn").addEventListener("click", openNewFundDrawer);
  document.getElementById("fundsOpenNewBtn").addEventListener("click", openNewFundDrawer);
  document.getElementById("newFundCloseBtn").addEventListener("click", closeNewFundDrawer);
  document.getElementById("newFundBackdrop").addEventListener("click", closeNewFundDrawer);

  // Global drag-anywhere overlay
  window.addEventListener("dragover", (e) => { e.preventDefault(); document.getElementById("globalDropOverlay").classList.remove("hidden"); });
  document.getElementById("globalDropOverlay").addEventListener("dragleave", () => document.getElementById("globalDropOverlay").classList.add("hidden"));
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    document.getElementById("globalDropOverlay").classList.add("hidden");
    const f = e.dataTransfer?.files?.[0];
    if (f) handleUpload(f);
  });

  // Topbar Fund Switcher
  document.getElementById("quickRunBenchmarkBtn").addEventListener("click", async () => {
    const val = document.getElementById("fundSelector").value;
    if (val.startsWith("SEC:")) { await runBenchmarkCase(val.slice(4)); switchView("exceptionsView"); }
    else if (val.startsWith("FUND:")) {
      const fRes = await apiFetch("/api/funds");
      const found = (fRes.funds || []).find((f) => f.fund_id === val.slice(5));
      if (found) { activeTermSheet = found.term_sheet; populateStep2FromState(); switchView("fundsView"); }
    }
  });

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

  // Batch Inbox
  document.getElementById("runBatchDemoBtn").addEventListener("click", async () => {
    const res = await apiFetch("/api/control/batch-run?demo=true", { method: "POST" });
    renderBatchJobsTable(res.jobs || []);
    toast(`Batch complete: ${res.counts.EXCEPTIONS} exceptions, ${res.counts.QUARANTINED} quarantined, ${res.counts.SKIPPED_DUPLICATE} skipped`);
  });
  document.getElementById("batchFilesInput").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    const res = await apiFetch("/api/control/batch-run", { method: "POST", body: fd });
    renderBatchJobsTable(res.jobs || []);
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

  document.getElementById("signoffActiveBreakBtn").addEventListener("click", async () => {
    const items = getFilteredTriageItems();
    const brk = items[selectedTriageIdx];
    if (!brk || !activeReport) return;
    const rev = document.getElementById("ctrlReviewerInput").value.trim();
    await apiFetch("/api/control/signoff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ run_id: activeReport.run_id, item_id: brk.item_id, fund_id: activeReport.fund_id, status: "APPROVED", preparer: "caliper-engine", reviewer: rev, note: "Split-screen 4-eyes signoff" }),
    });
    toast(`Signed off ${brk.item_id} (${rev})`);
  });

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
    bot.appendChild(el("div", "top-gap", res.answer));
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
    if (tab === "close" && !currentClosePkg) loadClose();
  }));
  document.getElementById("fPerspective").addEventListener("change", applyPerspectiveVisibility);
  document.getElementById("saveFundBtn").addEventListener("click", async () => {
    syncFormToTermSheet();
    await apiFetch("/api/funds", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ term_sheet: activeTermSheet }) });
    await refreshFundSelector();
    await loadFundsDirectory();
    toast(`Saved ${activeTermSheet.fund_name}`);
  });
  document.getElementById("verifyStep2Btn").addEventListener("click", async () => {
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
    updateRailBadges();
    switchView("exceptionsView");
  });
  document.getElementById("addPartnerBtn").addEventListener("click", () => {
    if (!activeTermSheet) return;
    activeTermSheet.partners.push({ partner_id: `LP-0${activeTermSheet.partners.length + 1}`, partner_name: "New LP", commitment_usd: "10000000.00", is_gp: false, fee_exempt: false, excused_deal_ids: [] });
    renderPartnerMatrix();
  });
  document.getElementById("addPortCoBtn").addEventListener("click", () => {
    if (!activeTermSheet) return;
    activeTermSheet.portfolio_fee_items.push({ item_id: `D-${activeTermSheet.portfolio_fee_items.length + 1}`, portfolio_company: "New Co", deal_id: "DEAL-NEW", fee_type: "MONITORING", gross_amount: "0.00", lpa_basis_amount: "10000000.00", write_down_amount: "0.00" });
    renderPortCoMatrix();
  });

  // + New Fund 3-Way Wizard
  document.getElementById("applyTemplateBtn").addEventListener("click", async () => {
    const tid = document.getElementById("ilpaTemplateSelect").value || "ILPA_2020_WOF";
    const res = await apiFetch(`/api/templates/${encodeURIComponent(tid)}/build`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
    activeTermSheet = res.term_sheet;
    populateStep2FromState();
    closeNewFundDrawer();
    switchView("fundsView");
    toast(`Loaded ${tid}`);
  });
  document.getElementById("inferDemoTermsBtn").addEventListener("click", async () => {
    const partners = activeTermSheet?.partners || [{ partner_id: "LP-01", commitment_usd: "50000000.00" }, { partner_id: "LP-02", commitment_usd: "50000000.00" }];
    const comm = partners.filter((p) => !p.is_gp && !p.fee_exempt).reduce((a, p) => a + Number(p.commitment_usd || 0), 0) || 100000000;
    const sample = [
      { period_label: "Q1 2025", period_start: "2025-01-01", period_end: "2025-03-31", invested_capital: String(comm * 0.6), reported_fees_by_partner: { "LP-01": String(comm * 0.0025), "LP-02": String(comm * 0.0025) } },
      { period_label: "Q2 2025", period_start: "2025-04-01", period_end: "2025-06-30", invested_capital: String(comm * 0.7), reported_fees_by_partner: { "LP-01": String(comm * 0.0025), "LP-02": String(comm * 0.0025) } },
      { period_label: "Q3 2025", period_start: "2025-07-01", period_end: "2025-09-30", invested_capital: String(comm * 0.65), reported_fees_by_partner: { "LP-01": String(comm * 0.65 * 0.00375 * 0.5), "LP-02": String(comm * 0.65 * 0.00375 * 0.5) } },
      { period_label: "Q4 2025", period_start: "2025-10-01", period_end: "2025-12-31", invested_capital: String(comm * 0.60), reported_fees_by_partner: { "LP-01": String(comm * 0.60 * 0.00375 * 0.5), "LP-02": String(comm * 0.60 * 0.00375 * 0.5) } },
    ];
    const res = await apiFetch("/api/intake/infer-terms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ partners, historical_notices: sample }) });
    activeTermSheet = res.term_sheet;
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
    populateStep2FromState();
    closeNewFundDrawer();
    switchView("fundsView");
    toast("Applied verified LPA citations");
  });

  // Close & Clause Presets
  document.getElementById("runCloseBtn").addEventListener("click", runClose);
  document.getElementById("stressSlider").addEventListener("input", async (e) => {
    document.getElementById("stressReadout").textContent = `${e.target.value}% NAV`;
    const wf = await apiFetch(`/api/waterfall/stress?nav_multiplier=${encodeURIComponent(String(Number(e.target.value) / 100))}`);
    renderWaterfallDetails(wf);
  });
  document.getElementById("testHallucinationBtn").addEventListener("click", async () => {
    const data = await apiFetch("/api/ai/test-hallucination", { method: "POST" });
    const g = data.grounding_result;
    const b = document.getElementById("hallucinationBanner");
    b.classList.remove("hidden");
    b.textContent = g.passed ? "Verified" : `Anti-Hallucination Gate BLOCKED: ${g.ungrounded_claims.join(", ")}`;
  });
  document.querySelectorAll("[data-clause]").forEach((b) => b.addEventListener("click", () => { document.getElementById("clauseInput").value = b.getAttribute("data-clause"); }));
  document.getElementById("synthBtn").addEventListener("click", async () => {
    const data = await apiFetch("/api/rules/synthesize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clause_text: document.getElementById("clauseInput").value }) });
    lastCompiledRule = data.rule;
    document.getElementById("ruleEmpty").classList.add("hidden");
    document.getElementById("ruleOutput").classList.remove("hidden");
    document.getElementById("astJsonPre").textContent = JSON.stringify(data.rule.ast, null, 2);
    const bt = document.getElementById("boundaryTestsTable"); clear(bt);
    bt.appendChild(buildTable(["Test", "Expected", "Actual", "Status"], data.boundary_tests.map((t) => [t.test_name, numCell(t.expected), numCell(t.actual), pill(t.status, "pass")])));
    document.getElementById("attachRuleBtn").classList.remove("hidden");
  });
  document.getElementById("attachRuleBtn").addEventListener("click", () => {
    if (!lastCompiledRule || !activeTermSheet) return;
    lastCompiledRule.approved_by = "Controller";
    activeTermSheet.custom_rules = [lastCompiledRule];
    toast(`Attached ${lastCompiledRule.rule_id}`);
  });

  // Liquidity, Backup, NDA Mask & Global Shortcuts
  document.getElementById("runForecastBtn").addEventListener("click", runForecast);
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
    await loadAuditLedger();
  });
  document.getElementById("anonymizeToggleBtn").addEventListener("click", () => {
    anonymizeMode = !anonymizeMode;
    document.getElementById("anonymizeToggleBtn").textContent = `NDA Mask: ${anonymizeMode ? "On" : "Off"}`;
    document.getElementById("anonymizeToggleBtn").classList.toggle("active", anonymizeMode);
    if (activeViewId === "exceptionsView") renderExceptionsWorkbench();
    if (activeViewId === "homeView") loadHomeSummary();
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

  loadTemplatesCatalog();
  refreshFundSelector().then(() => runBenchmarkCase("TZP_2025")).then(() => loadHomeSummary());
}

init();
