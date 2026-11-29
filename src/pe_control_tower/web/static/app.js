let closeData = null;

const fmtUSD = (v) => {
  const n = Number(v || 0);
  const abs = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `($${abs})` : `$${abs}`;
};

const fmtM = (v) => `$${(Number(v || 0) / 1e6).toFixed(2)}M`;

function badgeClass(status) {
  if (['PASS', 'VERIFIED', 'AUTO_CLEARED', 'AJE_APPROVED', 'TIMING_CLEARED', 'MATCHED', 'MATCHED_SPLIT', 'READY_FOR_NAV_RELEASE'].includes(status)) return 'badge-pass';
  if (['TIMING', 'PENDING_REVIEW', 'OPEN', 'IMMATERIAL_ROUNDING'].includes(status)) return 'badge-warn';
  return 'badge-fail';
}

document.querySelectorAll('#nav-tabs .nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#nav-tabs .nav-item').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

function renderBarSVG(containerId, items) {
  const el = document.getElementById(containerId);
  const maxVal = Math.max(...items.map((i) => Math.abs(i.value)), 1);
  const w = 520, barH = 28, gap = 12, labelW = 175, rightW = 95;
  const h = items.length * (barH + gap) + 12;
  const chartW = w - labelW - rightW;

  let svg = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" xmlns="http://www.w3.org/2000/svg">`;
  items.forEach((item, idx) => {
    const y = idx * (barH + gap) + 6;
    const bw = Math.max((Math.abs(item.value) / maxVal) * chartW, 4);
    const fill = item.color || (item.value >= 0 ? '#0f2537' : '#b91c1c');
    svg += `<text x="0" y="${y + 18}" font-size="11.5" font-family="IBM Plex Sans, sans-serif" fill="#334155">${item.label}</text>`;
    svg += `<rect x="${labelW}" y="${y + 3}" width="${bw}" height="${barH - 6}" rx="3" fill="${fill}" />`;
    svg += `<text x="${labelW + bw + 8}" y="${y + 18}" font-size="11" font-family="IBM Plex Mono, monospace" fill="#0f172a">${fmtM(item.value)}</text>`;
  });
  svg += `</svg>`;
  el.innerHTML = svg;
}

