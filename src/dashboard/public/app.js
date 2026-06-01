const PRODUCT_COLORS_LIGHT = {
  claude: '#d97706',
  codex: '#0d9488',
  qwen: '#7c3aed',
  cursor: '#0284c7',
  openclaw: '#e11d48',
  harmes: '#5b5bd6',
};
const PRODUCT_COLORS_DARK = {
  claude: '#fbbf24',
  codex: '#2dd4bf',
  qwen: '#a78bfa',
  cursor: '#38bdf8',
  openclaw: '#fb7185',
  harmes: '#818cf8',
};

function getProductColors() {
  return isDark() ? PRODUCT_COLORS_DARK : PRODUCT_COLORS_LIGHT;
}

function isDark() {
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

function toggleTheme() {
  const html = document.documentElement;
  const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-theme', next);
  localStorage.setItem('agent-tracing-theme', next);
  loadAll(); // re-render charts with correct colors
}

// Initialize theme from localStorage or system preference
(function initTheme() {
  const saved = localStorage.getItem('agent-tracing-theme');
  if (saved) {
    document.documentElement.setAttribute('data-theme', saved);
  } else if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
})();

let tokensChart, costChart, toolsChart, modelsChart;
let heatmapYear = new Date().getFullYear();

document.getElementById('period-select').addEventListener('change', () => loadAll());
document.getElementById('year-prev').addEventListener('click', () => { heatmapYear--; loadHeatmap(); });
document.getElementById('year-next').addEventListener('click', () => { heatmapYear++; loadHeatmap(); });
window.addEventListener('load', () => loadAll());

async function loadAll() {
  const period = document.getElementById('period-select').value;
  await Promise.all([
    loadOverview(period),
    loadToday(),
    loadHeatmap(),
    loadTokensChart(period),
    loadCostChart(period),
    loadModels(period),
    loadSessions(),
  ]);
}

async function loadOverview(period) {
  const res = await fetch(`/api/stats/overview?period=${period}`);
  const data = await res.json();
  const { totals, topTools } = data;

  document.getElementById('stats-cards').innerHTML = `
    <div class="stat-card">
      <div class="label">Sessions</div>
      <div class="value">${totals.sessions.toLocaleString()}</div>
    </div>
    <div class="stat-card">
      <div class="label">Turns</div>
      <div class="value">${totals.turns.toLocaleString()}</div>
      <div class="sub">${totals.promptChars.toLocaleString()} chars</div>
    </div>
    <div class="stat-card">
      <div class="label">Tokens</div>
      <div class="value">${((totals.inputTokens + totals.outputTokens) / 1e6).toFixed(1)}M</div>
      <div class="sub">${(totals.inputTokens / 1e6).toFixed(2)}M in · ${(totals.outputTokens / 1e6).toFixed(2)}M out</div>
    </div>
    <div class="stat-card">
      <div class="label">Cost</div>
      <div class="value" style="color: #4ade80">$${totals.cost.toFixed(2)}</div>
    </div>
    <div class="stat-card">
      <div class="label">Duration</div>
      <div class="value">${formatDuration(totals.duration)}</div>
    </div>
    <div class="stat-card">
      <div class="label">Top Tool</div>
      <div class="value" style="font-size: 1.125rem">${topTools[0]?.tool_name ?? '—'}</div>
      <div class="sub">${topTools[0] ? topTools[0].count + ' calls' : ''}</div>
    </div>
  `;

  // Update tools chart
  if (topTools.length > 0) {
    renderToolsChart(topTools);
  }
}

async function loadTokensChart(period) {
  const res = await fetch(`/api/tokens/timeseries?period=${period}`);
  const { data } = await res.json();

  const byDate = {};
  for (const row of data) {
    if (!byDate[row.date]) byDate[row.date] = {};
    if (!byDate[row.date][row.product]) byDate[row.date][row.product] = 0;
    byDate[row.date][row.product] += row.input_tokens + row.output_tokens;
  }

  const dates = Object.keys(byDate).sort();
  const products = [...new Set(data.map(d => d.product))];

  const datasets = products.map(p => ({
    label: p,
    data: dates.map(d => (byDate[d]?.[p] ?? 0) / 1000),
    borderColor: getProductColors()[p] ?? '#888',
    backgroundColor: (getProductColors()[p] ?? '#888') + '20',
    fill: true,
    tension: 0.3,
  }));

  if (tokensChart) tokensChart.destroy();
  tokensChart = new Chart(document.getElementById('tokens-chart'), {
    type: 'line',
    data: { labels: dates.map(d => d.slice(5)), datasets },
    options: chartOptions('Tokens (K)'),
  });
}

async function loadCostChart(period) {
  const res = await fetch(`/api/tokens/cost?period=${period}`);
  const data = await res.json();

  const byDate = {};
  for (const row of data) {
    if (!byDate[row.date]) byDate[row.date] = {};
    if (!byDate[row.date][row.product]) byDate[row.date][row.product] = 0;
    byDate[row.date][row.product] += row.cost;
  }

  const dates = Object.keys(byDate).sort();
  const products = [...new Set(data.map(d => d.product))];

  const datasets = products.map(p => ({
    label: p,
    data: dates.map(d => byDate[d]?.[p] ?? 0),
    backgroundColor: getProductColors()[p] ?? '#888',
    borderRadius: 3,
  }));

  if (costChart) costChart.destroy();
  costChart = new Chart(document.getElementById('cost-chart'), {
    type: 'bar',
    data: { labels: dates.map(d => d.slice(5)), datasets },
    options: { ...chartOptions('Cost ($)'), plugins: { ...chartOptions('').plugins, legend: { display: true } } },
  });
}

function renderToolsChart(tools) {
  const colors = getProductColors();
  const labels = tools.map(t => `${t.tool_name}`);
  const counts = tools.map(t => t.count);
  const barColors = tools.map(t => colors[t.product] ?? '#888');
  const agents = tools.map(t => t.product);

  if (toolsChart) toolsChart.destroy();
  toolsChart = new Chart(document.getElementById('tools-chart'), {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        data: counts,
        backgroundColor: barColors,
        borderRadius: 4,
      }],
    },
    options: {
      ...chartOptions('Calls'),
      indexAxis: 'y',
      plugins: {
        legend: { display: false },
        tooltip: {
          ...chartOptions('').plugins.tooltip,
          callbacks: {
            label: (ctx) => `${agents[ctx.dataIndex]} · ${ctx.parsed.x} calls`,
          },
        },
      },
    },
  });
}

