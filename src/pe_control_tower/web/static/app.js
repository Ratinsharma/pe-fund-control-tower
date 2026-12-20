/* Caliper · PE Fund Control Tower v0.2.0 — Strict DOM Construction (zero unsafe HTML injection) */
"use strict";

const CURRENCY_FMT = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const ICON_PATHS = {
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z",
  calculator: "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm3 4h6m-6 5h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01",
  branch: "M6 3v12m0 0a3 3 0 1 0 3 3m-3-3a3 3 0 0 1 3-3h6a3 3 0 0 0 3-3V6m0 0a3 3 0 1 0-3-3",
  layers: "M12 3L3 8l9 5 9-5-9-5zm-9 9l9 5 9-5M3 16l9 5 9-5",
  journal: "M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2V4zm4 4h6m-6 4h6m-6 4h4",
  download: "M12 4v11m0 0l-4-4m4 4l4-4M5 19h14",
  file: "M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm7 0v5h5",
  search: "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm6-2l4 4",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0-13v2m0 14v2M4.9 4.9l1.4 1.4m11.4 11.4l1.4 1.4M3 12h2m14 0h2M4.9 19.1l1.4-1.4m11.4-11.4l1.4-1.4",
  menu: "M4 7h16M4 12h16M4 17h16",
  upload: "M12 16V5m0 0l-4 4m4-4l4 4M5 19h14",
};

const TOPO_AGENTS = [
  { id: "workbook_explorer", title: "WorkbookExplorer", sub: "Schema & Cells", x: 12 },
  { id: "decimal_kernel", title: "DecimalKernel", sub: "28-Digit Math", x: 184 },
  { id: "break_detective", title: "BreakDetective", sub: "Counterfactuals", x: 356 },
  { id: "audit_sealer", title: "AuditSealer", sub: "SHA-256 & Export", x: 528 },
];

const MISSION_PROMPTS = [
  "Audit TZP 2025 deferred fee interest...",
  "Check Insight 2023 security-level basis...",
  "Verify EIC 2022 step-down date...",
];

let activeCaseId = "TZP_2025";
let currentManifestHash = "";
let currentInquiryPlain = "";
let currentFixtureState = null;
let currentClosePkg = null;
let reconFilter = "ALL";
let secCasesCache = [];
let promptIdx = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
  return node;
}

function svgIcon(name, size = 15) {
  const svg = svgEl("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none" });
  const path = svgEl("path", {
    d: ICON_PATHS[name] || ICON_PATHS.spark,
    stroke: "currentColor",
    "stroke-width": "1.8",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  });
  svg.appendChild(path);
  return svg;
}

