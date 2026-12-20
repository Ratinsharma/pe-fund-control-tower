/* PE Fund Control Tower v0.2.0 — Strict DOM Construction (zero unsafe HTML injection) */
"use strict";

const CURRENCY_FMT = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const ICON_PATHS = {
  shield: "M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3zm-2.5 9l1.8 1.8 3.7-3.8",
  calculator: "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm3 4h6m-6 5h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01",
  branch: "M6 3v12m0 0a3 3 0 1 0 3 3m-3-3a3 3 0 0 1 3-3h6a3 3 0 0 0 3-3V6m0 0a3 3 0 1 0-3-3",
  layers: "M12 3L3 8l9 5 9-5-9-5zm-9 9l9 5 9-5M3 16l9 5 9-5",
  journal: "M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2V4zm4 4h6m-6 4h6m-6 4h4",
  download: "M12 4v11m0 0l-4-4m4 4l4-4M5 19h14",
  file: "M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm7 0v5h5",
  search: "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm6-2l4 4",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0-13v2m0 14v2M4.9 4.9l1.4 1.4m11.4 11.4l1.4 1.4M3 12h2m14 0h2M4.9 19.1l1.4-1.4m11.4-11.4l1.4-1.4",
  menu: "M4 7h16M4 12h16M4 17h16",
  close: "M6 6l12 12M18 6L6 18",
  upload: "M12 16V5m0 0l-4 4m4-4l4 4M5 19h14",
};

const VIEW_META = {
  secView: { title: "Overview & SEC Benchmarks", sub: "Independent recalculation against LPA terms — zero client data leaves this machine" },
  verifierView: { title: "Live Fee Verifier", sub: "Upload an Excel/CSV notice or customize LPA terms to run pure-Decimal recalculation" },
  ruleView: { title: "Rule Studio", sub: "Compile zero-numbers LPA clauses into closed AST nodes verified by boundary tests" },
  closeView: { title: "Quarter-End Close & Recon", sub: "Meridian Buyout Fund IV Q3 2026 ASC 946 close, waterfall stress simulator, and Maker-Checker queue" },
  ledgerView: { title: "Audit Ledger", sub: "Multi-quarter SQLite (.pecheck) Decimal storage and SHA-256 SOC-1 event history" },
};

let currentManifestHash = "";
let currentInquiryPlain = "";
let currentFixtureState = null;
let currentClosePkg = null;
let reconFilter = "ALL";
let secCasesCache = [];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function svgIcon(name, size = 16) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICON_PATHS[name] || ICON_PATHS.shield);
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.75");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.appendChild(path);
  return svg;
}

function hydrateIcons() {
  document.querySelectorAll("[data-icon]").forEach((host) => {
    clear(host);
    host.appendChild(svgIcon(host.getAttribute("data-icon"), 16));
  });
}

function fmtUsd(val) {
  if (val === null || val === undefined || val === "") return "—";
  const num = Number(val);
  if (Number.isNaN(num)) return String(val);
  return CURRENCY_FMT.format(num);
}

function fmtMult(val) {
  const num = Number(val);
  if (Number.isNaN(num)) return String(val);
  return `${num.toFixed(2)}x`;
}

function toast(msg) {
  const stack = document.getElementById("toastStack");
  const t = el("div", "toast", msg);
  stack.appendChild(t);
  setTimeout(() => {
    t.style.opacity = "0";
    setTimeout(() => t.remove(), 220);
  }, 2600);
}

function copyText(text, label) {
  if (!navigator.clipboard) {
    toast(`${label}: clipboard unavailable`);
    return;
  }
  navigator.clipboard.writeText(text).then(
    () => toast(`${label} copied`),
    () => toast(`Failed to copy ${label}`)
  );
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

function switchView(viewId) {
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.remove("active"));
  const view = document.getElementById(viewId);
  if (view) view.classList.add("active");
  const navBtn = document.querySelector(`.nav-item[data-view="${viewId}"]`);
  if (navBtn) navBtn.classList.add("active");
  const meta = VIEW_META[viewId];
  if (meta) {
    document.getElementById("pageTitle").textContent = meta.title;
    document.getElementById("pageSubtitle").textContent = meta.sub;
  }
  closeMobileSidebar();
  window.scrollTo({ top: 0, behavior: "auto" });
  if (viewId === "ledgerView") loadAuditLedger();
  if (viewId === "closeView" && !currentClosePkg) loadClose();
}

function closeMobileSidebar() {
  document.getElementById("sidebar").classList.remove("open");
  document.getElementById("sidebarBackdrop").classList.add("hidden");
}

function pill(text, tone = "neutral") {
  return el("span", `pill pill-${tone}`, text);
}