async function loadModels(period) {
  const res = await fetch(`/api/stats/models?period=${period}`);
  const data = await res.json();

  if (data.length === 0) return;

  const labels = data.map(d => d.model.replace(/^claude-/, ''));
  const tokens = data.map(d => d.total_tokens);
  const colors = data.map((_, i) => `hsl(${(i * 60 + 30) % 360}, 55%, 50%)`);

  if (modelsChart) modelsChart.destroy();
  modelsChart = new Chart(document.getElementById('models-chart'), {
    type: 'doughnut',
    data: { labels, datasets: [{ data: tokens, backgroundColor: colors }] },
    options: {
      responsive: true,
      plugins: {
        legend: { position: 'right', labels: { color: isDark() ? '#a8a29e' : '#5c5650', font: { size: 10, family: 'DM Sans', weight: '500' }, boxWidth: 10, padding: 12 } },
        tooltip: chartOptions('').plugins.tooltip,
      },
    },
  });
}

async function loadSessions() {
  const res = await fetch('/api/sessions?limit=20');
  const sessions = await res.json();

  const tbody = document.querySelector('#sessions-table tbody');
  tbody.innerHTML = sessions.map(s => `
    <tr>
      <td><span class="product-badge ${s.product}">${s.product}</span></td>
      <td>${s.model?.replace(/^claude-/, '') ?? '—'}</td>
      <td>${new Date(s.started_at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
      <td>${s.turns}</td>
      <td>${s.total_input_tokens.toLocaleString()}</td>
      <td>${s.total_output_tokens.toLocaleString()}</td>
      <td>$${s.estimated_cost_usd.toFixed(2)}</td>
      <td>${s.duration_seconds ? formatDuration(s.duration_seconds) : '—'}</td>
    </tr>
  `).join('');
}