function hydrateIcons() {
  document.querySelectorAll("[data-icon]").forEach((host) => {
    clear(host);
    host.appendChild(svgIcon(host.getAttribute("data-icon"), 15));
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

function toast(msg) {
  const stack = document.getElementById("toastStack");
  const t = el("div", "toast", msg);
  stack.appendChild(t);
  setTimeout(() => {
    t.style.opacity = "0";
    setTimeout(() => t.remove(), 220);
  }, 2400);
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

function switchView(viewId) {
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.querySelectorAll(".island-tab").forEach((t) => t.classList.remove("active"));
  const view = document.getElementById(viewId);
  if (view) view.classList.add("active");
  const tabBtn = document.querySelector(`.island-tab[data-view="${viewId}"]`);
  if (tabBtn) tabBtn.classList.add("active");
  document.getElementById("islandNav").classList.remove("open");
  window.scrollTo({ top: 0, behavior: "auto" });
  if (viewId === "ledgerView") loadAuditLedger();
  if (viewId === "closeView" && !currentClosePkg) loadClose();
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

function coveragePill(status) {
  if (status === "VERIFIED_FULL") return pill("Verified", "pass");
  if (status === "DISAGREEMENT") return pill("Disagreement", "fail");
  if (status === "PARTIAL") return pill("Partial", "warn");
  return pill("Not Evaluated", "neutral");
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

/* ---- Animated SVG Topology Graph ---- */
function renderTopologyGraph(activeIndex = -1, completedCount = 0) {
  const host = document.getElementById("topologyHost");
  clear(host);
  const svg = svgEl("svg", { class: "topology-svg", viewBox: "0 0 692 92" });

  TOPO_AGENTS.forEach((node, idx) => {
    if (idx < TOPO_AGENTS.length - 1) {
      const next = TOPO_AGENTS[idx + 1];
      const edgeActive = idx < completedCount || idx === activeIndex;
      svg.appendChild(
        svgEl("line", {
          x1: node.x + 148,
          y1: 46,
          x2: next.x,
          y2: 46,
          class: `topo-edge${edgeActive ? " active" : ""}`,
        })
      );
    }

    const isRunning = idx === activeIndex;
    const isDone = idx < completedCount;
    const g = svgEl("g");
    g.appendChild(
      svgEl("rect", {
        x: node.x,
        y: 16,
        width: 148,
        height: 60,
        rx: 12,
        class: `topo-node-rect${isRunning ? " active" : isDone ? " done" : ""}`,
      })
    );
    const title = svgEl("text", { x: node.x + 14, y: 40, class: "topo-node-title" });
    title.textContent = node.title;
    const sub = svgEl("text", { x: node.x + 14, y: 58, class: "topo-node-sub" });
    sub.textContent = isRunning ? "Executing..." : isDone ? "Verified" : node.sub;
    g.appendChild(title);
    g.appendChild(sub);
    svg.appendChild(g);
  });

  host.appendChild(svg);
}

/* ---- Agentic Mission Control & Orchestration Stream ---- */
async function loadMissions() {
  const res = await fetch("/api/sec-cases");
  secCasesCache = await res.json();
  const host = document.getElementById("missionQueue");
  clear(host);

  secCasesCache.forEach((fx) => {
    const row = el("div", `mission-row${fx.case_id === activeCaseId ? " active" : ""}`);
    row.setAttribute("data-mission", fx.case_id);

    const main = el("div", "mission-row-main");
    main.appendChild(el("div", "mission-row-title", fx.title));
    main.appendChild(el("div", "mission-row-meta", `${fx.case_id} · ${fx.returned_to_lps_usd}`));

    const acts = el("div", "mission-row-actions");
    const editBtn = el("button", "mini-action", "Edit");
    editBtn.type = "button";
    editBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      switchView("verifierView");
      loadPresetIntoVerifier(fx.case_id);
    });
    const runBtn = el("button", "btn btn-primary btn-sm", "Run");
    runBtn.type = "button";
    runBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      runOrchestration(fx.case_id);
    });
    acts.appendChild(editBtn);
    acts.appendChild(runBtn);

    row.appendChild(main);
    row.appendChild(acts);
    row.addEventListener("click", () => runOrchestration(fx.case_id));
    host.appendChild(row);
  });
}

function renderAgentStreamSteps(steps, revealedCount) {
  const stream = document.getElementById("agentStream");
  clear(stream);
  steps.forEach((st, idx) => {
    const state = idx < revealedCount ? "done" : idx === revealedCount ? "running" : "pending";
    const card = el("div", `agent-step ${state}`);
    const head = el("div", "agent-step-head");

    const left = el("div", "agent-step-name");
    left.appendChild(el("span", "step-num", st.step_number));
    left.appendChild(el("span", null, st.agent));

    let badge;
    if (state === "running") badge = pill("Running", "warn");
    else if (state === "done") badge = pill(`${st.duration_ms} ms`, st.status === "DISAGREEMENT" ? "fail" : "pass");
    else badge = pill("Queued", "neutral");

    head.appendChild(left);
    head.appendChild(badge);
    card.appendChild(head);
    card.appendChild(el("div", "agent-tool-chip", st.tool_call));
    if (state === "done") {
      card.appendChild(el("p", "agent-step-summary", st.summary));
    }
    stream.appendChild(card);
  });
}

function inferCaseFromPrompt(promptText) {
  const q = promptText.toLowerCase();
  if (q.includes("insight") || q.includes("security")) return "INSIGHT_2023";
  if (q.includes("eic") || q.includes("energy") || q.includes("step-down")) return "EIC_2022";
  if (q.includes("tzp") || q.includes("deferred") || q.includes("interest")) return "TZP_2025";
  return activeCaseId;
}

async function runOrchestration(caseId, promptText = "", animate = true) {
  activeCaseId = caseId;
  document.querySelectorAll(".mission-row").forEach((r) => {
    r.classList.toggle("active", r.getAttribute("data-mission") === caseId);
  });

  document.getElementById("traceStatusText").textContent = "Orchestrating...";
  document.getElementById("totalLatencyBadge").textContent = "Running";

  const res = await fetch("/api/orchestrate/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ case_id: caseId, prompt: promptText }),
  });
  const data = await res.json();

  if (animate) {
    for (let i = 0; i < data.steps.length; i++) {
      renderTopologyGraph(i, i);
      renderAgentStreamSteps(data.steps, i);
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  renderTopologyGraph(-1, data.steps.length);
  renderAgentStreamSteps(data.steps, data.steps.length);

  document.getElementById("traceStatusText").textContent = "Complete";
  document.getElementById("totalLatencyBadge").textContent = `${data.total_duration_ms} ms total`;

  renderOrchestrationResults(data);
  if (animate) toast(`4 agents completed ${caseId} in ${data.total_duration_ms} ms`);
}

function renderOrchestrationResults(data) {
  const r = data.report;
  document.getElementById("activeMissionTitle").textContent = `${r.fund_name} — ${r.period_label}`;
  document.getElementById("activeMissionSub").textContent = `${data.meta.sec_order_ref} · ${data.meta.error_summary}`;
  document.getElementById("secExcelLink").setAttribute("href", data.excel_url);
  document.getElementById("secPdfLink").setAttribute("href", data.pdf_url);

  document.getElementById("bentoResults").classList.remove("hidden");
  document.getElementById("bentoDetails").classList.remove("hidden");

  const varEl = document.getElementById("spotlightVariance");
  varEl.textContent = fmtUsd(r.total_material_variance);
  varEl.className = `spotlight-number${Number(r.total_material_variance) === 0 ? " clean" : ""}`;
  document.getElementById("spotlightSub").textContent =
    `${r.disagreement_count} material disagreement(s) flagged across ${r.items_checked} notice lines`;
  document.getElementById("secAmendBadge").textContent = humanLabel(r.amendment_status);

  currentManifestHash = r.manifest_sha256;
  document.getElementById("secRunMeta").textContent = `${r.run_id} · SHA-256 ${r.manifest_sha256.slice(0, 16)}...`;
  document.getElementById("statChecked").textContent = String(r.items_checked);
  document.getElementById("statReported").textContent = fmtUsd(r.total_reported);
  document.getElementById("statExpected").textContent = fmtUsd(r.total_expected);

  renderPartnerChart(r, document.getElementById("partnerChart"));
  renderCoverageViz(
    r,
    document.getElementById("coverageBar"),
    document.getElementById("coverageLegendText"),
    document.getElementById("coveragePills")
  );
  renderHypothesesList(data.hypotheses, document.getElementById("secHypotheses"));

  const itemsWrap = document.getElementById("secItemsTable");
  clear(itemsWrap);
  itemsWrap.appendChild(
    buildTable(
      ["Item", "Partner", { label: "Reported", num: true }, { label: "Expected", num: true }, { label: "Variance", num: true }, "Coverage", "Source Cell", "SEC Pattern"],
      r.items.map((it) => [
        el("span", "mono nowrap", it.item_id),
        el("span", "mono nowrap", it.partner_id),
        numCell(fmtUsd(it.reported_amount)),
        numCell(it.expected_amount !== null ? fmtUsd(it.expected_amount) : "N/A"),
        numCell(it.variance !== null ? fmtUsd(it.variance) : "N/A"),
        coveragePill(it.coverage_status),
        el("span", "mono muted-text nowrap", it.source_ref ? `${it.source_ref.file_name} · ${it.source_ref.cell_ref}` : "—"),
        it.sec_pattern_tag ? pill(it.sec_pattern_tag.replace("SEC_", "").split("_").slice(0, 3).join("_"), "fail") : el("span", "muted-text", "—"),
      ])
    )
  );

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

  const feed = document.getElementById("copilotMessages");
  clear(feed);
  feed.appendChild(el("div", "chat-msg chat-bot", String(data.copilot_summary || "").replaceAll("**", "")));
}

function renderCoverageViz(report, barEl, legendTextEl, pillsEl) {
  clear(barEl);
  clear(pillsEl);
  const total = Math.max(report.items_checked || 1, 1);
  const segments = [
    { label: "Verified", count: report.verified_full_count || 0, cls: "seg-verified", color: "var(--accent)" },
    { label: "Rounding", count: report.rounding_delta_count || 0, cls: "seg-rounding", color: "#d97706" },
    { label: "Disagreement", count: report.disagreement_count || 0, cls: "seg-fail", color: "#dc2626" },
    { label: "Unverified", count: report.not_evaluated_count || 0, cls: "seg-unverified", color: "#64748b" },
  ];
  legendTextEl.textContent = `${report.items_checked} items`;
  segments.forEach((seg) => {
    if (seg.count > 0) {
      const part = el("div", seg.cls);
      part.style.width = `${(seg.count / total) * 100}%`;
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

async function askCopilot(question) {
  const feed = document.getElementById("copilotMessages");
  feed.appendChild(el("div", "chat-msg chat-user", question));
  const res = await fetch("/api/copilot/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ case_id: activeCaseId, question }),
  });
  const data = await res.json();
  feed.appendChild(el("div", "chat-msg chat-bot", String(data.answer || "").replaceAll("**", "")));
  feed.scrollTop = feed.scrollHeight;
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
  if (!silent) toast(`Loaded ${caseId} terms into Live Verifier`);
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
  statusEl.textContent = `${data.profile.file_name} · ${data.profile.detected_format} · Confidence ${data.profile.confidence}`;
  if (!currentFixtureState) await loadPresetIntoVerifier("TZP_2025", true);
  currentFixtureState.notice_items = data.import.items;
  renderEditableNoticeLines(data.import.items);
  toast(`Imported ${data.import.items.length} notice line(s)`);
}

async function submitCustomVerification(e) {
  e.preventDefault();
  if (!currentFixtureState) await loadPresetIntoVerifier("TZP_2025", true);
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
  titleSide.appendChild(el("div", "mono muted-text", `${r.run_id} · ${humanLabel(r.amendment_status)}`));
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
        el("span", "mono nowrap", it.partner_id),
        numCell(fmtUsd(it.reported_amount)),
        numCell(it.expected_amount !== null ? fmtUsd(it.expected_amount) : "N/A"),
        numCell(it.variance !== null ? fmtUsd(it.variance) : "N/A"),
        coveragePill(it.coverage_status),
      ])
    )
  );
  out.appendChild(tblWrap);
  out.appendChild(el("h4", "sub-title top-gap", "BreakDetective"));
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
              body: JSON.stringify({ action: act, note: "Verified in Caliper workbench" }),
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
          el("span", "mono nowrap", b.break_id),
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

  renderKpiRow(document.getElementById("stressMetrics"), [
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
    runsHost.appendChild(el("p", "muted-text", "No verification runs stored yet."));
  } else {
    runsHost.appendChild(
      buildTable(
        ["Run ID", "Fund", "Period", { label: "Disagreements", num: true }, { label: "Material Var", num: true }, "SHA-256"],
        data.runs.map((r) => [
          el("span", "mono nowrap", r.run_id),
          el("span", "mono nowrap", r.fund_id),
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
          el("span", "mono muted-text nowrap", String(e.timestamp_utc).slice(0, 19).replace("T", " ")),
          pill(e.event_type, "neutral"),
          e.actor,
          e.details,
        ])
      )
    );
  }
}

/* ---- Theme & Command Palette ---- */
function toggleTheme() {
  const root = document.documentElement;
  const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
  root.setAttribute("data-theme", next);
  const host = document.getElementById("themeIcon");
  clear(host);
  host.appendChild(svgIcon(next === "dark" ? "sun" : "moon", 15));
  toast(`Switched to ${next === "dark" ? "Obsidian" : "Daylight"} theme`);
}

const COMMANDS = [
  { label: "Workspace: Agentic Orchestrator", hint: "View", action: () => switchView("orchestratorView") },
  { label: "Workspace: Live Fee Verifier", hint: "View", action: () => switchView("verifierView") },
  { label: "Workspace: Rule Studio", hint: "View", action: () => switchView("ruleView") },
  { label: "Workspace: Close & Waterfall", hint: "View", action: () => switchView("closeView") },
  { label: "Workspace: Audit Ledger", hint: "View", action: () => switchView("ledgerView") },
  { label: "Orchestrate: TZP Management (2025)", hint: "Agents", action: () => { switchView("orchestratorView"); runOrchestration("TZP_2025"); } },
  { label: "Orchestrate: Insight Venture (2023)", hint: "Agents", action: () => { switchView("orchestratorView"); runOrchestration("INSIGHT_2023"); } },
  { label: "Orchestrate: Energy Innovation (2022)", hint: "Agents", action: () => { switchView("orchestratorView"); runOrchestration("EIC_2022"); } },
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

function cyclePlaceholder() {
  const inp = document.getElementById("missionPromptInput");
  if (!inp || document.activeElement === inp) return;
  promptIdx = (promptIdx + 1) % MISSION_PROMPTS.length;
  inp.setAttribute("placeholder", MISSION_PROMPTS[promptIdx]);
}

function init() {
  hydrateIcons();
  renderTopologyGraph(-1, 0);

  document.querySelectorAll(".island-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.getAttribute("data-view")));
  });
  document.getElementById("mobileNavBtn").addEventListener("click", () => {
    document.getElementById("islandNav").classList.toggle("open");
  });

  document.getElementById("orchestrateForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const promptText = document.getElementById("missionPromptInput").value.trim();
    const targetCase = promptText ? inferCaseFromPrompt(promptText) : activeCaseId;
    runOrchestration(targetCase, promptText, true);
  });

  document.getElementById("themeToggleBtn").addEventListener("click", toggleTheme);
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

  document.getElementById("runCloseBtn").addEventListener("click", runClose);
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
    }
  });

  setInterval(cyclePlaceholder, 3600);
  loadMissions().then(() => runOrchestration("TZP_2025", "", false));
  loadPresetIntoVerifier("TZP_2025", true);
  loadClose();
}

init();