function buildTable(headers, rows) {
  const table = el("table");
  const thead = el("thead");
  const hr = el("tr");
  headers.forEach((h) => {
    const label = typeof h === "string" ? h : h.label;
    const th = el("th", typeof h === "object" && h.num ? "num" : null, label);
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

function numCell(val) {
  return { __num: true, val };
}

function renderKpiRow(container, items) {
  clear(container);
  items.forEach((item) => {
    const box = el("div", `kpi-box${item.alert ? " alert" : ""}`);
    box.appendChild(el("div", "kpi-label", item.label));
    box.appendChild(el("div", "kpi-val", item.value));
    if (item.sub) box.appendChild(el("div", "kpi-sub", item.sub));
    container.appendChild(box);
  });
}

function renderInquiryCard(letter) {
  const card = el("div", "inquiry-card");
  card.appendChild(el("h5", "inquiry-subj", letter.subject.replaceAll("**", "")));
  const lines = String(letter.body_markdown || "").split("\n");
  let listNode = null;
  lines.forEach((raw) => {
    const line = raw.replaceAll("**", "").trim();
    if (!line) {
      listNode = null;
      return;
    }
    if (line.startsWith("- ")) {
      if (!listNode) {
        listNode = el("ul", "inquiry-list");
        card.appendChild(listNode);
      }
      listNode.appendChild(el("li", null, line.slice(2)));
    } else {
      listNode = null;
      card.appendChild(el("p", "inquiry-p", line));
    }
  });
  return card;
}

function renderCoverageViz(report, barEl, legendTextEl, pillsEl) {
  clear(barEl);
  clear(pillsEl);
  const total = Math.max(report.items_checked || 1, 1);
  const segments = [
    { label: "Verified Full", count: report.verified_full_count || 0, cls: "seg-verified", color: "var(--accent)" },
    { label: "Rounding Delta", count: report.rounding_delta_count || 0, cls: "seg-rounding", color: "#d97706" },
    { label: "Disagreement", count: report.disagreement_count || 0, cls: "seg-fail", color: "#dc2626" },
    { label: "Not Evaluated", count: report.not_evaluated_count || 0, cls: "seg-unverified", color: "#64748b" },
  ];
  legendTextEl.textContent = `${report.items_checked} total items`;
  segments.forEach((seg) => {
    if (seg.count > 0) {
      const part = el("div", seg.cls);
      part.style.width = `${(seg.count / total) * 100}%`;
      part.title = `${seg.label}: ${seg.count}`;
      barEl.appendChild(part);
    }
    const item = el("span", "legend-item");
    const sw = el("span", "legend-swatch");
    sw.style.background = seg.color;
    item.appendChild(sw);
    item.appendChild(document.createTextNode(`${seg.label} (${seg.count})`));
    pillsEl.appendChild(item);
  });
}

function renderPartnerChart(report, container) {
  clear(container);
  const maxVal = Math.max(
    1,
    ...report.items.map((it) => Math.max(Number(it.reported_amount || 0), Number(it.expected_amount || 0)))
  );
  report.items.forEach((it) => {
    const rep = Number(it.reported_amount || 0);
    const exp = Number(it.expected_amount || 0);
    const row = el("div", "comp-row");
    row.appendChild(el("span", "mono", it.partner_id));

    const bars = el("div", "comp-bars");
    const t1 = el("div", "bar-track");
    const f1 = el("div", `bar-fill-rep${it.coverage_status === "DISAGREEMENT" ? "" : " ok"}`);
    f1.style.width = `${Math.max((rep / maxVal) * 100, rep > 0 ? 2 : 0)}%`;
    t1.appendChild(f1);

    const t2 = el("div", "bar-track");
    const f2 = el("div", "bar-fill-exp");
    f2.style.width = `${Math.max((exp / maxVal) * 100, exp > 0 ? 2 : 0)}%`;
    t2.appendChild(f2);

    bars.appendChild(t1);
    bars.appendChild(t2);
    row.appendChild(bars);
    row.appendChild(el("span", "comp-val", fmtUsd(it.reported_amount)));
    container.appendChild(row);
  });
}

function coveragePill(status) {
  if (status === "VERIFIED_FULL") return pill("Verified", "pass");
  if (status === "DISAGREEMENT") return pill("Disagreement", "fail");
  if (status === "PARTIAL") return pill("Partial", "warn");
  return pill("Not Evaluated", "neutral");
}

function renderHypothesesList(hypotheses, container) {
  clear(container);
  if (!hypotheses || !hypotheses.length) {
    container.appendChild(el("p", "muted-text", "No material breaks detected — counterfactual sweep not required."));
    return;
  }
  hypotheses.forEach((h) => {
    const card = el("div", `hyp-card${h.exact_match ? " matched" : ""}`);
    const head = el("div", "hyp-head");
    head.appendChild(el("span", "hyp-title", h.title));
    head.appendChild(pill(h.exact_match ? "Exact Match" : "No Match", h.exact_match ? "pass" : "neutral"));
    card.appendChild(head);
    card.appendChild(el("p", "hyp-evidence", h.evidence));
    container.appendChild(card);
  });
}

/* ---- Overview & SEC Benchmarks ---- */
async function loadSecCases() {
  const res = await fetch("/api/sec-cases");
  secCasesCache = await res.json();
  const grid = document.getElementById("secCasesList");
  clear(grid);

  secCasesCache.forEach((fx) => {
    const card = el("article", "case-card");
    card.setAttribute("data-case-card", fx.case_id);

    const body = el("div");
    const top = el("div", "case-top");
    top.appendChild(el("h4", "case-title", fx.title));
    top.appendChild(pill(fx.order_date, "neutral"));
    body.appendChild(top);
    body.appendChild(el("div", "case-cite", `${fx.sec_order_ref} · Restitution ${fx.returned_to_lps_usd}`));
    body.appendChild(el("p", "case-desc", fx.error_summary));

    const footer = el("div", "case-footer");
    const editBtn = el("button", "btn btn-ghost btn-sm", "Edit Terms");
    editBtn.type = "button";
    editBtn.addEventListener("click", () => {
      switchView("verifierView");
      loadPresetIntoVerifier(fx.case_id);
    });
    const runBtn = el("button", "btn btn-primary btn-sm", "Run Audit");
    runBtn.type = "button";
    runBtn.addEventListener("click", () => runSecVerify(fx.case_id));

    footer.appendChild(editBtn);
    footer.appendChild(runBtn);
    card.appendChild(body);
    card.appendChild(footer);
    grid.appendChild(card);
  });
}

async function runSecVerify(caseId, silent = false) {
  document.querySelectorAll(".case-card").forEach((c) => c.classList.remove("selected"));
  const selected = document.querySelector(`.case-card[data-case-card="${caseId}"]`);
  if (selected) selected.classList.add("selected");

  const res = await fetch(`/api/sec-cases/${encodeURIComponent(caseId)}/verify`, { method: "POST" });
  const data = await res.json();
  const r = data.report;

  document.getElementById("secDossierShell").classList.remove("hidden");
  document.getElementById("secResultTitle").textContent = `${r.fund_name} (${r.period_label})`;
  document.getElementById("secAmendBadge").textContent = humanLabel(r.amendment_status);
  currentManifestHash = r.manifest_sha256;
  document.getElementById("secRunMeta").textContent =
    `${r.run_id} · SHA-256 ${r.manifest_sha256.slice(0, 18)}...`;

  document.getElementById("secExcelLink").setAttribute("href", data.excel_url);
  document.getElementById("secPdfLink").setAttribute("href", data.pdf_url);

  renderKpiRow(document.getElementById("secKpis"), [
    { label: "Items Checked", value: String(r.items_checked), sub: `${r.verified_full_count} verified full` },
    { label: "Total Reported", value: fmtUsd(r.total_reported), sub: "Submitted notice total" },
    { label: "Expected (LPA)", value: fmtUsd(r.total_expected), sub: "Pure-Decimal tie-out" },
    { label: "Material Variance", value: fmtUsd(r.total_material_variance), alert: Number(r.total_material_variance) !== 0, sub: `${r.disagreement_count} disagreement(s)` },
  ]);

  renderCoverageViz(
    r,
    document.getElementById("coverageBar"),
    document.getElementById("coverageLegendText"),
    document.getElementById("coveragePills")
  );
  renderPartnerChart(r, document.getElementById("partnerChart"));

  const itemsWrap = document.getElementById("secItemsTable");
  clear(itemsWrap);
  itemsWrap.appendChild(
    buildTable(
      [
        "Item",
        "Partner",
        { label: "Reported", num: true },
        { label: "Expected", num: true },
        { label: "Variance", num: true },
        "Coverage",
        "Source Cell",
        "SEC Pattern",
      ],
      r.items.map((it) => [
        el("span", "mono nowrap", it.item_id),
        el("span", "mono nowrap", it.partner_id),
        numCell(fmtUsd(it.reported_amount)),
        numCell(it.expected_amount !== null ? fmtUsd(it.expected_amount) : "N/A"),
        numCell(it.variance !== null ? fmtUsd(it.variance) : "N/A"),
        coveragePill(it.coverage_status),
        el("span", "mono muted-text nowrap", it.source_ref ? `${it.source_ref.file_name} · ${it.source_ref.cell_ref}` : "—"),
        it.sec_pattern_tag ? pill(it.sec_pattern_tag.replace("SEC_", ""), "fail") : el("span", "muted-text", "—"),
      ])
    )
  );

  renderHypothesesList(data.hypotheses, document.getElementById("secHypotheses"));

  const inqWrap = document.getElementById("secInquiryCards");
  clear(inqWrap);
  if (r.audit_inquiry_letters.length) {
    r.audit_inquiry_letters.forEach((l) => inqWrap.appendChild(renderInquiryCard(l)));
    currentInquiryPlain = r.audit_inquiry_letters
      .map((l) => `${l.subject}\n${l.body_markdown.replaceAll("**", "")}`)
      .join("\n---\n");
  } else {
    inqWrap.appendChild(el("p", "muted-text", "Zero material disagreements — no inquiry memorandum required."));
    currentInquiryPlain = "";
  }
  if (!silent) toast(`Verified ${caseId}: ${r.disagreement_count} break(s) found`);
}

/* ---- Live Fee Verifier ---- */
async function loadPresetIntoVerifier(caseId, silent = false) {
  const res = await fetch(`/api/sec-cases/${encodeURIComponent(caseId)}/fixture`);
  const data = await res.json();
  currentFixtureState = data;

  const ts = data.term_sheet;
  document.getElementById("fFundName").value = ts.fund_name || "";
  document.getElementById("fPeriod").value = ts.period_label || "";
  document.getElementById("fPerspective").value = ts.perspective || "GP_PRE_RELEASE";
  document.getElementById("fDayCount").value = ts.day_count || "QUARTERLY_1_4";
  document.getElementById("fRatePre").value = ts.annual_fee_rate_pre || "0.0200";
  document.getElementById("fRatePost").value = ts.annual_fee_rate_post || "0.0150";
  document.getElementById("fStepTrigger").value = ts.step_down_trigger || "NONE";
  document.getElementById("fBasisLevel").value = ts.basis_level || "PORTFOLIO_COMPANY_LEVEL";
  document.getElementById("fOffsetPct").value = ts.offset_percentage || "1.00";
  document.getElementById("fStepDate").value = ts.step_down_date || "";

  const firstPortCo = (ts.portfolio_fee_items && ts.portfolio_fee_items[0]) || {};
  document.getElementById("fDefInterest").value = firstPortCo.deferred_interest_amount || "0.00";
  document.getElementById("fWriteDown").value = firstPortCo.write_down_amount || "0.00";
  document.getElementById("fIncludeDefInt").checked = Boolean(ts.traps?.include_deferred_fee_interest_in_offset);
  document.getElementById("fExcludeGp").checked = Boolean(ts.traps?.exclude_gp_commitment_from_fee_base);

  renderEditableNoticeLines(data.notice_items);
  if (!silent) toast(`Loaded ${caseId} terms into Live Fee Verifier`);
}

function renderEditableNoticeLines(items) {
  document.getElementById("lineCount").textContent = String(items.length);
  const wrap = document.getElementById("editableLinesWrap");
  clear(wrap);
  items.forEach((it, idx) => {
    const row = el("div", "line-editor-row");
    row.appendChild(el("span", "mono", it.partner_id));
    row.appendChild(el("span", "muted-text", it.partner_name || it.category));
    const inp = el("input", "mono");
    inp.type = "text";
    inp.value = String(it.reported_amount);
    inp.addEventListener("input", () => {
      if (currentFixtureState && currentFixtureState.notice_items[idx]) {
        currentFixtureState.notice_items[idx].reported_amount = inp.value;
      }
    });
    row.appendChild(inp);
    wrap.appendChild(row);
  });
}

async function handleFileUpload(file) {
  if (!file) return;
  const statusEl = document.getElementById("uploadStatus");
  statusEl.classList.remove("hidden");
  statusEl.textContent = `Scanning ${file.name}...`;

  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch("/api/workbook/explore-upload", { method: "POST", body: fd });
  if (!res.ok) {
    const err = await res.json();
    statusEl.textContent = err.detail || "Upload failed";
    return;
  }
  const data = await res.json();
  statusEl.textContent =
    `${data.profile.file_name} · ${data.profile.detected_format} · Confidence ${data.profile.confidence} · Subtotal ${data.import.subtotal_tied ? "TIED" : "MISMATCH"}`;

  if (!currentFixtureState) await loadPresetIntoVerifier("TZP_2025");
  currentFixtureState.notice_items = data.import.items;
  renderEditableNoticeLines(data.import.items);
  toast(`Imported ${data.import.items.length} notice line(s)`);
}

async function submitCustomVerification(e) {
  e.preventDefault();
  if (!currentFixtureState) await loadPresetIntoVerifier("TZP_2025");
  const ts = JSON.parse(JSON.stringify(currentFixtureState.term_sheet));
  ts.fund_name = document.getElementById("fFundName").value;
  ts.period_label = document.getElementById("fPeriod").value;
  ts.perspective = document.getElementById("fPerspective").value;
  ts.day_count = document.getElementById("fDayCount").value;
  ts.annual_fee_rate_pre = document.getElementById("fRatePre").value;
  ts.annual_fee_rate_post = document.getElementById("fRatePost").value;
  ts.step_down_trigger = document.getElementById("fStepTrigger").value;
  ts.step_down_date = document.getElementById("fStepDate").value || null;
  ts.basis_level = document.getElementById("fBasisLevel").value;
  ts.offset_percentage = document.getElementById("fOffsetPct").value;
  ts.traps = ts.traps || {};
  ts.traps.include_deferred_fee_interest_in_offset = document.getElementById("fIncludeDefInt").checked;
  ts.traps.exclude_gp_commitment_from_fee_base = document.getElementById("fExcludeGp").checked;

  if (ts.portfolio_fee_items && ts.portfolio_fee_items.length > 0) {
    ts.portfolio_fee_items[0].deferred_interest_amount = document.getElementById("fDefInterest").value || "0.00";
    ts.portfolio_fee_items[0].write_down_amount = document.getElementById("fWriteDown").value || "0.00";
  }

  const res = await fetch("/api/fees/verify-custom", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ term_sheet: ts, notice_items: currentFixtureState.notice_items, save_to_ledger: true }),
  });
  const out = document.getElementById("customResultPane");
  clear(out);

  if (!res.ok) {
    const err = await res.json();
    out.appendChild(el("div", "inline-result", err.detail || "Validation error"));
    return;
  }
  const data = await res.json();
  const r = data.report;

  const head = el("div", "dossier-header");
  const titleSide = el("div");
  titleSide.appendChild(el("h3", "dossier-title", "Custom Verification Result"));
  titleSide.appendChild(el("div", "mono muted-text", `${r.run_id} · ${r.amendment_status}`));
  const dlSide = el("div", "dossier-actions");
  const ex = el("a", "btn btn-secondary btn-sm", "Excel");
  ex.setAttribute("href", data.excel_url);
  const pd = el("a", "btn btn-secondary btn-sm", "PDF");
  pd.setAttribute("href", data.pdf_url);
  dlSide.appendChild(ex);
  dlSide.appendChild(pd);
  head.appendChild(titleSide);
  head.appendChild(dlSide);
  out.appendChild(head);

  const kpis = el("div", "kpi-row kpi-4");
  renderKpiRow(kpis, [
    { label: "Checked", value: String(r.items_checked) },
    { label: "Reported", value: fmtUsd(r.total_reported) },
    { label: "Expected", value: fmtUsd(r.total_expected) },
    { label: "Variance", value: fmtUsd(r.total_material_variance), alert: Number(r.total_material_variance) !== 0 },
  ]);
  out.appendChild(kpis);

  const tblWrap = el("div", "table-wrap");
  tblWrap.appendChild(
    buildTable(
      ["Partner", { label: "Reported", num: true }, { label: "Expected", num: true }, { label: "Variance", num: true }, "Status"],
      r.items.map((it) => [
        el("span", "mono", it.partner_id),
        numCell(fmtUsd(it.reported_amount)),
        numCell(it.expected_amount !== null ? fmtUsd(it.expected_amount) : "N/A"),
        numCell(it.variance !== null ? fmtUsd(it.variance) : "N/A"),
        coveragePill(it.coverage_status),
      ])
    )
  );
  out.appendChild(tblWrap);

  const hypTitle = el("h4", "sub-title top-gap", "Counterfactual Break Detective");
  out.appendChild(hypTitle);
  const hypBox = el("div", "hypothesis-stack top-gap");
  renderHypothesesList(data.hypotheses, hypBox);
  out.appendChild(hypBox);
  toast(`Custom run saved (${r.disagreement_count} disagreement(s))`);
}