function renderClose(pkg) {
  closeData = pkg;
  document.getElementById('fund-subtitle').textContent = `${pkg.fund_name} (${pkg.quarter_label})`;
  document.getElementById('provider-label').textContent = pkg.llm_provider_used;
  document.getElementById('run-meta').textContent = `As of ${pkg.as_of_date} • Run ${pkg.run_id}`;

  const pill = document.getElementById('close-status-pill');
  pill.textContent = pkg.close_status;
  pill.className = `status-pill status-${pkg.close_status}`;

  // KPIs
  const openMat = pkg.recon_breaks.filter((b) => b.classification === 'MATERIAL_BREAK' && b.signoff_status === 'OPEN').length;
  const kpis = [
    { label: 'Ending Fund NAV', value: fmtM(pkg.fund_nav), sub: `${fmtUSD(pkg.fund_nav)} exact` },
    { label: 'Portfolio Fair Value', value: fmtM(pkg.total_portfolio_fv), sub: '6 ASC 820 Positions' },
    { label: 'HLBV Accrued Carry', value: fmtM(pkg.waterfall.hlbv_accrued_carry_itd), sub: 'Zero-sum GP reallocation' },
    { label: 'Net Mgmt Fees (QTD)', value: fmtUSD(pkg.total_mgmt_fees_net), sub: `After ${fmtUSD(pkg.total_monitoring_offset)} offset` },
    { label: 'Fund Multiples', value: `${Number(pkg.fund_tvpi).toFixed(2)}x TVPI`, sub: `DPI ${Number(pkg.fund_dpi).toFixed(2)}x | RVPI ${Number(pkg.fund_rvpi).toFixed(2)}x` },
    { label: 'Open Material Breaks', value: String(openMat), sub: openMat === 0 ? 'Cleared for NAV release' : 'Maker-Checker gate active' },
  ];
  document.getElementById('kpi-grid').innerHTML = kpis.map((k) => `
    <div class="kpi-card">
      <div class="kpi-label">${k.label}</div>
      <div class="kpi-value">${k.value}</div>
      <div class="kpi-sub">${k.sub}</div>
    </div>
  `).join('');

  // NAV Bridge SVG
  const begNav = pkg.partner_capital_accounts.reduce((s, a) => s + Number(a.beginning_capital), 0);
  const contrib = pkg.partner_capital_accounts.reduce((s, a) => s + Number(a.contributions_qtd), 0);
  const dist = pkg.partner_capital_accounts.reduce((s, a) => s + Number(a.distributions_qtd), 0);
  const rg = pkg.partner_capital_accounts.reduce((s, a) => s + Number(a.realized_gain_qtd), 0);
  const ug = pkg.partner_capital_accounts.reduce((s, a) => s + Number(a.unrealized_appreciation_change_qtd), 0);
  renderBarSVG('nav-bridge-chart', [
    { label: 'Beginning NAV', value: begNav, color: '#334155' },
    { label: '(+) Capital Call #6', value: contrib, color: '#166534' },
    { label: '(-) Distribution #3', value: -dist, color: '#b91c1c' },
    { label: '(+) Realized + Unrealized', value: rg + ug, color: '#0369a1' },
    { label: 'Ending Fund NAV', value: Number(pkg.fund_nav), color: '#0f2537' },
  ]);

  // Commentary & Grounding
  document.getElementById('cfo-commentary').textContent = pkg.cfo_commentary;
  const gb = document.getElementById('grounding-badge');
  gb.textContent = pkg.grounding_report.passed ? 'Grounding: 100% Verified' : 'Grounding: BLOCKED';
  gb.className = `badge ${pkg.grounding_report.passed ? 'badge-pass' : 'badge-fail'}`;
  document.getElementById('grounding-meta').textContent =
    `Deterministic Verifier checked ${pkg.grounding_report.total_claims_checked} numeric claims -> ${pkg.grounding_report.ungrounded_claims.length} ungrounded.`;

  // Controls
  const passCount = pkg.controls.filter((c) => c.passed).length;
  document.getElementById('controls-summary').textContent = `${passCount}/${pkg.controls.length} Passed`;
  document.getElementById('controls-tbody').innerHTML = pkg.controls.map((c) => `
    <tr>
      <td><code>${c.control_id}</code></td>
      <td>${c.control_name}</td>
      <td>${c.category}</td>
      <td>${c.expected}</td>
      <td>${c.actual}</td>
      <td><span class="badge ${c.passed ? 'badge-pass' : 'badge-fail'}">${c.passed ? 'PASS' : 'PENDING'}</span></td>
    </tr>
  `).join('');

  // Recon Table
  document.getElementById('recon-tbody').innerHTML = pkg.recon_breaks.map((b) => `
    <tr>
      <td><code>${b.break_id}</code></td>
      <td>${b.category}</td>
      <td><span class="badge ${badgeClass(b.classification)}">${b.classification}</span></td>
      <td>${b.counterparty_id}</td>
      <td class="num">${fmtUSD(b.expected_amount)}</td>
      <td class="num">${fmtUSD(b.observed_amount)}</td>
      <td class="num">${fmtUSD(b.variance)}</td>
      <td>${b.aging_days}d ${b.sla_breach ? '<span class="badge badge-fail">SLA</span>' : ''}</td>
      <td><span class="badge ${badgeClass(b.signoff_status)}">${b.signoff_status}</span></td>
      <td>${['MATERIAL_BREAK', 'TIMING'].includes(b.classification) ? `<button class="btn btn-primary btn-sm" onclick="openBreakDrawer('${b.break_id}')">Inspect</button>` : '—'}</td>
    </tr>
  `).join('');

  // Partner Capital
  document.getElementById('pcap-tbody').innerHTML = pkg.partner_capital_accounts.map((a) => `
    <tr>
      <td><strong>${a.partner_id}</strong> ${a.partner_name}</td>
      <td class="num">${fmtUSD(a.commitment)}</td>
      <td class="num">${fmtUSD(a.beginning_capital)}</td>
      <td class="num">${fmtUSD(a.contributions_qtd)}</td>
      <td class="num">${fmtUSD(a.distributions_qtd)}</td>
      <td class="num">${fmtUSD(a.management_fees_qtd)}</td>
      <td class="num">${fmtUSD(Number(a.realized_gain_qtd) + Number(a.unrealized_appreciation_change_qtd))}</td>
      <td class="num">${fmtUSD(a.hlbv_carry_reallocation_qtd)}</td>
      <td class="num"><strong>${fmtUSD(a.ending_capital)}</strong></td>
      <td class="num">${fmtUSD(a.unfunded_commitment)}</td>
      <td class="num">${Number(a.tvpi).toFixed(2)}x</td>
      <td><a class="btn btn-primary btn-sm" href="/api/downloads/ilpa/${a.partner_id}" target="_blank">PDF</a></td>
    </tr>
  `).join('');

  // SOI
  document.getElementById('soi-tbody').innerHTML = pkg.soi_rows.map((r) => `
    <tr>
      <td><code>${r.investment_id}</code></td>
      <td>${r.company_name}</td>
      <td>${r.fair_value_level}</td>
      <td>${r.currency}</td>
      <td class="num">${fmtUSD(r.usd_cost_basis)}</td>
      <td class="num">${fmtUSD(r.prior_usd_fair_value)}</td>
      <td class="num"><strong>${fmtUSD(r.usd_fair_value)}</strong></td>
      <td class="num">${fmtUSD(r.unrealized_gain_loss_itd)}</td>
      <td class="num">${Number(r.moic).toFixed(2)}x</td>
    </tr>
  `).join('');

  // Waterfall & Fees
  renderWaterfall(pkg.waterfall);
  document.getElementById('fees-tbody').innerHTML = pkg.fee_schedule.map((f) => `
    <tr>
      <td><strong>${f.partner_id}</strong> ${f.partner_name}</td>
      <td>${f.fee_base_type}</td>
      <td class="num">${fmtUSD(f.fee_base_amount)}</td>
      <td class="num">${(Number(f.annual_rate) * 100).toFixed(2)}%</td>
      <td class="num">${fmtUSD(f.gross_fee)}</td>
      <td class="num">${fmtUSD(f.monitoring_fee_offset)}</td>
      <td class="num"><strong>${fmtUSD(f.net_fee_charged)}</strong></td>
      <td>${f.side_letter_applied ? '<span class="badge badge-info">Discounted</span>' : 'Standard'}</td>
    </tr>
  `).join('');

  // Notices
  document.getElementById('notices-tbody').innerHTML = pkg.extracted_notices.map((n) => `
    <tr>
      <td><code>${n.source_file}</code></td>
      <td>${n.notice_type}</td>
      <td>${n.event_id}</td>
      <td class="num">${fmtUSD(n.stated_total)}</td>
      <td class="num">${fmtUSD(n.extracted_sum)}</td>
      <td class="num">${fmtUSD(n.cross_foot_diff)}</td>
      <td><span class="badge ${badgeClass(n.control_status)}">${n.control_status}</span></td>
      <td>${n.notes}</td>
    </tr>
  `).join('');
}

