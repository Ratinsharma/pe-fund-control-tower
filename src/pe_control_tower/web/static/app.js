/* Caliper · PE Fund Control Tower v0.3.0 — Strict DOM Construction (zero unsafe HTML) */
"use strict";

const ICON_PATHS = {
  calculator: "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm3 4h6m-6 5h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01",
  branch: "M6 3v12m0 0a3 3 0 1 0 3 3m-3-3a3 3 0 0 1 3-3h6a3 3 0 0 0 3-3V6m0 0a3 3 0 1 0-3-3",
  layers: "M12 3L3 8l9 5 9-5-9-5zm-9 9l9 5 9-5M3 16l9 5 9-5",
  journal: "M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2V4zm4 4h6m-6 4h6m-6 4h4",
  search: "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm6-2l4 4",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0-13v2m0 14v2M4.9 4.9l1.4 1.4m11.4 11.4l1.4 1.4M3 12h2m14 0h2M4.9 19.1l1.4-1.4m11.4-11.4l1.4-1.4",
  menu: "M4 7h16M4 12h16M4 17h16",
  close: "M6 6l12 12M18 6L6 18",
  upload: "M12 16V5m0 0l-4 4m4-4l4 4M5 19h14",
};

let activeCaseId = "TZP_2025";
let activeTermSheet = null;
let activeNoticeItems = [];
let activeReport = null;
let activeHypotheses = [];
let activeExportUrls = { excel: "#", pdf: "#" };
let activeSteps = [];
let uploadedFile = null;
let savedFunds = [];
let secCases = [];
let currentClosePkg = null;
let reconFilter = "ALL";
let anonymizeMode = false;
let lastCompiledRule = null;
let currentManifestHash = "";
let currentInquiryPlain = "";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function svgIcon(name, size = 15) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICON_PATHS[name] || ICON_PATHS.calculator);
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.8");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.appendChild(path);
  return svg;
}

function hydrateIcons() {
  document.querySelectorAll("[data-icon]").forEach((host) => {
    clear(host);
    host.appendChild(svgIcon(host.getAttribute("data-icon"), 15));
  });
}