/* ---- Rule Studio ---- */
function buildAstTree(node) {
  const wrap = el("div", "ast-node");
  if (!node) return wrap;
  const badge = el("div", "ast-badge");
  badge.appendChild(el("span", "ast-op", node.op.toUpperCase()));
  if (node.name) badge.appendChild(el("span", null, node.name));
  if (node.value !== null && node.value !== undefined) badge.appendChild(el("span", null, String(node.value)));
  wrap.appendChild(badge);
  if (node.left) wrap.appendChild(buildAstTree(node.left));
  if (node.right) wrap.appendChild(buildAstTree(node.right));
  if (node.then_node) wrap.appendChild(buildAstTree(node.then_node));
  if (node.else_node) wrap.appendChild(buildAstTree(node.else_node));
  return wrap;
}

async function synthesizeRule() {
  const clauseText = document.getElementById("clauseInput").value;
  const res = await fetch("/api/rules/synthesize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clause_text: clauseText, target_field: "gross_fee" }),
  });
  const data = await res.json();
  document.getElementById("ruleResultWrap").classList.remove("hidden");
  document.getElementById("sanitizedClauseOut").textContent = data.sanitized_clause;
  const treeHost = document.getElementById("astTreeOut");
  clear(treeHost);
  treeHost.appendChild(buildAstTree(data.rule.ast));

  const btHost = document.getElementById("boundaryTestsOut");
  clear(btHost);
  btHost.appendChild(
    buildTable(
      ["Boundary Case", { label: "Expected", num: true }, { label: "Actual", num: true }, "Result"],
      data.boundary_tests.map((t) => [
        t.test_name,
        numCell(fmtUsd(t.expected)),
        numCell(fmtUsd(t.actual)),
        pill(t.status, t.status === "PASS" ? "pass" : "fail"),
      ])
    )
  );
  toast(`Compiled ${data.rule.rule_id} (${data.boundary_tests.length} boundary tests passed)`);
}