function renderWaterfall(wf) {
  document.getElementById('waterfall-kpis').innerHTML = [
    { label: 'Total Distributable', value: fmtM(wf.total_distributable_proceeds), sub: `${wf.nav_multiplier}x NAV Stress` },
    { label: 'Total to LPs', value: fmtM(wf.total_to_lps), sub: 'ROC + 8% Pref + 80% Split' },
    { label: 'HLBV Accrued Carry', value: fmtM(wf.hlbv_accrued_carry_itd), sub: 'Tier 3 Catch-Up + Tier 4 20%' },
    { label: 'American Clawback Risk', value: fmtUSD(wf.potential_clawback_exposure), sub: 'Deal-by-deal vs Whole-Fund' },
  ].map((k) => `<div class="kpi-card"><div class="kpi-label">${k.label}</div><div class="kpi-value">${k.value}</div><div class="kpi-sub">${k.sub}</div></div>`).join('');

  renderBarSVG('waterfall-chart', wf.tiers.map((t, i) => ({
    label: `Tier ${t.tier_number}: ${t.tier_name.split(':')[1]?.trim() || t.tier_name}`,
    value: Number(t.total_tier_amount),
    color: ['#334155', '#0369a1', '#b45309', '#0f2537'][i % 4],
  })));

  document.getElementById('waterfall-tbody').innerHTML = wf.tiers.map((t) => `
    <tr>
      <td><strong>Tier ${t.tier_number}</strong></td>
      <td>${t.tier_name}</td>
      <td class="num">${fmtUSD(t.total_tier_amount)}</td>
      <td class="num">${fmtUSD(t.lp_amount)}</td>
      <td class="num">${fmtUSD(t.gp_amount)}</td>
      <td>${t.notes}</td>
    </tr>
  `).join('');
}

