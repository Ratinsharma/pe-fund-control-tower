/* Zero innerHTML — strict DOM textContent/createElement rendering only */
"use strict";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function buildTable(headers, rows) {
  const table = el("table");
  const thead = el("thead");
  const hr = el("tr");
  headers.forEach((h) => hr.appendChild(el("th", null, h)));
  thead.appendChild(hr);
  table.appendChild(thead);

  const tbody = el("tbody");
  rows.forEach((row) => {
    const tr = el("tr");
    row.forEach((cell) => {
      if (cell instanceof Node) {
        const td = el("td");
        td.appendChild(cell);
        tr.appendChild(td);
      } else {
        tr.appendChild(el("td", null, cell));
      }
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  return table;
}

function renderKpis(container, pairs) {
  clear(container);
  pairs.forEach(([label, val]) => {
    const kpi = el("div", "kpi");
    kpi.appendChild(el("div", "kpi-label", label));
    kpi.appendChild(el("div", "kpi-value", val));
    container.appendChild(kpi);
  });
}

async function loadSecCases() {
  const res = await fetch("/api/sec-cases");
  const cases = await res.json();
  const grid = document.getElementById("secCasesGrid");
  clear(grid);

  cases.forEach((fx) => {
    const card = el("div", "case-card");
    const info = el("div");
    info.appendChild(el("h3", null, fx.title));
    info.appendChild(el("p", "mono", `${fx.sec_order_ref} (${fx.order_date}) · Returned: ${fx.returned_to_lps_usd}`));
    info.appendChild(el("p", "subtitle", fx.error_summary));
    const btn = el("button", "btn btn-primary", `Verify ${fx.case_id}`);
    btn.addEventListener("click", () => runSecVerify(fx.case_id));
    card.appendChild(info);
    card.appendChild(btn);
    grid.appendChild(card);
  });
}

async function runSecVerify(caseId) {
  const res = await fetch(`/api/sec-cases/${encodeURIComponent(caseId)}/verify`, { method: "POST" });
  const data = await res.json();
  const r = data.report;

  document.getElementById("secResultCard").classList.remove("hidden");
  document.getElementById("secResultTitle").textContent = `${r.fund_name} — ${r.period_label}`;
  document.getElementById("secManifestLine").textContent =
    `Run ID: ${r.run_id} | Amendment Status: ${r.amendment_status} | Manifest SHA-256: ${r.manifest_sha256}`;

  document.getElementById("secExcelLink").setAttribute("href", data.excel_url);
  document.getElementById("secPdfLink").setAttribute("href", data.pdf_url);

  renderKpis(document.getElementById("secKpis"), [
    ["Items Checked", r.items_checked],
    ["Disagreements", r.disagreement_count],
    ["Total Reported", `$${r.total_reported}`],
    ["Total Expected", `$${r.total_expected}`],
    ["Material Variance", `$${r.total_material_variance}`],
  ]);

  const itemsWrap = document.getElementById("secItemsTable");
  clear(itemsWrap);
  itemsWrap.appendChild(
    buildTable(
      ["Item", "Partner", "Reported", "Expected", "Variance", "Coverage", "SEC Tag"],
      r.items.map((it) => [
        it.item_id,
        it.partner_id,
        `$${it.reported_amount}`,
        it.expected_amount !== null ? `$${it.expected_amount}` : "N/A",
        it.variance !== null ? `$${it.variance}` : "N/A",
        `${it.coverage_status} (${it.variance_bucket})`,
        it.sec_pattern_tag || "-",
      ])
    )
  );

  const hypWrap = document.getElementById("secHypotheses");
  clear(hypWrap);
  hypWrap.appendChild(
    buildTable(
      ["Hypothesis", "Title", "Exact Match", "Evidence"],
      data.hypotheses.map((h) => [
        h.hypothesis_id,
        h.title,
        h.exact_match ? "YES" : "NO",
        h.evidence,
      ])
    )
  );

  const letterText = r.audit_inquiry_letters.length
    ? r.audit_inquiry_letters.map((l) => `${l.subject}\n${l.body_markdown}`).join("\n---\n")
    : "No material disagreements found.";
  document.getElementById("secInquiryBox").textContent = letterText;
}

async function synthesizeRule() {
  const clauseText = document.getElementById("clauseInput").value;
  const res = await fetch("/api/rules/synthesize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clause_text: clauseText, target_field: "gross_fee" }),
  });
  const data = await res.json();
  document.getElementById("ruleOutput").textContent = JSON.stringify(data, null, 2);
}

async function loadClose() {
  const res = await fetch("/api/close");
  const pkg = await res.json();
  renderClosePackage(pkg);
}

async function runClose() {
  const res = await fetch("/api/close/run", { method: "POST" });
  const pkg = await res.json();
  renderClosePackage(pkg);
}

function renderClosePackage(pkg) {
  renderKpis(document.getElementById("closeKpis"), [
    ["Status", pkg.close_status],
    ["Fund NAV", `$${pkg.fund_nav}`],
    ["Ending Cash", `$${pkg.ending_cash}`],
    ["Portfolio FV", `$${pkg.total_portfolio_fv}`],
    ["Net Mgmt Fees", `$${pkg.total_mgmt_fees_net}`],
    ["TVPI", `${pkg.fund_tvpi}x`],
  ]);

  const ctrlWrap = document.getElementById("controlsTable");
  clear(ctrlWrap);
  ctrlWrap.appendChild(
    buildTable(
      ["ID", "Control", "Status", "Expected", "Actual"],
      pkg.controls.map((c) => [
        c.control_id,
        c.control_name,
        el("span", c.passed ? "badge-pass" : "badge-fail", c.passed ? "PASS" : "FAIL"),
        c.expected,
        c.actual,
      ])
    )
  );

  const reconWrap = document.getElementById("reconTable");
  clear(reconWrap);
  reconWrap.appendChild(
    buildTable(
      ["Break ID", "Category", "Class", "Variance", "Sign-Off", "Action"],
      pkg.recon_breaks.map((b) => {
        const btn = el("button", "btn btn-secondary", "Approve / Clear");
        btn.addEventListener("click", async () => {
          const act = b.classification === "TIMING" ? "MARK_TIMING_CLEARED" : "APPROVE_AJE";
          const res = await fetch(`/api/recon/${encodeURIComponent(b.break_id)}/signoff`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: act, note: "Verified in Control Tower UI" }),
          });
          const updated = await res.json();
          renderClosePackage(updated);
        });
        return [
          b.break_id,
          b.category,
          b.classification,
          `$${b.variance}`,
          b.signoff_status,
          b.signoff_status === "OPEN" ? btn : el("span", "mono", "Done"),
        ];
      })
    )
  );
}

document.querySelectorAll(".tab").forEach((tabBtn) => {
  tabBtn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    tabBtn.classList.add("active");
    document.getElementById(tabBtn.dataset.tab).classList.add("active");
  });
});

document.getElementById("synthBtn").addEventListener("click", synthesizeRule);
document.getElementById("runCloseBtn").addEventListener("click", runClose);

loadSecCases();
loadClose();