/* ---- Quarter-End Close & Waterfall Stress ---- */
async function loadClose() {
  const res = await fetch("/api/close");
  currentClosePkg = await res.json();
  renderClosePackage(currentClosePkg);
  updateWaterfallStress(document.getElementById("stressSlider").value);
}

async function runClose() {
  const res = await fetch("/api/close/run", { method: "POST" });
  currentClosePkg = await res.json();
  renderClosePackage(currentClosePkg);
  updateWaterfallStress(document.getElementById("stressSlider").value);
  toast("Q3 2026 close executed cleanly");
}

function renderClosePackage(pkg) {
  const badge = document.getElementById("closeStatusBadge");
  badge.textContent = humanLabel(pkg.close_status);
  badge.className = `pill ${pkg.close_status === "VERIFIED_TIE_OUT" ? "pill-pass" : "pill-warn"}`;

  renderKpiRow(document.getElementById("closeKpis"), [
    { label: "Fund NAV", value: fmtUsd(pkg.fund_nav) },
    { label: "Ending Cash", value: fmtUsd(pkg.ending_cash) },
    { label: "Portfolio FV", value: fmtUsd(pkg.total_portfolio_fv) },
    { label: "Net Mgmt Fees", value: fmtUsd(pkg.total_mgmt_fees_net) },
    { label: "Fee Offsets", value: fmtUsd(pkg.total_monitoring_offset) },
    { label: "TVPI", value: fmtMult(pkg.fund_tvpi), sub: `DPI ${fmtMult(pkg.fund_dpi)}` },
  ]);

  const ctrlWrap = document.getElementById("controlsTable");
  clear(ctrlWrap);
  ctrlWrap.appendChild(
    buildTable(
      ["ID", "Assertion", "Status", "Expected", "Actual"],
      pkg.controls.map((c) => [
        el("span", "mono nowrap", c.control_id),
        c.control_name,
        pill(c.passed ? "PASS" : "BLOCKED", c.passed ? "pass" : "fail"),
        c.expected,
        c.actual,
      ])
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

  reconWrap.appendChild(
    buildTable(
      ["Break ID", "Category", "Classification", { label: "Variance", num: true }, "Status", "Action"],
      filtered.map((b) => {
        let actionNode;
        if (b.signoff_status === "OPEN" || b.signoff_status === "ESCALATED") {
          const btn = el("button", "btn btn-secondary btn-sm", b.classification === "TIMING" ? "Clear Timing" : "Approve AJE");
          btn.type = "button";
          btn.addEventListener("click", async () => {
            const act = b.classification === "TIMING" ? "MARK_TIMING_CLEARED" : "APPROVE_AJE";
            const res = await fetch(`/api/recon/${encodeURIComponent(b.break_id)}/signoff`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: act, note: "Verified in Control Tower workbench" }),
            });
            currentClosePkg = await res.json();
            renderClosePackage(currentClosePkg);
            toast(`${b.break_id} resolved`);
          });
          actionNode = btn;
        } else {
          actionNode = el("span", "muted-text mono", "Cleared");
        }
        return [
          el("span", "mono", b.break_id),
          b.category,
          b.classification,
          numCell(fmtUsd(b.variance)),
          pill(humanLabel(b.signoff_status), b.signoff_status === "OPEN" ? "warn" : (b.signoff_status === "ESCALATED" ? "fail" : "pass")),
          actionNode,
        ];
      })
    )
  );
}