async function loadToday() {
  const res = await fetch('/api/stats/today');
  const { summary, sessions } = await res.json();

  const s = summary;
  const totalTokens = (s.total_input_tokens || 0) + (s.total_output_tokens || 0);
  document.getElementById('today-summary').innerHTML = `
    <div class="today-stat">
      <div class="ts-label">Sessions</div>
      <div class="ts-value">${(s.session_count || 0).toLocaleString()}</div>
    </div>
    <div class="today-stat">
      <div class="ts-label">Turns</div>
      <div class="ts-value">${(s.turns || 0).toLocaleString()}</div>
    </div>
    <div class="today-stat">
      <div class="ts-label">Prompt Chars</div>
      <div class="ts-value">${(s.total_prompt_chars || 0).toLocaleString()}</div>
    </div>
    <div class="today-stat">
      <div class="ts-label">Total Tokens</div>
      <div class="ts-value">${totalTokens > 1e6 ? (totalTokens / 1e6).toFixed(2) + 'M' : totalTokens.toLocaleString()}</div>
    </div>
    <div class="today-stat">
      <div class="ts-label">Input</div>
      <div class="ts-value">${((s.total_input_tokens || 0) / 1e3).toFixed(0)}K</div>
    </div>
    <div class="today-stat">
      <div class="ts-label">Output</div>
      <div class="ts-value">${((s.total_output_tokens || 0) / 1e3).toFixed(0)}K</div>
    </div>
    <div class="today-stat">
      <div class="ts-label">Cost</div>
      <div class="ts-value" style="color: var(--accent-primary)">$${(s.estimated_cost_usd || 0).toFixed(2)}</div>
    </div>
  `;

  document.getElementById('today-sessions').innerHTML = sessions.length === 0
    ? '<div style="color: var(--text-low); font-size: 0.75rem; padding: 1rem 0;">No sessions today</div>'
    : sessions.map(sess => {
        const model = sess.model?.replace(/^claude-/, '') ?? 'unknown';
        const time = new Date(sess.started_at).toLocaleString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const dur = sess.duration_seconds ? formatDuration(sess.duration_seconds) : '—';
        const turns = sess.turns || 0;
        const pChars = sess.total_prompt_chars || 0;
        const inTk = sess.total_input_tokens || 0;
        const outTk = sess.total_output_tokens || 0;
        const cacheR = sess.total_cache_read_tokens || 0;
        const cacheW = sess.total_cache_write_tokens || 0;
        return `
          <div class="today-session-row">
            <span class="product-badge ${sess.product}">${sess.product}</span>
            <div class="today-session-meta">
              <span class="today-session-model">${model}</span>
              <span class="today-session-time">${time} · ${dur} · ${turns} turns · ${pChars.toLocaleString()} chars</span>
            </div>
            <div class="today-session-tokens">
              <div class="today-token-pill">
                <span class="tp-label">In</span>
                <span class="tp-value">${inTk > 1e6 ? (inTk/1e6).toFixed(1)+'M' : (inTk/1e3).toFixed(0)+'K'}</span>
              </div>
              <div class="today-token-pill">
                <span class="tp-label">Out</span>
                <span class="tp-value highlight">${outTk > 1e6 ? (outTk/1e6).toFixed(1)+'M' : (outTk/1e3).toFixed(0)+'K'}</span>
              </div>
              <div class="today-token-pill">
                <span class="tp-label">Cache</span>
                <span class="tp-value">${cacheR > 1e6 ? (cacheR/1e6).toFixed(1)+'M' : (cacheR/1e3).toFixed(0)+'K'}</span>
              </div>
              <div class="today-token-pill">
                <span class="tp-label">Cost</span>
                <span class="tp-value">$${(sess.estimated_cost_usd || 0).toFixed(2)}</span>
              </div>
            </div>
          </div>`;
      }).join('');
}

function toggleToday() {
  const content = document.getElementById('today-content');
  const btn = document.getElementById('today-toggle');
  content.classList.toggle('collapsed');
  btn.style.transform = content.classList.contains('collapsed') ? 'rotate(-90deg)' : '';
}