window.openBreakDrawer = (breakId) => {
  const brk = closeData.recon_breaks.find((b) => b.break_id === breakId);
  const analysis = closeData.break_analyses.find((a) => a.break_id === breakId);
  if (!brk || !analysis) return;

  const drawer = document.getElementById('break-drawer');
  drawer.style.display = 'block';
  document.getElementById('drawer-title').textContent = `${brk.break_id} — ${brk.counterparty_id} (${fmtUSD(brk.variance)})`;
  const st = document.getElementById('drawer-status');
  st.textContent = brk.signoff_status;
  st.className = `badge ${badgeClass(brk.signoff_status)}`;

  const ajeHtml = analysis.proposed_aje ? `
    <h3 style="font-size:13px;margin:10px 0 6px;">Proposed Balanced AJE (${analysis.proposed_aje.aje_id})</h3>
    <table>
      <thead><tr><th>Account</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
      <tbody>
        ${analysis.proposed_aje.lines.map((l) => `<tr><td>${l.account}</td><td class="num">${fmtUSD(l.debit)}</td><td class="num">${fmtUSD(l.credit)}</td></tr>`).join('')}
        <tr><td><strong>Total (Balanced=${analysis.proposed_aje.is_balanced})</strong></td><td class="num"><strong>${fmtUSD(analysis.proposed_aje.total_debits)}</strong></td><td class="num"><strong>${fmtUSD(analysis.proposed_aje.total_credits)}</strong></td></tr>
      </tbody>
    </table>
  ` : '<p class="muted" style="margin-top:8px;">No AJE required (Timing / Custodian Valuation refresh).</p>';

  document.getElementById('drawer-body').innerHTML = `
    <div class="drawer-grid">
      <div>
        <p><strong>AI Root Cause:</strong> ${analysis.root_cause}</p>
        ${ajeHtml}
        <div class="signoff-bar">
          ${brk.classification === 'TIMING'
            ? `<button class="btn btn-primary btn-sm" onclick="submitSignoff('${brk.break_id}','MARK_TIMING_CLEARED')">Mark Timing Cleared</button>`
            : `<button class="btn btn-primary btn-sm" onclick="submitSignoff('${brk.break_id}','APPROVE_AJE')">Approve AJE &amp; Clear</button>`}
          <button class="btn btn-danger btn-sm" onclick="submitSignoff('${brk.break_id}','ESCALATE')">Escalate</button>
          <button class="btn btn-sm" onclick="submitSignoff('${brk.break_id}','RESET')">Reset</button>
        </div>
      </div>
      <div>
        <p><strong>Drafted Query Email:</strong></p>
        <pre class="email-pre">${analysis.draft_query_email}</pre>
      </div>
    </div>
  `;
  drawer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
};

window.submitSignoff = async (breakId, action) => {
  const res = await fetch(`/api/breaks/${breakId}/signoff`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, reviewer: 'Ratin Sharma (Senior Fund Controller)', note: `UI sign-off: ${action}` }),
  });
  const pkg = await res.json();
  renderClose(pkg);
  openBreakDrawer(breakId);
  loadAuditLog();
};

document.getElementById('btn-run-close').addEventListener('click', async () => {
  const res = await fetch('/api/close/run', { method: 'POST' });
  renderClose(await res.json());
  loadAuditLog();
});

document.getElementById('nav-stress-slider').addEventListener('input', async (e) => {
  const m = Number(e.target.value).toFixed(2);
  document.getElementById('stress-label').textContent = `${m}x ${m === '1.00' ? '(Base)' : 'Stress'}`;
  const res = await fetch(`/api/waterfall/stress?nav_multiplier=${m}`);
  renderWaterfall(await res.json());
});

document.getElementById('btn-test-hallucination').addEventListener('click', async () => {
  const res = await fetch('/api/ai/test-hallucination', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const data = await res.json();
  document.getElementById('hallucination-result').textContent = JSON.stringify(data.grounding_result, null, 2);
});

async function loadEvals() {
  const res = await fetch('/api/evals');
  const rep = await res.json();
  document.getElementById('eval-summary').innerHTML = [
    { label: 'Total Eval Cases', value: rep.total, sub: '5 Adversarial Dimensions' },
    { label: 'Passed', value: rep.passed, sub: `${rep.pass_rate_pct}% Pass Rate` },
    { label: 'Failed', value: rep.failed, sub: 'Zero-tolerance gate' },
  ].map((k) => `<div class="kpi-card"><div class="kpi-label">${k.label}</div><div class="kpi-value">${k.value}</div><div class="kpi-sub">${k.sub}</div></div>`).join('');

  document.getElementById('evals-tbody').innerHTML = rep.cases.map((c) => `
    <tr>
      <td><code>${c.id}</code></td>
      <td>${c.category}</td>
      <td>${c.name}</td>
      <td>${c.detail}</td>
      <td><span class="badge ${c.passed ? 'badge-pass' : 'badge-fail'}">${c.passed ? 'PASS' : 'FAIL'}</span></td>
    </tr>
  `).join('');
}

document.getElementById('btn-run-evals').addEventListener('click', async () => {
  await fetch('/api/evals/run', { method: 'POST' });
  await loadEvals();
});

async function loadAuditLog() {
  const res = await fetch('/api/audit-log');
  const logs = await res.json();
  document.getElementById('audit-tbody').innerHTML = logs.slice(0, 15).map((l) => `
    <tr>
      <td><code>${l.timestamp_utc.slice(0, 19)}Z</code></td>
      <td>${l.event_type}</td>
      <td>${l.actor}</td>
      <td>${l.details}</td>
      <td><code>${Object.entries(l.artifact_hashes || {}).map(([k, v]) => `${k}:${v.slice(0, 10)}`).join(' | ')}</code></td>
    </tr>
  `).join('');
}

(async function init() {
  const res = await fetch('/api/close');
  renderClose(await res.json());
  loadEvals();
  loadAuditLog();
})();