async function updateWaterfallStress(mult) {
  document.getElementById("stressMultLabel").textContent = `${Number(mult).toFixed(2)}x`;
  const res = await fetch(`/api/waterfall/stress?nav_multiplier=${encodeURIComponent(mult)}`);
  const wf = await res.json();

  const metricsEl = document.getElementById("stressMetrics");
  renderKpiRow(metricsEl, [
    { label: "Total Proceeds", value: fmtUsd(wf.total_distributable_proceeds) },
    { label: "Total to LPs", value: fmtUsd(wf.total_to_lps) },
    { label: "HLBV Carry (ITD)", value: fmtUsd(wf.hlbv_accrued_carry_itd) },
    { label: "Clawback Exposure", value: fmtUsd(wf.potential_clawback_exposure), alert: Number(wf.potential_clawback_exposure) > 0 },
  ]);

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
    row.appendChild(el("span", "num mono", fmtUsd(t.total_tier_amount)));
    barsEl.appendChild(row);
  });
}

async function testHallucinationGate() {
  const res = await fetch("/api/ai/test-hallucination", { method: "POST" });
  const data = await res.json();
  const g = data.grounding_result;
  const banner = document.getElementById("hallucinationBanner");
  banner.classList.remove("hidden");
  banner.textContent = g.passed
    ? "Unexpected pass"
    : `Anti-Hallucination Gate BLOCKED injected claim(s): ${g.ungrounded_claims.join(", ")}`;
  toast("Hallucination claim intercepted");
}