async function syncData() {
  const btn = document.getElementById('sync-btn');
  btn.textContent = 'Syncing...';
  btn.disabled = true;
  try {
    await fetch('/api/sync', { method: 'POST' });
    await loadAll();
  } finally {
    btn.textContent = 'Sync';
    btn.disabled = false;
  }
}

// ── Calendar Heatmap (GitHub-style, SVG) ──

function getHeatmapColors() {
  return isDark()
    ? ['#1a1918', '#0a3320', '#166534', '#16a34a', '#4ade80']
    : ['#f4f2ef', '#d1fae5', '#6ee7b7', '#10b981', '#047857'];
}
const MONTH_LABELS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const DAY_LABELS = ['', 'Mon', '', 'Wed', '', 'Fri', ''];
const CELL = 13, GAP = 3, SIZE = CELL + GAP;

async function loadHeatmap() {
  document.getElementById('heatmap-year').textContent = heatmapYear;

  const res = await fetch(`/api/tokens/calendar?year=${heatmapYear}`);
  const { dailyTotals, monthlyAvgs } = await res.json();

  // Build lookup: date -> tokens
  const tokenMap = {};
  for (const d of dailyTotals) tokenMap[d.date] = d.total_tokens;

  // Build lookup: month -> avg
  const avgMap = {};
  for (const m of monthlyAvgs) avgMap[m.month] = m.avg_tokens;

  // Build per-month thresholds (5 levels based on that month's daily average)
  // Level boundaries: [0, avg*0.25, avg*0.5, avg*1.0, avg*1.5]
  function getLevel(date, tokens) {
    if (!tokens || tokens === 0) return 0;
    const month = date.slice(0, 7); // "YYYY-MM"
    const avg = avgMap[month];
    if (!avg || avg === 0) return 1;
    const ratio = tokens / avg;
    if (ratio < 0.25) return 1;
    if (ratio < 0.5)  return 2;
    if (ratio < 1.0)  return 3;
    return 4;
  }

  // Generate all dates for the year
  const jan1 = new Date(heatmapYear, 0, 1);
  const dec31 = new Date(heatmapYear, 11, 31);
  const startDow = jan1.getDay(); // 0=Sun

  // Total weeks needed
  const totalDays = Math.floor((dec31 - jan1) / 86400000) + 1;
  const totalWeeks = Math.ceil((totalDays + startDow) / 7);

  // SVG dimensions
  const labelW = 32;
  const svgW = labelW + totalWeeks * SIZE + 10;
  const headerH = 20;
  const svgH = headerH + 7 * SIZE + 4;

  // Build day cells
  let cells = '';
  const cellData = []; // for tooltip binding
  let currentDate = new Date(jan1);
  currentDate.setDate(currentDate.getDate() - startDow); // align to week start (Sunday)

  for (let week = 0; week < totalWeeks; week++) {
    for (let dow = 0; dow < 7; dow++) {
      const y = currentDate.getFullYear();
      const m = String(currentDate.getMonth() + 1).padStart(2, '0');
      const d = String(currentDate.getDate()).padStart(2, '0');
      const dateStr = `${y}-${m}-${d}`;
      const inYear = y === heatmapYear;
      const tokens = inYear ? (tokenMap[dateStr] || 0) : -1;
      const level = inYear ? getLevel(dateStr, tokens) : -1;
      const x = labelW + week * SIZE;
      const cy = headerH + dow * SIZE;
      const fill = level < 0 ? 'transparent' : getHeatmapColors()[level];
      const idx = cellData.length;
      cells += `<rect data-idx="${idx}" x="${x}" y="${cy}" width="${CELL}" height="${CELL}" rx="2" fill="${fill}" class="hm-cell"/>`;
      cellData.push({ date: dateStr, tokens, inYear });
      currentDate.setDate(currentDate.getDate() + 1);
    }
  }

  // Month labels along top
  let monthLabels = '';
  for (let m = 0; m < 12; m++) {
    const firstOfMonth = new Date(heatmapYear, m, 1);
    const daysSinceStart = Math.floor((firstOfMonth - jan1) / 86400000);
    const weekIdx = Math.floor((daysSinceStart + startDow) / 7);
    const x = labelW + weekIdx * SIZE;
    monthLabels += `<text x="${x}" y="12" fill="${isDark() ? '#6b6560' : '#9c9590'}" font-size="10">${MONTH_LABELS[m]}</text>`;
  }

  // Day-of-week labels
  let dowLabels = '';
  for (let i = 0; i < 7; i++) {
    if (DAY_LABELS[i]) {
      dowLabels += `<text x="0" y="${headerH + i * SIZE + CELL - 2}" fill="${isDark() ? '#6b6560' : '#9c9590'}" font-size="10">${DAY_LABELS[i]}</text>`;
    }
  }

  const svg = `<svg width="${svgW}" height="${svgH}" xmlns="http://www.w3.org/2000/svg">
    ${monthLabels}${dowLabels}${cells}
  </svg>`;

  const container = document.getElementById('heatmap-container');
  // Replace container entirely to clear old event listeners
  const newContainer = container.cloneNode(false);
  container.parentNode.replaceChild(newContainer, container);
  newContainer.id = 'heatmap-container';
  newContainer.innerHTML = svg;

  // Tooltip
  let tooltip = document.querySelector('.hm-tooltip');
  if (!tooltip) {
    tooltip = document.createElement('div');
    tooltip.className = 'hm-tooltip';
    tooltip.style.display = 'none';
    document.body.appendChild(tooltip);
  }

  newContainer.addEventListener('mouseover', (e) => {
    const rect = e.target.closest('.hm-cell');
    if (!rect) return;
    const info = cellData[parseInt(rect.dataset.idx)];
    if (!info || !info.inYear) return;
    const tkStr = info.tokens > 0 ? info.tokens.toLocaleString() : '0';
    tooltip.innerHTML = `<span class="tt-date">${info.date}</span>  <span class="tt-val">${tkStr} tokens</span>`;
    tooltip.style.display = 'block';
    const box = rect.getBoundingClientRect();
    tooltip.style.left = (box.left + box.width / 2 - tooltip.offsetWidth / 2) + 'px';
    tooltip.style.top = (box.top - tooltip.offsetHeight - 6) + 'px';
  });
  newContainer.addEventListener('mouseout', (e) => {
    if (e.target.closest('.hm-cell')) tooltip.style.display = 'none';
  });

  // Legend
  const legend = document.getElementById('heatmap-legend');
  legend.innerHTML = '<span>Less</span>' +
    getHeatmapColors().map(c => `<span class="swatch" style="background:${c}"></span>`).join('') +
    '<span>More</span>';
}