function fmtMoney(val, currency = "USD") {
  if (val === null || val === undefined || val === "") return "—";
  const num = Number(val);
  if (Number.isNaN(num)) return String(val);
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency || "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

function fmtMult(val) {
  const num = Number(val);
  return Number.isNaN(num) ? String(val) : `${num.toFixed(2)}x`;
}

function parsePctToDecimal(raw) {
  const s = String(raw || "").trim();
  if (s.endsWith("%")) {
    const n = Number(s.slice(0, -1).trim());
    return Number.isNaN(n) ? "0.02" : (n / 100).toFixed(6);
  }
  const n = Number(s);
  if (!Number.isNaN(n) && n > 1) return (n / 100).toFixed(6);
  return s || "0.00";
}

function decimalToPctStr(dec) {
  const n = Number(dec);
  return Number.isNaN(n) ? String(dec) : `${(n * 100).toFixed(2)}%`;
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

function humanLabel(code) {
  const map = {
    NOT_APPLICABLE: "GP Pre-Release",
    COMPLETE_VERIFIED: "Amendments Verified",
    PROVISIONAL_UNCONFIRMED_AMENDMENTS: "Provisional",
    PENDING_REVIEW: "Pending Review",
    VERIFIED_TIE_OUT: "Verified Tie-Out",
    BLOCKED_HARD_FAILURE: "Hard Failure",
    AUTO_CLEARED: "Auto-Cleared",
    AJE_APPROVED: "AJE Approved",
    TIMING_CLEARED: "Timing Cleared",
    OPEN: "Open",
    ESCALATED: "Escalated",
  };
  return map[code] || String(code || "").replaceAll("_", " ");
}

function showError(msg) {
  const banner = document.getElementById("globalErrorBanner");
  if (!msg) {
    banner.classList.add("hidden");
    banner.textContent = "";
    return;
  }
  banner.textContent = msg;
  banner.classList.remove("hidden");
}

async function apiFetch(url, options = {}) {
  showError("");
  try {
    const res = await fetch(url, options);
    if (!res.ok) {
      let detail = `Request failed (${res.status})`;
      try {
        const body = await res.json();
        if (body.detail) detail = body.detail;
      } catch (_) {}
      throw new Error(detail);
    }
    return await res.json();
  } catch (err) {
    showError(err.message || "Network error");
    throw err;
  }
}

function toast(msg) {
  const stack = document.getElementById("toastStack");
  const t = el("div", "toast", msg);
  stack.appendChild(t);
  setTimeout(() => t.remove(), 2500);
}

function copyText(text, label) {
  if (!navigator.clipboard) { toast("Clipboard unavailable"); return; }
  navigator.clipboard.writeText(text).then(() => toast(`${label} copied`));
}

function pill(text, tone = "neutral") {
  return el("span", `pill pill-${tone}`, text);
}

function numCell(val) {
  return { __num: true, val };
}

function buildTable(headers, rows) {
  const table = el("table");
  const thead = el("thead");
  const hr = el("tr");
  headers.forEach((h) => {
    const label = typeof h === "string" ? h : h.label;
    hr.appendChild(el("th", typeof h === "object" && h.num ? "num" : null, label));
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

let stagedPdfLines = [];
let lastLpaDraft = null;

function switchView(viewId) {
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.querySelectorAll(".island-tab").forEach((t) => t.classList.remove("active"));
  document.getElementById(viewId)?.classList.add("active");
  document.querySelector(`.island-tab[data-view="${viewId}"]`)?.classList.add("active");
  document.getElementById("islandNav").classList.remove("open");
  window.scrollTo({ top: 0, behavior: "auto" });
  if (viewId === "ledgerView") loadAuditLedger();
  if (viewId === "closeView" && !currentClosePkg) loadClose();
  if (viewId === "forecastView" && activeTermSheet) runForecast();
  if (viewId === "controlView") loadControlView();
}

function goToStep(stepNum) {
  document.querySelectorAll(".step-pill").forEach((p) => {
    p.classList.toggle("active", Number(p.getAttribute("data-step")) === stepNum);
  });
  [1, 2, 3].forEach((n) => {
    document.getElementById(`step${n}Panel`)?.classList.toggle("active", n === stepNum);
  });
  window.scrollTo({ top: 0, behavior: "auto" });
}

/* ---- Pipeline Bar ---- */
function renderPipelineBar(steps) {
  activeSteps = steps || [];
  const host = document.getElementById("pipelineStages");
  const trace = document.getElementById("technicalTracePanel");
  clear(host);
  clear(trace);

  const labels = activeSteps.length
    ? activeSteps
    : [
        { step_number: "01", agent: "Notice Ingestion & Mapper", status: "READY", duration_ms: 0, tool_call: "Awaiting upload or benchmark", summary: "Ready to parse XLSX, CSV, or PDF." },
        { step_number: "02", agent: "Exact-Cent Engine", status: "READY", duration_ms: 0, tool_call: "28-digit Decimal core", summary: "Zero float arithmetic." },
        { step_number: "03", agent: "Root-Cause Analysis", status: "READY", duration_ms: 0, tool_call: "Sensitivity sweep", summary: "Pinpoints fee-basis & offset drivers." },
        { step_number: "04", agent: "Audit Pack & Sealer", status: "READY", duration_ms: 0, tool_call: "SHA-256 RunManifest", summary: "Seals Excel, PDF & .pecheck store." },
      ];

  labels.forEach((s) => {
    const cls = s.status === "DISAGREEMENT" ? "warn" : s.status === "VERIFIED" ? "done" : "";
    const chip = el("div", `stage-chip ${cls}`);
    chip.appendChild(el("span", "mono", s.step_number));
    chip.appendChild(el("span", null, s.agent));
    if (s.duration_ms) chip.appendChild(el("span", "mono muted-text", `${s.duration_ms}ms`));
    host.appendChild(chip);

    const card = el("div", "trace-card");
    card.appendChild(el("strong", null, `${s.step_number} · ${s.agent}`));
    card.appendChild(el("div", "mono muted-text", s.tool_call));
    card.appendChild(el("p", "muted-text", s.summary));
    trace.appendChild(card);
  });
}

/* ---- Fund Selector & Step 1 Benchmarks ---- */
async function refreshFundSelector() {
  const [cases, funds] = await Promise.all([apiFetch("/api/sec-cases"), apiFetch("/api/funds")]);
  secCases = cases;
  savedFunds = funds;

  const sel = document.getElementById("fundSelector");
  clear(sel);
  if (funds.length) {
    const grp1 = el("optgroup");
    grp1.label = "My Saved Funds (.pecheck)";
    funds.forEach((f) => {
      const opt = el("option", null, `${f.fund_name} (${f.currency})`);
      opt.value = `FUND:${f.fund_id}`;
      grp1.appendChild(opt);
    });
    sel.appendChild(grp1);
  }
  const grp2 = el("optgroup");
  grp2.label = "SEC Enforcement Benchmarks";
  cases.forEach((c) => {
    const opt = el("option", null, `${c.title} (${c.case_id})`);
    opt.value = `SEC:${c.case_id}`;
    grp2.appendChild(opt);
  });
  sel.appendChild(grp2);

  const stack = document.getElementById("benchmarkStack");
  clear(stack);
  cases.forEach((fx) => {
    const row = el("div", "benchmark-row");
    const info = el("div");
    info.appendChild(el("div", "benchmark-title", fx.title));
    info.appendChild(el("div", "benchmark-sub", `${fx.sec_order_ref} · Restitution ${fx.returned_to_lps_usd}`));
    const btn = el("button", "btn btn-primary btn-sm", "Run Audit");
    btn.type = "button";
    btn.addEventListener("click", () => runBenchmarkCase(fx.case_id));
    row.appendChild(info);
    row.appendChild(btn);
    stack.appendChild(row);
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
  populateStep2FromState();
  renderPipelineBar(orch.steps);
  activeReport = orch.report;
  activeHypotheses = orch.hypotheses;
  activeExportUrls = { excel: orch.excel_url, pdf: orch.pdf_url };
  renderDossier();
  goToStep(3);
  refreshFundSelector().catch(() => {});
  toast(`Verified ${caseId} (${orch.total_duration_ms} ms)`);
}

/* ---- Step 1 Upload & HITL Column Mapper ---- */
async function handleUpload(file, overrides = {}) {
  if (!file) return;
  uploadedFile = file;
  const statusEl = document.getElementById("uploadStatus");
  statusEl.classList.remove("hidden");
  statusEl.textContent = `Scanning ${file.name}...`;

  if (file.name.toLowerCase().endsWith(".pdf")) {
    const fdPdf = new FormData();
    fdPdf.append("file", file);
    const staged = await apiFetch("/api/intake/pdf-stage", { method: "POST", body: fdPdf });
    stagedPdfLines = staged.staged_items || [];
    statusEl.textContent = `${staged.file_name} · ${staged.page_count} page(s) · ${stagedPdfLines.length} line(s) staged for user confirmation`;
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
              chk,
              el("span", "mono nowrap", row.partner_id),
              row.category,
              numCell(fmtMoney(row.reported_amount, row.currency)),
              `p.${row.page_number}`,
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

  document.getElementById("pdfConfirmBox")?.classList.add("hidden");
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

  const populateColSelect = (selId, selectedVal, allowNone = false) => {
    const sel = document.getElementById(selId);
    clear(sel);
    if (allowNone) sel.appendChild(el("option", null, "— None —")).value = "";
    prof.headers.forEach((h) => {
      if (!h) return;
      const o = el("option", null, h);
      o.value = h;
      if (selectedVal && h === selectedVal) o.selected = true;
      sel.appendChild(o);
    });
  };
  populateColSelect("mPartnerCol", prof.suggested_mapping.partner_id);
  populateColSelect("mAmountCol", prof.suggested_mapping.reported_amount || prof.suggested_mapping.net_fee, true);
  populateColSelect("mOffsetCol", prof.suggested_mapping.fee_offset, true);

  const subBadge = document.getElementById("subtotalGateBadge");
  subBadge.textContent = imp.subtotal_tied
    ? `Subtotal Tied (${imp.items.length} items)`
    : `Subtotal Mismatch (stated ${imp.stated_subtotal} vs ${imp.computed_subtotal})`;
  subBadge.className = `pill ${imp.subtotal_tied ? "pill-pass" : "pill-fail"}`;

  const rawWrap = document.getElementById("rawPreviewWrap");
  clear(rawWrap);
  const hdrIdx = (imp.header_row_used || 1) - 1;
  const tbl = el("table");
  const tbody = el("tbody");
  (prof.raw_rows || []).slice(0, 12).forEach((row, rIdx) => {
    const tr = el("tr", rIdx === hdrIdx ? "raw-hdr-row" : "");
    tr.appendChild(el("td", "mono muted-text", `R${rIdx + 1}`));
    row.slice(0, 6).forEach((cell) => tr.appendChild(el("td", null, cell)));
    tbody.appendChild(tr);
  });
  tbl.appendChild(tbody);
  rawWrap.appendChild(tbl);

  activeNoticeItems = imp.items;
  if (!activeTermSheet) {
    const fx = await apiFetch("/api/sec-cases/TZP_2025/fixture");
    activeTermSheet = fx.term_sheet;
  }
  populateStep2FromState();
}

/* ---- Step 2 LPA Form, Partners & Multi-Deal Matrices ---- */
function populateStep2FromState() {
  if (!activeTermSheet) return;
  const ts = activeTermSheet;
  document.getElementById("fFundId").value = ts.fund_id || "";
  document.getElementById("fFundName").value = ts.fund_name || "";
  document.getElementById("fPeriod").value = ts.period_label || "";
  document.getElementById("fCurrency").value = ts.currency || "USD";
  document.getElementById("fPerspective").value = ts.perspective || "GP_PRE_RELEASE";
  document.getElementById("fDayCount").value = ts.day_count || "QUARTERLY_1_4";
  document.getElementById("fRatePre").value = decimalToPctStr(ts.annual_fee_rate_pre || "0.02");
  document.getElementById("fRatePost").value = decimalToPctStr(ts.annual_fee_rate_post || "0.015");
  document.getElementById("fStepTrigger").value = ts.step_down_trigger || "NONE";
  document.getElementById("fStepDate").value = ts.step_down_date || "";
  document.getElementById("fBasisLevel").value = ts.basis_level || "PORTFOLIO_COMPANY_LEVEL";
  document.getElementById("fBillingTiming").value = ts.billing_timing || "IN_ARREARS";
  document.getElementById("fOffsetPct").value = decimalToPctStr(ts.offset_percentage || "1.0");
  document.getElementById("fTrueUp").value = ts.prior_period_true_up || "0.00";
  document.getElementById("fFeeWaiver").value = ts.fee_waiver_amount || "0.00";
  document.getElementById("fIncludeDefInt").checked = Boolean(ts.traps?.include_deferred_fee_interest_in_offset);
  document.getElementById("fExcludeGp").checked = Boolean(ts.traps?.exclude_gp_commitment_from_fee_base);

  togglePerspectiveVisibility();
  renderPartnerMatrix();
  renderPortCoMatrix();
  renderEditableLines();
}

function togglePerspectiveVisibility() {
  const isLp = document.getElementById("fPerspective").value === "LP_ONLY";
  document.querySelectorAll(".gp-only-field").forEach((n) => n.classList.toggle("hidden", isLp));
  document.getElementById("lpModeCallout").classList.toggle("hidden", !isLp);
}

function renderPartnerMatrix() {
  const wrap = document.getElementById("partnerMatrixWrap");
  clear(wrap);
  const partners = activeTermSheet?.partners || [];
  wrap.appendChild(
    buildTable(
      ["ID", "Commitment", "Override %", "Excused Deal", "Prior CF"],
      partners.map((p, idx) => {
        const commInp = el("input", "tbl-input mono");
        commInp.value = p.commitment_usd;
        commInp.addEventListener("input", () => { p.commitment_usd = commInp.value; });

        const rateInp = el("input", "tbl-input mono");
        rateInp.value = p.fee_rate_override ? decimalToPctStr(p.fee_rate_override) : "";
        rateInp.placeholder = "LPA";
        rateInp.addEventListener("input", () => {
          p.fee_rate_override = rateInp.value.trim() ? parsePctToDecimal(rateInp.value) : null;
        });

        const excInp = el("input", "tbl-input mono");
        excInp.value = (p.excused_deal_ids || []).join(",");
        excInp.placeholder = "None";
        excInp.addEventListener("input", () => {
          p.excused_deal_ids = excInp.value.split(",").map((s) => s.trim()).filter(Boolean);
        });

        const cfInp = el("input", "tbl-input mono");
        cfInp.value = p.prior_offset_carryforward || "0.00";
        cfInp.addEventListener("input", () => { p.prior_offset_carryforward = cfInp.value || "0.00"; });

        return [el("span", "mono nowrap", maskPartner(p.partner_id)), commInp, rateInp, excInp, cfInp];
      })
    )
  );
}

function renderPortCoMatrix() {
  const wrap = document.getElementById("portCoMatrixWrap");
  clear(wrap);
  const items = activeTermSheet?.portfolio_fee_items || [];
  wrap.appendChild(
    buildTable(
      ["Company", "Type", "Basis", "Write-Down", "Def. Int."],
      items.map((it) => {
        const typeSel = el("select", "tbl-input");
        ["TRANSACTION", "MONITORING", "DEFERRED_INTEREST", "DIRECTORS_FEE", "BREAKUP_FEE", "ORG_EXPENSE_EXCESS", "OTHER"].forEach((t) => {
          const o = el("option", null, t);
          o.value = t;
          if (t === it.fee_type) o.selected = true;
          typeSel.appendChild(o);
        });
        typeSel.addEventListener("change", () => { it.fee_type = typeSel.value; });

        const basisInp = el("input", "tbl-input mono");
        basisInp.value = it.lpa_basis_amount || "0.00";
        basisInp.addEventListener("input", () => { it.lpa_basis_amount = basisInp.value || "0.00"; });

        const wdInp = el("input", "tbl-input mono");
        wdInp.value = it.write_down_amount || "0.00";
        wdInp.addEventListener("input", () => { it.write_down_amount = wdInp.value || "0.00"; });

        const diInp = el("input", "tbl-input mono");
        diInp.value = it.deferred_interest_amount || "0.00";
        diInp.addEventListener("input", () => { it.deferred_interest_amount = diInp.value || "0.00"; });

        return [it.portfolio_company, typeSel, basisInp, wdInp, diInp];
      })
    )
  );
}

function renderEditableLines() {
  document.getElementById("lineCount").textContent = String(activeNoticeItems.length);
  const wrap = document.getElementById("editableLinesWrap");
  clear(wrap);
  activeNoticeItems.forEach((it) => {
    const row = el("div", "line-editor-row");
    row.appendChild(el("span", "mono", maskPartner(it.partner_id)));
    row.appendChild(el("span", "pill pill-neutral", it.category));
    row.appendChild(el("span", "muted-text", it.description || it.partner_name || "Notice line"));
    const inp = el("input", "mono");
    inp.type = "text";
    inp.value = String(it.reported_amount);
    inp.addEventListener("input", () => { it.reported_amount = inp.value; });
    row.appendChild(inp);
    wrap.appendChild(row);
  });
}

function collectTermSheetFromForm() {
  const ts = JSON.parse(JSON.stringify(activeTermSheet));
  ts.fund_id = document.getElementById("fFundId").value.trim() || "CUSTOM-FUND";
  ts.fund_name = document.getElementById("fFundName").value.trim() || "Custom Fund";
  ts.period_label = document.getElementById("fPeriod").value.trim() || "Q1 2026";
  ts.currency = document.getElementById("fCurrency").value;
  ts.perspective = document.getElementById("fPerspective").value;
  ts.day_count = document.getElementById("fDayCount").value;
  ts.annual_fee_rate_pre = parsePctToDecimal(document.getElementById("fRatePre").value);
  ts.annual_fee_rate_post = parsePctToDecimal(document.getElementById("fRatePost").value);
  ts.step_down_trigger = document.getElementById("fStepTrigger").value;
  ts.step_down_date = document.getElementById("fStepDate").value || null;
  ts.basis_level = document.getElementById("fBasisLevel").value;
  ts.billing_timing = document.getElementById("fBillingTiming").value;
  ts.offset_percentage = parsePctToDecimal(document.getElementById("fOffsetPct").value);
  ts.prior_period_true_up = document.getElementById("fTrueUp").value || "0.00";
  ts.fee_waiver_amount = document.getElementById("fFeeWaiver").value || "0.00";

  const tol = document.getElementById("fTolerancePreset").value;
  if (tol === "STRICT") { ts.rounding_tolerance_per_lp = "0.00"; ts.rounding_tolerance_fund = "0.00"; }
  else if (tol === "MATERIAL") { ts.rounding_tolerance_per_lp = "100.00"; ts.rounding_tolerance_fund = "500.00"; }
  else { ts.rounding_tolerance_per_lp = "0.05"; ts.rounding_tolerance_fund = "0.50"; }

  ts.traps = ts.traps || {};
  ts.traps.include_deferred_fee_interest_in_offset = document.getElementById("fIncludeDefInt").checked;
  ts.traps.exclude_gp_commitment_from_fee_base = document.getElementById("fExcludeGp").checked;
  return ts;
}

async function runCustomVerification() {
  const ts = collectTermSheetFromForm();
  activeTermSheet = ts;
  const data = await apiFetch("/api/fees/verify-custom", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ term_sheet: ts, notice_items: activeNoticeItems, save_to_ledger: true }),
  });
  activeReport = data.report;
  activeHypotheses = data.hypotheses;
  activeExportUrls = { excel: data.excel_url, pdf: data.pdf_url };
  renderDossier();
  goToStep(3);
  toast(`Verified ${ts.fund_name} (${activeReport.disagreement_count} break(s))`);
}

/* ---- Step 3 Dossier & Click-to-Prove Drawer ---- */
function renderDossier() {
  if (!activeReport) return;
  const r = activeReport;
  const curr = r.currency || "USD";
  document.getElementById("dossierEmpty").classList.add("hidden");
  document.getElementById("dossierContent").classList.remove("hidden");

  document.getElementById("dossierTitle").textContent = anonymizeMode
    ? `Confidential Fund (${r.period_label})`
    : `${r.fund_name} (${r.period_label})`;
  document.getElementById("dossierAmendBadge").textContent = humanLabel(r.amendment_status);
  currentManifestHash = r.manifest_sha256;
  document.getElementById("dossierRunMeta").textContent = `${r.run_id} · SHA-256 ${r.manifest_sha256.slice(0, 16)}...`;

  const anonSuffix = anonymizeMode ? "?anonymize=true" : "";
  document.getElementById("dossierExcelLink").setAttribute("href", `${activeExportUrls.excel}${anonSuffix}`);
  document.getElementById("dossierPdfLink").setAttribute("href", `${activeExportUrls.pdf}${anonSuffix}`);

  const execUl = document.getElementById("execSummaryList");
  clear(execUl);
  (r.executive_summary || []).forEach((line) => execUl.appendChild(el("li", null, maskText(line))));

  const varEl = document.getElementById("spotlightVariance");
  varEl.textContent = fmtMoney(r.total_material_variance, curr);
  varEl.className = `spotlight-number${Number(r.total_material_variance) === 0 ? " clean" : ""}`;
  document.getElementById("spotlightSub").textContent = `${r.disagreement_count} material disagreement(s) across ${r.items_checked} items`;
  document.getElementById("statChecked").textContent = String(r.items_checked);
  document.getElementById("statReported").textContent = fmtMoney(r.total_reported, curr);
  document.getElementById("statExpected").textContent = fmtMoney(r.total_expected, curr);
  document.getElementById("chartCurrLabel").textContent = curr;

  // Partner bars
  const pChart = document.getElementById("partnerChart");
  clear(pChart);
  const maxVal = Math.max(1, ...r.items.map((it) => Math.max(Number(it.reported_amount || 0), Number(it.expected_amount || 0))));
  r.items.forEach((it) => {
    const rep = Number(it.reported_amount || 0);
    const exp = Number(it.expected_amount || 0);
    const row = el("div", "comp-row");
    row.appendChild(el("span", "mono", maskPartner(it.partner_id)));
    const bars = el("div", "comp-bars");
    const t1 = el("div", "bar-track");
    const f1 = el("div", `bar-fill-rep${it.coverage_status === "DISAGREEMENT" ? "" : " ok"}`);
    f1.style.width = `${Math.max((rep / maxVal) * 100, rep > 0 ? 2 : 0)}%`;
    t1.appendChild(f1);
    const t2 = el("div", "bar-track");
    const f2 = el("div", "bar-fill-exp");
    f2.style.width = `${Math.max((exp / maxVal) * 100, exp > 0 ? 2 : 0)}%`;
    t2.appendChild(f2);
    bars.appendChild(t1); bars.appendChild(t2);
    row.appendChild(bars);
    row.appendChild(el("span", "comp-val", fmtMoney(it.reported_amount, curr)));
    pChart.appendChild(row);
  });

  // Coverage bar
  const cBar = document.getElementById("coverageBar");
  const cPills = document.getElementById("coveragePills");
  clear(cBar); clear(cPills);
  document.getElementById("coverageLegendText").textContent = `${r.items_checked} items`;
  const total = Math.max(r.items_checked || 1, 1);
  [
    { label: "Verified", count: r.verified_full_count || 0, cls: "seg-verified", color: "var(--accent)" },
    { label: "Rounding", count: r.rounding_delta_count || 0, cls: "seg-rounding", color: "#d97706" },
    { label: "Disagreement", count: r.disagreement_count || 0, cls: "seg-fail", color: "#dc2626" },
    { label: "Unverified", count: r.not_evaluated_count || 0, cls: "seg-unverified", color: "#64748b" },
  ].forEach((seg) => {
    if (seg.count > 0) {
      const part = el("div", seg.cls);
      part.style.width = `${(seg.count / total) * 100}%`;
      cBar.appendChild(part);
    }
    const item = el("span", "legend-item");
    const sw = el("span", "legend-swatch");
    sw.style.background = seg.color;
    item.appendChild(sw);
    item.appendChild(document.createTextNode(`${seg.label} (${seg.count})`));
    cPills.appendChild(item);
  });

  // Root-Cause Analysis
  const hypWrap = document.getElementById("secHypotheses");
  clear(hypWrap);
  if (!activeHypotheses.length) {
    const emptyMsg = r.disagreement_count > 0
      ? `${r.disagreement_count} material disagreement(s) totaling ${fmtMoney(r.total_material_variance, curr)} — re-run verification to view sensitivity isolation sweep.`
      : "All evaluated items tied cleanly — no variance driver detected.";
    hypWrap.appendChild(el("p", "muted-text", emptyMsg));
  } else {
    activeHypotheses.forEach((h) => {
      const card = el("div", `hyp-card${h.exact_match ? " matched" : ""}`);
      const head = el("div", "hyp-head");
      head.appendChild(el("span", "hyp-title", h.title));
      const badgeWrap = el("div", "inline-controls");
      if (h.ambiguous_tie) badgeWrap.appendChild(pill("AMBIGUOUS_MATCH", "warn"));
      badgeWrap.appendChild(pill(h.exact_match ? "Exact Match" : "No Match", h.exact_match ? "pass" : "neutral"));
      head.appendChild(badgeWrap);
      card.appendChild(head);
      card.appendChild(el("p", "hyp-evidence", h.evidence));
      if (h.shapley && Object.keys(h.shapley.shares || {}).length > 0) {
        const shBox = el("div", "shapley-box");
        shBox.appendChild(el("span", "section-eyebrow", "Order-Invariant Shapley Attribution"));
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

  // LP Disclosure Requests
  const discBox = document.getElementById("disclosureRequestsBox");
  const discList = document.getElementById("disclosureRequestsList");
  clear(discList);
  if (r.disclosure_requests && r.disclosure_requests.length) {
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

  // Click-to-Prove Exception Table
  const itemsWrap = document.getElementById("secItemsTable");
  clear(itemsWrap);
  const tbl = buildTable(
    ["Item", "Partner", { label: "Reported", num: true }, { label: "Expected", num: true }, { label: "Variance", num: true }, "Status", "Source Cell", "LPA Clause"],
    r.items.map((it) => [
      el("span", "mono nowrap", it.item_id),
      el("span", "mono nowrap", maskPartner(it.partner_id)),
      numCell(fmtMoney(it.reported_amount, curr)),
      numCell(it.expected_amount !== null ? fmtMoney(it.expected_amount, curr) : "N/A"),
      numCell(it.variance !== null ? fmtMoney(it.variance, curr) : "N/A"),
      pill(it.coverage_status === "VERIFIED_FULL" ? "Verified" : it.coverage_status === "DISAGREEMENT" ? "Disagreement" : it.coverage_status, it.coverage_status === "VERIFIED_FULL" ? "pass" : it.coverage_status === "DISAGREEMENT" ? "fail" : "warn"),
      el("span", "mono muted-text nowrap", it.source_ref ? `${it.source_ref.file_name} · ${it.source_ref.cell_ref}` : "—"),
      el("span", "muted-text", it.lpa_clause_ref),
    ])
  );
  tbl.querySelectorAll("tbody tr").forEach((tr, idx) => {
    tr.classList.add("clickable-row");
    tr.addEventListener("click", () => openProofDrawer(r.items[idx], curr));
  });
  itemsWrap.appendChild(tbl);

  // Diplomatic Inquiry Memoranda
  const inqWrap = document.getElementById("secInquiryCards");
  clear(inqWrap);
  if (r.audit_inquiry_letters.length) {
    r.audit_inquiry_letters.forEach((l) => {
      const card = el("div", "inquiry-card");
      card.appendChild(el("h5", "inquiry-subj", maskText(l.subject, l.partner_id)));
      maskText(l.body_markdown, l.partner_id).split("\n").forEach((raw) => {
        const line = raw.trim();
        if (line) card.appendChild(el("p", "inquiry-p", line));
      });
      inqWrap.appendChild(card);
    });
    currentInquiryPlain = r.audit_inquiry_letters.map((l) => `${l.subject}\n${l.body_markdown}`).join("\n---\n");
  } else {
    inqWrap.appendChild(el("p", "muted-text", "Zero material disagreements — no inquiry memorandum required."));
    currentInquiryPlain = "";
  }
}

async function openProofDrawer(item, currency) {
  document.getElementById("proofBackdrop").classList.remove("hidden");
  document.getElementById("proofDrawer").classList.remove("hidden");
  document.getElementById("proofDrawerTitle").textContent = `Calculation Proof · ${maskPartner(item.partner_id)}`;
  document.getElementById("proofDrawerSub").textContent = `${item.item_id} · ${item.lpa_clause_ref}`;

  const body = document.getElementById("proofDrawerBody");
  clear(body);

  const srcCard = el("div", "proof-card");
  srcCard.appendChild(el("div", "panel-label", "Source Cell Provenance"));
  srcCard.appendChild(
    el("p", "mono muted-text", item.source_ref ? `${item.source_ref.file_name} -> ${item.source_ref.sheet_name}!${item.source_ref.cell_ref} (Raw: ${item.source_ref.raw_value})` : "Manual / Fixture Input")
  );
  body.appendChild(srcCard);

  if (item.calculation_proof) {
    const pCard = el("div", "proof-card");
    pCard.appendChild(el("div", "panel-label", "Step-by-Step Pure-Decimal Formula"));
    (item.calculation_proof.formula_steps || []).forEach((st) => {
      pCard.appendChild(el("div", "proof-step", st));
    });
    body.appendChild(pCard);
  }

  // Convention What-If Check
  if (activeTermSheet && activeNoticeItems.length) {
    const wfCard = el("div", "proof-card");
    wfCard.appendChild(el("div", "panel-label", "Day-Count Convention What-If Check"));
    const wfHost = el("div", "top-gap");
    wfHost.appendChild(el("span", "muted-text", "Checking ACT/365, ACT/360, 30/360, and Quarterly 1/4..."));
    wfCard.appendChild(wfHost);
    body.appendChild(wfCard);
    try {
      const res = await apiFetch("/api/fees/what-if-convention", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ term_sheet: activeTermSheet, notice_items: activeNoticeItems }),
      });
      clear(wfHost);
      wfHost.appendChild(
        buildTable(
          ["Convention", { label: "Expected", num: true }, { label: "Variance", num: true }],
          res.conventions.map((c) => [
            el("span", "mono", c.is_selected ? `${c.convention} (Active)` : c.convention),
            numCell(fmtMoney(c.total_expected, currency)),
            numCell(fmtMoney(c.total_material_variance, currency)),
          ])
        )
      );
    } catch (_) {}
  }
}

/* ---- Rule Studio, Close & Waterfall, Audit Ledger ---- */
function buildAstTree(node) {
  const wrap = el("div", "ast-node");
  if (!node) return wrap;
  const badge = el("div", "ast-badge");
  badge.appendChild(el("span", "ast-op", node.op.toUpperCase()));
  if (node.name) badge.appendChild(el("span", null, node.name));
  if (node.value !== null && node.value !== undefined) badge.appendChild(el("span", null, String(node.value)));
  wrap.appendChild(badge);
  ["left", "right", "then_node", "else_node"].forEach((k) => {
    if (node[k]) wrap.appendChild(buildAstTree(node[k]));
  });
  return wrap;
}

async function synthesizeRule() {
  const clauseText = document.getElementById("clauseInput").value;
  const data = await apiFetch("/api/rules/synthesize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clause_text: clauseText, target_field: "gross_fee" }),
  });
  lastCompiledRule = data.rule;
  document.getElementById("ruleResultWrap").classList.remove("hidden");
  document.getElementById("attachRuleBtn").classList.remove("hidden");
  document.getElementById("sanitizedClauseOut").textContent = data.sanitized_clause;
  const treeHost = document.getElementById("astTreeOut");
  clear(treeHost);
  treeHost.appendChild(buildAstTree(data.rule.ast));
  const btHost = document.getElementById("boundaryTestsOut");
  clear(btHost);
  btHost.appendChild(
    buildTable(
      ["Boundary Case", { label: "Expected", num: true }, { label: "Actual", num: true }, "Result"],
      data.boundary_tests.map((t) => [t.test_name, numCell(fmtMoney(t.expected)), numCell(fmtMoney(t.actual)), pill(t.status, "pass")])
    )
  );
  toast(`Compiled ${data.rule.rule_id}`);
}

async function loadClose() {
  currentClosePkg = await apiFetch("/api/close");
  renderClosePackage(currentClosePkg);
  updateWaterfallStress(document.getElementById("stressSlider").value);
}

async function runClose() {
  currentClosePkg = await apiFetch("/api/close/run", { method: "POST" });
  renderClosePackage(currentClosePkg);
  updateWaterfallStress(document.getElementById("stressSlider").value);
  toast("Q3 2026 close executed");
}

function renderClosePackage(pkg) {
  const badge = document.getElementById("closeStatusBadge");
  badge.textContent = humanLabel(pkg.close_status);
  badge.className = `pill ${pkg.close_status === "VERIFIED_TIE_OUT" ? "pill-pass" : "pill-warn"}`;

  const kpiHost = document.getElementById("closeKpis");
  clear(kpiHost);
  [
    { label: "Fund NAV", value: fmtMoney(pkg.fund_nav) },
    { label: "Ending Cash", value: fmtMoney(pkg.ending_cash) },
    { label: "Portfolio FV", value: fmtMoney(pkg.total_portfolio_fv) },
    { label: "Net Mgmt Fees", value: fmtMoney(pkg.total_mgmt_fees_net) },
    { label: "Fee Offsets", value: fmtMoney(pkg.total_monitoring_offset) },
    { label: "TVPI", value: fmtMult(pkg.fund_tvpi), sub: `DPI ${fmtMult(pkg.fund_dpi)}` },
  ].forEach((k) => {
    const box = el("div", "kpi-box");
    box.appendChild(el("div", "metric-label", k.label));
    box.appendChild(el("div", "kpi-val", k.value));
    if (k.sub) box.appendChild(el("div", "kpi-sub", k.sub));
    kpiHost.appendChild(box);
  });

  const ctrlWrap = document.getElementById("controlsTable");
  clear(ctrlWrap);
  ctrlWrap.appendChild(
    buildTable(
      ["ID", "Assertion", "Status", "Expected", "Actual"],
      pkg.controls.map((c) => [el("span", "mono nowrap", c.control_id), c.control_name, pill(c.passed ? "PASS" : "BLOCKED", c.passed ? "pass" : "fail"), c.expected, c.actual])
    )
  );
  renderReconQueue(pkg);
}

function renderReconQueue(pkg) {
  const reconWrap = document.getElementById("reconTable");
  clear(reconWrap);
  const filtered = pkg.recon_breaks.filter((b) => {
    if (reconFilter === "OPEN") return b.signoff_status === "OPEN" || b.signoff_status === "ESCALATED";
    if (reconFilter === "CLEARED") return b.signoff_status !== "OPEN" && b.signoff_status !== "ESCALATED";
    return true;
  });

  const signOff = async (breakId, act) => {
    const rev = document.getElementById("reviewerNameInput").value.trim() || "Controller";
    currentClosePkg = await apiFetch(`/api/recon/${encodeURIComponent(breakId)}/signoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: act, reviewer: rev, note: `Action ${act} in Caliper` }),
    });
    renderClosePackage(currentClosePkg);
    toast(`${breakId}: ${act}`);
  };

  reconWrap.appendChild(
    buildTable(
      ["Break ID", "Category", "Classification", { label: "Variance", num: true }, "Status", "Four-Eyes Actions"],
      filtered.map((b) => {
        const acts = el("div", "recon-actions");
        if (b.signoff_status === "OPEN" || b.signoff_status === "ESCALATED") {
          const b1 = el("button", "btn btn-secondary btn-sm", b.classification === "TIMING" ? "Clear Timing" : "Approve AJE");
          b1.type = "button";
          b1.addEventListener("click", () => signOff(b.break_id, b.classification === "TIMING" ? "MARK_TIMING_CLEARED" : "APPROVE_AJE"));
          const b2 = el("button", "mini-action", "Escalate");
          b2.type = "button";
          b2.addEventListener("click", () => signOff(b.break_id, "ESCALATE"));
          acts.appendChild(b1);
          acts.appendChild(b2);
        } else if (b.signoff_status !== "AUTO_CLEARED") {
          const bR = el("button", "mini-action", "Reset");
          bR.type = "button";
          bR.addEventListener("click", () => signOff(b.break_id, "RESET"));
          acts.appendChild(bR);
        } else {
          acts.appendChild(el("span", "muted-text mono", "Auto"));
        }
        return [
          el("span", "mono nowrap", b.break_id),
          b.category,
          b.classification,
          numCell(fmtMoney(b.variance)),
          pill(humanLabel(b.signoff_status), b.signoff_status === "OPEN" ? "warn" : b.signoff_status === "ESCALATED" ? "fail" : "pass"),
          acts,
        ];
      })
    )
  );
}

async function updateWaterfallStress(mult) {
  document.getElementById("stressMultLabel").textContent = `${Number(mult).toFixed(2)}x`;
  const wf = await apiFetch(`/api/waterfall/stress?nav_multiplier=${encodeURIComponent(mult)}`);
  const host = document.getElementById("stressMetrics");
  clear(host);
  [
    { label: "Total Proceeds", value: fmtMoney(wf.total_distributable_proceeds) },
    { label: "Total to LPs", value: fmtMoney(wf.total_to_lps) },
    { label: "HLBV Carry (ITD)", value: fmtMoney(wf.hlbv_accrued_carry_itd) },
    { label: "Clawback Exposure", value: fmtMoney(wf.potential_clawback_exposure), alert: Number(wf.potential_clawback_exposure) > 0 },
  ].forEach((m) => {
    const box = el("div", `kpi-box${m.alert ? " alert" : ""}`);
    box.appendChild(el("div", "metric-label", m.label));
    box.appendChild(el("div", "kpi-val", m.value));
    host.appendChild(box);
  });

  const barsEl = document.getElementById("waterfallBars");
  clear(barsEl);
  const maxTier = Math.max(1, ...wf.tiers.map((t) => Number(t.total_tier_amount || 0)));
  wf.tiers.forEach((t) => {
    const row = el("div", "wf-row");
    row.appendChild(el("span", null, t.tier_name));
    const tr = el("div", "wf-track");
    const fl = el("div", "wf-fill");
    fl.style.width = `${Math.max((Number(t.total_tier_amount) / maxTier) * 100, Number(t.total_tier_amount) > 0 ? 2 : 0)}%`;
    tr.appendChild(fl);
    row.appendChild(tr);
    row.appendChild(el("span", "num mono", fmtMoney(t.total_tier_amount)));
    barsEl.appendChild(row);
  });
}

async function loadAuditLedger() {
  const data = await apiFetch("/api/audit-ledger");
  const runsHost = document.getElementById("ledgerRunsTable");
  clear(runsHost);
  if (!data.runs.length) {
    runsHost.appendChild(el("p", "muted-text", "No verification runs stored yet."));
  } else {
    runsHost.appendChild(
      buildTable(
        ["Run ID", "Fund", "Period", "Currency", { label: "Disagreements", num: true }, { label: "Variance", num: true }, "Actions"],
        data.runs.map((r) => {
          const actWrap = el("div", "recon-actions");
          const openBtn = el("button", "mini-action", "Open Dossier");
          openBtn.type = "button";
          openBtn.addEventListener("click", async () => {
            const loaded = await apiFetch(`/api/runs/${encodeURIComponent(r.run_id)}`);
            activeReport = loaded.report;
            if (loaded.term_sheet) activeTermSheet = loaded.term_sheet;
            activeHypotheses = [];
            activeExportUrls = { excel: loaded.excel_url, pdf: loaded.pdf_url };
            renderDossier();
            switchView("verifyView");
            goToStep(3);
          });
          const verBtn = el("button", "mini-action", "Verify Hash");
          verBtn.type = "button";
          verBtn.addEventListener("click", async () => {
            const res = await apiFetch(`/api/runs/${encodeURIComponent(r.run_id)}/verify-manifest`, { method: "POST" });
            toast(`Manifest ${res.status}`);
          });
          actWrap.appendChild(openBtn);
          actWrap.appendChild(verBtn);
          return [
            el("span", "mono nowrap", r.run_id),
            el("span", "mono nowrap", r.fund_id),
            r.period_label,
            r.currency || "USD",
            numCell(String(r.disagreement_count)),
            numCell(fmtMoney(r.total_material_variance, r.currency || "USD")),
            actWrap,
          ];
        })
      )
    );
  }

  const logHost = document.getElementById("ledgerAuditTable");
  clear(logHost);
  if (!data.audit_log.length) {
    logHost.appendChild(el("p", "muted-text", "No close audit events logged yet."));
  } else {
    logHost.appendChild(
      buildTable(
        ["Timestamp (UTC)", "Event", "Actor", "Details"],
        data.audit_log.slice(0, 20).map((e) => [
          el("span", "mono muted-text nowrap", String(e.timestamp_utc).slice(0, 19).replace("T", " ")),
          pill(e.event_type, "neutral"),
          e.actor,
          e.details,
        ])
      )
    );
  }
}

/* ---- Theme, Offline Proof, Command Palette ---- */
function toggleTheme() {
  const root = document.documentElement;
  const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
  root.setAttribute("data-theme", next);
  const host = document.getElementById("themeIcon");
  clear(host);
  host.appendChild(svgIcon(next === "dark" ? "sun" : "moon", 15));
  toast(`Switched to ${next === "dark" ? "Obsidian" : "Daylight"} theme`);
}

async function openOfflineProofModal() {
  document.getElementById("offlineModal").classList.remove("hidden");
  const body = document.getElementById("offlineProofBody");
  clear(body);
  const h = await apiFetch("/api/health");
  [
    `Engine Version: ${h.version}`,
    `Local-Only Residency: ${h.local_only}`,
    `LLM Provider: ${h.llm_provider} (zero LLM ledger math)`,
    `Outbound Network Requests: ${h.outbound_network_requests}`,
    "Content-Security-Policy: script-src 'self'; font-src 'self'; object-src 'none'",
  ].forEach((line) => body.appendChild(el("div", "proof-card mono", line)));
}

const COMMANDS = [
  { label: "Verify Fees · Step 1 (Notice & Mapper)", hint: "Step", action: () => { switchView("verifyView"); goToStep(1); } },
  { label: "Verify Fees · Step 2 (LPA Terms)", hint: "Step", action: () => { switchView("verifyView"); goToStep(2); } },
  { label: "Verify Fees · Step 3 (Audit Dossier)", hint: "Step", action: () => { switchView("verifyView"); goToStep(3); } },
  { label: "Module: Rule Studio", hint: "View", action: () => switchView("ruleView") },
  { label: "Module: Close & Waterfall", hint: "View", action: () => switchView("closeView") },
  { label: "Module: Audit Ledger", hint: "View", action: () => switchView("ledgerView") },
  { label: "Run Benchmark: TZP Management (2025)", hint: "SEC", action: () => { switchView("verifyView"); runBenchmarkCase("TZP_2025"); } },
  { label: "Run Benchmark: Insight Venture (2023)", hint: "SEC", action: () => { switchView("verifyView"); runBenchmarkCase("INSIGHT_2023"); } },
  { label: "Run Benchmark: Energy Innovation (2022)", hint: "SEC", action: () => { switchView("verifyView"); runBenchmarkCase("EIC_2022"); } },
  { label: "Action: Toggle Daylight / Obsidian Theme", hint: "Theme", action: toggleTheme },
];

function openCmdPalette() {
  document.getElementById("cmdModal").classList.remove("hidden");
  const inp = document.getElementById("cmdSearchInput");
  inp.value = "";
  renderCmdResults("");
  inp.focus();
}

function renderCmdResults(query) {
  const list = document.getElementById("cmdResults");
  clear(list);
  const q = query.trim().toLowerCase();
  COMMANDS.filter((c) => !q || c.label.toLowerCase().includes(q)).forEach((c) => {
    const btn = el("button", "cmd-item");
    btn.type = "button";
    btn.appendChild(el("span", null, c.label));
    btn.appendChild(el("span", "mono muted-text", c.hint));
    btn.addEventListener("click", () => { document.getElementById("cmdModal").classList.add("hidden"); c.action(); });
    list.appendChild(btn);
  });
}

function init() {
  hydrateIcons();
  renderPipelineBar([]);

  document.querySelectorAll(".island-tab").forEach((b) => b.addEventListener("click", () => switchView(b.getAttribute("data-view"))));
  document.getElementById("mobileNavBtn").addEventListener("click", () => document.getElementById("islandNav").classList.toggle("open"));
  document.querySelectorAll(".step-pill").forEach((p) => p.addEventListener("click", () => goToStep(Number(p.getAttribute("data-step")))));

  document.getElementById("toggleTraceBtn").addEventListener("click", () => document.getElementById("technicalTracePanel").classList.toggle("hidden"));

  document.getElementById("quickRunBenchmarkBtn").addEventListener("click", async () => {
    const val = document.getElementById("fundSelector").value;
    if (val.startsWith("SEC:")) return runBenchmarkCase(val.slice(4));
    if (val.startsWith("FUND:")) {
      activeTermSheet = await apiFetch(`/api/funds/${encodeURIComponent(val.slice(5))}`);
      populateStep2FromState();
      goToStep(2);
    }
  });

  const dz = document.getElementById("uploadZone");
  const fi = document.getElementById("fileInput");
  dz.addEventListener("click", () => fi.click());
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("dragover"); if (e.dataTransfer.files?.[0]) handleUpload(e.dataTransfer.files[0]); });
  fi.addEventListener("change", () => { if (fi.files?.[0]) handleUpload(fi.files[0]); });

  document.getElementById("reparseBtn").addEventListener("click", () => {
    if (!uploadedFile) return;
    handleUpload(uploadedFile, {
      sheet_name: document.getElementById("mSheet").value,
      header_row: Number(document.getElementById("mHeaderRow").value || 1),
      locale: document.getElementById("mLocale").value,
      column_mapping: {
        partner_id: document.getElementById("mPartnerCol").value,
        reported_amount: document.getElementById("mAmountCol").value,
        fee_offset: document.getElementById("mOffsetCol").value,
      },
    });
  });
  document.getElementById("confirmStep1Btn").addEventListener("click", () => goToStep(2));

  document.getElementById("fPerspective").addEventListener("change", togglePerspectiveVisibility);
  document.getElementById("addPartnerBtn").addEventListener("click", () => {
    if (!activeTermSheet) return;
    const nextNum = activeTermSheet.partners.length + 1;
    activeTermSheet.partners.push({ partner_id: `LP-0${nextNum}`, partner_name: `New LP ${nextNum}`, commitment_usd: "10000000.00", is_gp: false, fee_exempt: false, excused_deal_ids: [], prior_offset_carryforward: "0.00" });
    renderPartnerMatrix();
  });
  document.getElementById("addPortCoBtn").addEventListener("click", () => {
    if (!activeTermSheet) return;
    const nextNum = activeTermSheet.portfolio_fee_items.length + 1;
    activeTermSheet.portfolio_fee_items.push({ item_id: `DEAL-${nextNum}`, portfolio_company: `PortCo ${nextNum}`, fee_type: "TRANSACTION", gross_amount: "0.00", fund_ownership_share: "1.0", deferred_interest_amount: "0.00", affiliated_fund_count: 1, write_down_amount: "0.00", permanent_impairment_flag: false, lpa_basis_amount: "10000000.00" });
    renderPortCoMatrix();
  });
  document.getElementById("saveFundBtn").addEventListener("click", async () => {
    const ts = collectTermSheetFromForm();
    await apiFetch("/api/funds", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ts) });
    await refreshFundSelector();
    toast(`Saved ${ts.fund_name} to My Funds`);
  });
  document.getElementById("verifyStep2Btn").addEventListener("click", runCustomVerification);

  document.getElementById("printDossierBtn").addEventListener("click", () => window.print());
  document.getElementById("copyManifestBtn").addEventListener("click", () => copyText(currentManifestHash, "Manifest SHA-256"));
  document.getElementById("copyInquiryBtn").addEventListener("click", () => copyText(currentInquiryPlain, "Inquiry Memorandum"));

  const askZeroDigitCopilot = async (q) => {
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
  document.querySelectorAll(".chip-btn").forEach((b) => b.addEventListener("click", () => askZeroDigitCopilot(b.getAttribute("data-prompt"))));
  document.getElementById("copilotForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const inp = document.getElementById("copilotInput");
    const q = inp.value.trim();
    if (!q) return;
    inp.value = "";
    await askZeroDigitCopilot(q);
  });

  document.querySelectorAll("[data-clause]").forEach((btn) => btn.addEventListener("click", () => { document.getElementById("clauseInput").value = btn.getAttribute("data-clause"); }));
  document.getElementById("synthBtn").addEventListener("click", synthesizeRule);
  document.getElementById("attachRuleBtn").addEventListener("click", () => {
    if (!lastCompiledRule || !activeTermSheet) return;
    lastCompiledRule.approved_by = "Fund Controller";
    lastCompiledRule.approved_at_iso = new Date().toISOString();
    activeTermSheet.custom_rules = [lastCompiledRule];
    toast(`Attached ${lastCompiledRule.rule_id} to ${activeTermSheet.fund_name}`);
    switchView("verifyView");
    goToStep(2);
  });

  document.getElementById("runCloseBtn").addEventListener("click", runClose);
  document.getElementById("stressSlider").addEventListener("input", (e) => updateWaterfallStress(e.target.value));
  document.getElementById("testHallucinationBtn").addEventListener("click", async () => {
    const data = await apiFetch("/api/ai/test-hallucination", { method: "POST" });
    const g = data.grounding_result;
    const b = document.getElementById("hallucinationBanner");
    b.classList.remove("hidden");
    b.textContent = g.passed ? "Unexpected pass" : `Anti-Hallucination Gate BLOCKED: ${g.ungrounded_claims.join(", ")}`;
  });
  document.querySelectorAll("#reconFilters .pill-btn").forEach((btn) => btn.addEventListener("click", () => {
    document.querySelectorAll("#reconFilters .pill-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    reconFilter = btn.getAttribute("data-filter");
    if (currentClosePkg) renderReconQueue(currentClosePkg);
  }));

  document.getElementById("exportWorkspaceBtn").addEventListener("click", async () => {
    const bundle = await apiFetch("/api/workspace/export");
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const a = el("a");
    a.href = URL.createObjectURL(blob);
    a.download = "caliper_workspace_backup.pecheck.json";
    a.click();
    toast("Workspace backup exported");
  });
  document.getElementById("importWorkspaceInput").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const bundle = JSON.parse(await f.text());
    const res = await apiFetch("/api/workspace/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bundle }) });
    await refreshFundSelector();
    await loadAuditLedger();
    toast(`Imported ${res.funds_imported} fund(s), ${res.runs_imported} run(s)`);
  });

  document.getElementById("anonymizeToggleBtn").addEventListener("click", () => {
    anonymizeMode = !anonymizeMode;
    document.getElementById("anonymizeToggleBtn").textContent = `NDA Mask: ${anonymizeMode ? "On" : "Off"}`;
    document.getElementById("anonymizeToggleBtn").classList.toggle("active", anonymizeMode);
    renderPartnerMatrix();
    renderEditableLines();
    if (activeReport) renderDossier();
  });

  document.getElementById("proofCloseBtn").addEventListener("click", () => { document.getElementById("proofDrawer").classList.add("hidden"); document.getElementById("proofBackdrop").classList.add("hidden"); });
  document.getElementById("proofBackdrop").addEventListener("click", () => { document.getElementById("proofDrawer").classList.add("hidden"); document.getElementById("proofBackdrop").classList.add("hidden"); });
  document.getElementById("offlineProofBtn").addEventListener("click", openOfflineProofModal);
  document.getElementById("offlineCloseBtn").addEventListener("click", () => document.getElementById("offlineModal").classList.add("hidden"));
  document.getElementById("themeToggleBtn").addEventListener("click", toggleTheme);
  document.getElementById("cmdBtn").addEventListener("click", openCmdPalette);
  document.getElementById("cmdModal").addEventListener("click", (e) => { if (e.target.id === "cmdModal") document.getElementById("cmdModal").classList.add("hidden"); });
  document.getElementById("cmdSearchInput").addEventListener("input", (e) => renderCmdResults(e.target.value));
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openCmdPalette(); }
    else if (e.key === "Escape") {
      document.getElementById("cmdModal").classList.add("hidden");
      document.getElementById("offlineModal").classList.add("hidden");
      document.getElementById("proofDrawer").classList.add("hidden");
      document.getElementById("proofBackdrop").classList.add("hidden");
    }
  });

  refreshFundSelector().then(() => runBenchmarkCase("TZP_2025"));
  loadTemplatesCatalog();
  wireFiveJobControls();
}

async function loadTemplatesCatalog() {
  const sel = document.getElementById("ilpaTemplateSelect");
  if (!sel) return;
  const data = await apiFetch("/api/templates");
  clear(sel);
  (data.templates || []).forEach((t) => {
    const opt = el("option", null, t.name);
    opt.value = t.template_id;
    sel.appendChild(opt);
  });
}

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

  const cfWrap = document.getElementById("fcCashflowTable");
  clear(cfWrap);
  cfWrap.appendChild(
    buildTable(
      ["Quarter", { label: "Calls", num: true }, { label: "Distributions", num: true }, { label: "Mgmt Fee", num: true }, { label: "Ending NAV", num: true }],
      (cfFc.base_band || []).map((pt) => [
        pt.quarter_label,
        numCell(fmtMoney(pt.call_amount, curr)),
        numCell(fmtMoney(pt.distribution_amount, curr)),
        numCell(fmtMoney(pt.management_fee, curr)),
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
        q.quarter_label,
        q.phase,
        numCell(fmtMoney(q.gross_fee, curr)),
        numCell(fmtMoney(q.expected_offset, curr)),
        numCell(fmtMoney(q.net_fee, curr)),
      ])
    )
  );

  const box = document.getElementById("fcAssumptionsBox");
  box.textContent = `Model: ${cfFc.assumptions.model} · RC=${cfFc.assumptions.annual_rc} · Growth=${cfFc.assumptions.annual_growth} · Bow=${cfFc.assumptions.bow_factor} · Back-test: ${cfFc.backtest_summary.status}`;
}

async function loadControlView() {
  const cash = document.getElementById("fcCashBuffer")?.value.trim() || "15000000.00";
  const [rollup, jobsData] = await Promise.all([
    apiFetch(`/api/portfolio/rollup?available_cash=${encodeURIComponent(cash)}`),
    apiFetch("/api/control/jobs"),
  ]);
  const kpis = document.getElementById("portfolioRollupKpis");
  clear(kpis);
  [
    ["Saved Funds", String(rollup.saved_funds_count)],
    ["Total Fees Checked", fmtMoney(rollup.total_fees_checked, "USD")],
    ["Projected Remaining Fees", fmtMoney(rollup.projected_remaining_fees, "USD")],
    ["Open Exceptions", `${rollup.open_exceptions_count} (${fmtMoney(rollup.open_exceptions_variance, "USD")})`],
  ].forEach(([lbl, val]) => {
    const card = el("div", "mini-stat");
    card.appendChild(el("span", "metric-label", lbl));
    card.appendChild(el("span", "metric-value", val));
    kpis.appendChild(card);
  });

  renderBatchJobsTable(jobsData.jobs || []);
  renderControlSignoffs(jobsData.signoffs || []);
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

function renderControlSignoffs(signoffs) {
  const host = document.getElementById("controlSignoffsTable");
  clear(host);
  if (!signoffs.length) {
    host.appendChild(el("p", "muted-text", "No exception sign-offs recorded yet."));
    return;
  }
  host.appendChild(
    buildTable(
      ["Signoff ID", "Run", "Item", "Status", "Preparer", "Reviewer"],
      signoffs.map((s) => [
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

function wireFiveJobControls() {
  document.getElementById("confirmPdfLinesBtn")?.addEventListener("click", () => {
    const confirmed = stagedPdfLines.filter((r) => r.confirmed_by_user);
    if (!confirmed.length) return toast("Select at least one confirmed PDF line");
    activeNoticeItems = confirmed.map((r) => ({
      item_id: r.item_id,
      partner_id: r.partner_id,
      partner_name: "",
      category: r.category,
      reported_amount: r.reported_amount,
      deal_id: "",
      description: `PDF p.${r.page_number}: ${r.verbatim_quote}`,
      source_ref: { file_name: uploadedFile?.name || "notice.pdf", sheet_name: "PDF", cell_ref: `p.${r.page_number}:L${r.line_number}`, page_number: r.page_number, raw_value: r.reported_amount },
    }));
    renderEditableLines();
    goToStep(2);
    toast(`Confirmed ${confirmed.length} PDF line(s)`);
  });

  document.getElementById("applyTemplateBtn")?.addEventListener("click", async () => {
    const tid = document.getElementById("ilpaTemplateSelect")?.value || "ILPA_2020_WOF";
    const res = await apiFetch(`/api/templates/${encodeURIComponent(tid)}/build`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    activeTermSheet = res.term_sheet;
    populateStep2FromState();
    toast(`Loaded ${tid} template`);
  });

  document.getElementById("inferDemoTermsBtn")?.addEventListener("click", async () => {
    const partners = activeTermSheet?.partners || [
      { partner_id: "LP-01", partner_name: "Anchor LP", commitment_usd: "50000000.00" },
      { partner_id: "LP-02", partner_name: "Pension LP", commitment_usd: "50000000.00" },
    ];
    const nonEx = partners.filter((p) => !p.is_gp && !p.fee_exempt);
    const comm = nonEx.reduce((acc, p) => acc + Number(p.commitment_usd || 0), 0) || 100000000;
    const sample = [
      { period_label: "Q1 2025", period_start: "2025-01-01", period_end: "2025-03-31", invested_capital: String(comm * 0.6), reported_fees_by_partner: { "LP-01": String(comm * 0.005 * 0.5), "LP-02": String(comm * 0.005 * 0.5) } },
      { period_label: "Q2 2025", period_start: "2025-04-01", period_end: "2025-06-30", invested_capital: String(comm * 0.7), reported_fees_by_partner: { "LP-01": String(comm * 0.005 * 0.5), "LP-02": String(comm * 0.005 * 0.5) } },
      { period_label: "Q3 2025", period_start: "2025-07-01", period_end: "2025-09-30", invested_capital: String(comm * 0.65), reported_fees_by_partner: { "LP-01": String(comm * 0.65 * 0.015 * 0.25 * 0.5), "LP-02": String(comm * 0.65 * 0.015 * 0.25 * 0.5) } },
      { period_label: "Q4 2025", period_start: "2025-10-01", period_end: "2025-12-31", invested_capital: String(comm * 0.60), reported_fees_by_partner: { "LP-01": String(comm * 0.60 * 0.015 * 0.25 * 0.5), "LP-02": String(comm * 0.60 * 0.015 * 0.25 * 0.5) } },
    ];
    const res = await apiFetch("/api/intake/infer-terms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ partners, historical_notices: sample }),
    });
    activeTermSheet = res.term_sheet;
    populateStep2FromState();
    const box = document.getElementById("inferSummaryBox");
    box.classList.remove("hidden");
    box.textContent = res.ambiguity_note;
    toast("Inferred terms from 4 historical notices");
  });

  document.getElementById("toggleLpaDraftBtn")?.addEventListener("click", () => {
    document.getElementById("lpaDraftDrawer")?.classList.toggle("hidden");
  });
  document.getElementById("loadSampleLpaBtn")?.addEventListener("click", async () => {
    const res = await apiFetch("/api/lpa/samples/TZP_2025");
    document.getElementById("lpaRawTextarea").value = res.lpa_text;
  });
  document.getElementById("extractLpaBtn")?.addEventListener("click", async () => {
    const txt = document.getElementById("lpaRawTextarea")?.value || "";
    if (!txt.trim()) return toast("Paste LPA text or load a sample first");
    const draft = await apiFetch("/api/lpa/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lpa_text: txt }),
    });
    lastLpaDraft = draft;
    const warnHost = document.getElementById("lpaWarningsWrap");
    clear(warnHost);
    (draft.advisory_warnings || []).forEach((w) => warnHost.appendChild(el("div", "info-callout", w)));

    const citHost = document.getElementById("lpaCitationsWrap");
    clear(citHost);
    citHost.appendChild(
      buildTable(
        ["Field", "Proposed", "Section", "Quote Verified", "Value-in-Quote"],
        (draft.citations || []).map((c) => [
          el("span", "mono", c.field_name),
          el("span", "mono", c.proposed_value),
          c.section_ref,
          pill(c.substring_verified ? "Verified" : "Missing", c.substring_verified ? "pass" : "fail"),
          pill(c.value_in_quote_verified ? "Matched" : "Unverified", c.value_in_quote_verified ? "pass" : "warn"),
        ])
      )
    );
    document.getElementById("applyLpaDraftBtn")?.classList.remove("hidden");
  });
  document.getElementById("applyLpaDraftBtn")?.addEventListener("click", () => {
    if (!lastLpaDraft || !activeTermSheet) return;
    Object.assign(activeTermSheet, lastLpaDraft.proposed_fields || {});
    populateStep2FromState();
    toast("Applied verified LPA citations to Term Sheet");
  });

  document.getElementById("runForecastBtn")?.addEventListener("click", runForecast);
  document.getElementById("runBatchDemoBtn")?.addEventListener("click", async () => {
    const res = await apiFetch("/api/control/batch-run?demo=true", { method: "POST" });
    renderBatchJobsTable(res.jobs || []);
    await loadControlView();
    toast(`Batch complete: ${res.counts.EXCEPTIONS} exceptions, ${res.counts.QUARANTINED} quarantined, ${res.counts.SKIPPED_DUPLICATE} skipped`);
  });
  document.getElementById("batchFilesInput")?.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    const res = await apiFetch("/api/control/batch-run", { method: "POST", body: fd });
    renderBatchJobsTable(res.jobs || []);
    await loadControlView();
    toast(`Processed ${res.processed_total} notice(s)`);
  });
  document.getElementById("signoffActiveBreakBtn")?.addEventListener("click", async () => {
    if (!activeReport) return toast("Run verification first to select a break");
    const brk = (activeReport.items || []).find((i) => i.variance_bucket === "MATERIAL_DISAGREEMENT") || activeReport.items?.[0];
    if (!brk) return toast("No line items to sign off");
    const rev = document.getElementById("ctrlReviewerInput")?.value.trim() || "";
    await apiFetch("/api/control/signoff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        run_id: activeReport.run_id,
        item_id: brk.item_id,
        fund_id: activeReport.fund_id,
        status: "APPROVED",
        preparer: "caliper-engine",
        reviewer: rev,
        note: "Four-eyes exception review in Caliper",
      }),
    });
    await loadControlView();
    toast(`Signed off ${brk.item_id} (${rev})`);
  });
}

init();