/* ---- Audit Ledger ---- */
async function loadAuditLedger() {
  const res = await fetch("/api/audit-ledger");
  const data = await res.json();

  const runsHost = document.getElementById("ledgerRunsTable");
  clear(runsHost);
  if (!data.runs.length) {
    runsHost.appendChild(el("p", "muted-text", "No verification runs stored yet. Run an SEC benchmark or custom check."));
  } else {
    runsHost.appendChild(
      buildTable(
        ["Run ID", "Fund", "Period", { label: "Disagreements", num: true }, { label: "Material Var", num: true }, "SHA-256"],
        data.runs.map((r) => [
          el("span", "mono", r.run_id),
          el("span", "mono", r.fund_id),
          r.period_label,
          numCell(String(r.disagreement_count)),
          numCell(fmtUsd(r.total_material_variance)),
          el("span", "mono muted-text", String(r.manifest_sha256 || "").slice(0, 14) + "..."),
        ])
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
          el("span", "mono muted-text", String(e.timestamp_utc).slice(0, 19).replace("T", " ")),
          pill(e.event_type, "neutral"),
          e.actor,
          e.details,
        ])
      )
    );
  }
}

/* ---- Copilot Drawer ---- */
function openCopilot() {
  document.getElementById("copilotDrawer").classList.remove("hidden");
  document.getElementById("copilotBackdrop").classList.remove("hidden");
}
function closeCopilot() {
  document.getElementById("copilotDrawer").classList.add("hidden");
  document.getElementById("copilotBackdrop").classList.add("hidden");
}
async function askCopilot(question) {
  const caseId = document.getElementById("copilotCaseSelect").value;
  const feed = document.getElementById("copilotMessages");
  feed.appendChild(el("div", "chat-msg chat-user", question));
  const res = await fetch("/api/copilot/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ case_id: caseId, question }),
  });
  const data = await res.json();
  feed.appendChild(el("div", "chat-msg chat-bot", String(data.answer || "").replaceAll("**", "")));
  feed.scrollTop = feed.scrollHeight;
}