function formatDuration(seconds) {
  if (!seconds) return '—';
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

function chartOptions(yLabel) {
  const dark = isDark();
  const gridColor = dark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)';
  const tickColor = dark ? '#6b6560' : '#9c9590';
  const legendColor = dark ? '#a8a29e' : '#5c5650';
  const tooltipBg = dark ? '#2c2b29' : '#1a1714';
  const tooltipBorder = dark ? '#3d3b38' : '#2e2a26';
  const tooltipTitle = dark ? '#eeece9' : '#faf9f7';
  const tooltipBody = dark ? '#a8a29e' : '#d9d5ce';

  return {
    responsive: true,
    interaction: { intersect: false, mode: 'index' },
    scales: {
      x: {
        grid: { color: gridColor, lineWidth: 0.5 },
        ticks: { color: tickColor, font: { size: 10, family: 'IBM Plex Mono' } },
        border: { display: false },
      },
      y: {
        grid: { color: gridColor, lineWidth: 0.5 },
        ticks: { color: tickColor, font: { size: 10, family: 'IBM Plex Mono' } },
        border: { display: false },
        title: { display: !!yLabel, text: yLabel, color: tickColor, font: { size: 10, family: 'IBM Plex Mono' } },
      },
    },
    plugins: {
      legend: { labels: { color: legendColor, font: { size: 10, family: 'DM Sans', weight: '500' }, boxWidth: 10, padding: 14 } },
      tooltip: {
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        titleColor: tooltipTitle,
        bodyColor: tooltipBody,
        titleFont: { family: 'DM Sans', weight: '700', size: 12 },
        bodyFont: { family: 'IBM Plex Mono', size: 11 },
        padding: 10,
        cornerRadius: 6,
        displayColors: true,
        boxPadding: 4,
      },
    },
  };
}