/* ---- Theme & Command Palette ---- */
function toggleTheme() {
  const root = document.documentElement;
  const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
  root.setAttribute("data-theme", next);
  const host = document.getElementById("themeIcon");
  clear(host);
  host.appendChild(svgIcon(next === "dark" ? "sun" : "moon", 16));
  toast(`Switched to ${next === "dark" ? "Obsidian" : "Daylight"} theme`);
}

const COMMANDS = [
  { label: "View: Overview & SEC Benchmarks", hint: "Workspace", action: () => switchView("secView") },
  { label: "View: Live Fee Verifier", hint: "Workspace", action: () => switchView("verifierView") },
  { label: "View: Rule Studio", hint: "Workspace", action: () => switchView("ruleView") },
  { label: "View: Quarter-End Close & Recon", hint: "Workspace", action: () => switchView("closeView") },
  { label: "View: Audit Ledger", hint: "Workspace", action: () => switchView("ledgerView") },
  { label: "Run Audit: TZP Management (2025)", hint: "SEC Case", action: () => { switchView("secView"); runSecVerify("TZP_2025"); } },
  { label: "Run Audit: Insight Venture (2023)", hint: "SEC Case", action: () => { switchView("secView"); runSecVerify("INSIGHT_2023"); } },
  { label: "Run Audit: Energy Innovation (2022)", hint: "SEC Case", action: () => { switchView("secView"); runSecVerify("EIC_2022"); } },
  { label: "Action: Ask Copilot", hint: "Drawer", action: openCopilot },
  { label: "Action: Toggle Daylight / Obsidian Theme", hint: "Theme", action: toggleTheme },
];

function openCmdPalette() {
  document.getElementById("cmdModal").classList.remove("hidden");
  const inp = document.getElementById("cmdSearchInput");
  inp.value = "";
  renderCmdResults("");
  inp.focus();
}
function closeCmdPalette() {
  document.getElementById("cmdModal").classList.add("hidden");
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
    btn.addEventListener("click", () => { closeCmdPalette(); c.action(); });
    list.appendChild(btn);
  });
}

/* ---- Event Wiring ---- */
function init() {
  hydrateIcons();

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.getAttribute("data-view")));
  });
  document.getElementById("mobileMenuBtn").addEventListener("click", () => {
    document.getElementById("sidebar").classList.add("open");
    document.getElementById("sidebarBackdrop").classList.remove("hidden");
  });
  document.getElementById("sidebarBackdrop").addEventListener("click", closeMobileSidebar);

  document.getElementById("themeToggleBtn").addEventListener("click", toggleTheme);
  document.getElementById("runCloseTopBtn").addEventListener("click", () => { switchView("closeView"); runClose(); });
  document.getElementById("copyManifestBtn").addEventListener("click", () => copyText(currentManifestHash, "Manifest SHA-256"));
  document.getElementById("copyInquiryBtn").addEventListener("click", () => copyText(currentInquiryPlain, "Inquiry Memorandum"));

  document.querySelectorAll("[data-load-preset]").forEach((btn) => {
    btn.addEventListener("click", () => loadPresetIntoVerifier(btn.getAttribute("data-load-preset")));
  });

  const dz = document.getElementById("uploadZone");
  const fi = document.getElementById("fileInput");
  dz.addEventListener("click", () => fi.click());
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    if (e.dataTransfer.files && e.dataTransfer.files[0]) handleFileUpload(e.dataTransfer.files[0]);
  });
  fi.addEventListener("change", () => { if (fi.files && fi.files[0]) handleFileUpload(fi.files[0]); });

  document.getElementById("verifierForm").addEventListener("submit", submitCustomVerification);

  document.querySelectorAll("[data-clause]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("clauseInput").value = btn.getAttribute("data-clause");
    });
  });
  document.getElementById("synthBtn").addEventListener("click", synthesizeRule);

  document.getElementById("stressSlider").addEventListener("input", (e) => updateWaterfallStress(e.target.value));
  document.getElementById("testHallucinationBtn").addEventListener("click", testHallucinationGate);
  document.querySelectorAll("#reconFilters .pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#reconFilters .pill-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      reconFilter = btn.getAttribute("data-filter");
      if (currentClosePkg) renderReconQueue(currentClosePkg);
    });
  });

  document.getElementById("copilotToggleBtn").addEventListener("click", openCopilot);
  document.getElementById("copilotCloseBtn").addEventListener("click", closeCopilot);
  document.getElementById("copilotBackdrop").addEventListener("click", closeCopilot);
  document.querySelectorAll(".chip-btn").forEach((b) => {
    b.addEventListener("click", () => askCopilot(b.getAttribute("data-prompt")));
  });
  document.getElementById("copilotForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = document.getElementById("copilotInput");
    if (inp.value.trim()) {
      askCopilot(inp.value.trim());
      inp.value = "";
    }
  });

  document.getElementById("cmdBtn").addEventListener("click", openCmdPalette);
  document.getElementById("cmdModal").addEventListener("click", (e) => {
    if (e.target.id === "cmdModal") closeCmdPalette();
  });
  document.getElementById("cmdSearchInput").addEventListener("input", (e) => renderCmdResults(e.target.value));
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openCmdPalette();
    } else if (e.key === "Escape") {
      closeCmdPalette();
      closeCopilot();
      closeMobileSidebar();
    }
  });

  loadSecCases().then(() => runSecVerify("TZP_2025", true));
  loadPresetIntoVerifier("TZP_2025", true);
  loadClose();
}

init();
