'use strict';
// Building blocks for the admin pages: shell, tiles, charts and tables, all
// rendered on the server as plain HTML. The page policy allows no outside code
// and no background requests, so there is no chart library; public/js/admin.js
// only adds hover read-outs and table search. Every value is escaped here.

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}

// HelloMaal lockup, the same drawing as views/partials/v2-logo.ejs.
const LOGO = require('node:fs').readFileSync(require('node:path').join(__dirname, '../views/partials/v2-logo.ejs'), 'utf8')
  .replace(/<%#[\s\S]*?%>/g, '');
const logo = (height = 26) => require('ejs').render(LOGO, { height }).trim();

// Browsers and Cloudflare keep these files for hours, so the address changes
// with the content. A new page can then never run with an old style file.
const asset = (url) => `${url}?v=${require('node:crypto').createHash('sha256')
  .update(require('node:fs').readFileSync(require('node:path').join(__dirname, '../public', url))).digest('hex').slice(0, 12)}`;
const CSS_URL = asset('/css/v2-admin.css');
const JS_URL = asset('/js/admin.js');

const num = (n) => Number(n).toLocaleString('en-AU');
const share = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const plural = (n, one, many = `${one}s`) => `${num(n)} ${Number(n) === 1 ? one : many}`;
const date = (d, options = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  (d ? new Date(d).toLocaleDateString('en-AU', { timeZone: 'Australia/Sydney', ...options }) : '—');
// A 'YYYY-MM-DD' calendar day, already in Sydney time.
const calendarDay = (day, options = { day: 'numeric', month: 'short' }) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-AU', { timeZone: 'UTC', ...options });
function ago(d) {
  if (!d) return '—';
  const s = Math.max(0, Math.floor((Date.now() - new Date(d)) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return date(d);
}

const badge = (label, tone = 'plain') => `<span class="badge ${tone}">${esc(label)}</span>`;
const failed = '<p class="empty">This tracker could not load. The rest of the page is up to date.</p>';

// ─── Shell ─────────────────────────────────────────────────────────────────
const NAV = [
  ['/admin', 'Overview'], ['/admin/members', 'Members'], ['/admin/waitlist', 'Waitlist'],
  ['/admin/membership', 'Membership'], ['/admin/features', 'Features'], ['/admin/ai', 'Ask HelloMaal'],
  ['/admin/feedback', 'Feedback'], ['/admin/health', 'App health'], ['/admin/security', 'Security'],
];
const RANGES = [7, 30, 90];
const range = (value) => (RANGES.includes(Number(value)) ? Number(value) : 30);

function head(title) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · HelloMaal Admin</title>
<link rel="icon" href="/favicon.png"><link rel="stylesheet" href="${CSS_URL}"></head>`;
}

function shell({ path, title, intro = '', days = null, body, who, nonce }) {
  const nav = NAV.map(([href, label]) => `<a href="${href}"${href === path ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const picker = days == null ? '' : `<nav class="range" aria-label="Date range">${RANGES.map((d) =>
    `<a href="${path}?days=${d}"${d === days ? ' aria-current="true"' : ''}>${d} days</a>`).join('')}</nav>`;
  return `${head(title)}<body class="adm">
<a class="skip" href="#main">Skip to content</a>
<header class="side">
  <div class="side-top"><a class="side-logo" href="/admin" aria-label="HelloMaal admin">${logo(26)}</a><span class="side-tag">Admin</span></div>
  <nav class="side-nav" aria-label="Admin sections">${nav}</nav>
  <div class="side-foot">${who ? `<span title="${esc(who)}">${esc(who)}</span>` : ''}<a href="/admin/logout">Sign out</a></div>
</header>
<main class="main" id="main">
  <div class="page-head"><div><h1>${esc(title)}</h1>${intro ? `<p class="note">${intro}</p>` : ''}</div>${picker}</div>
  ${body}
</main>
<script nonce="${esc(nonce)}" src="${JS_URL}"></script></body></html>`;
}

const card = (title, body, { note = '', wide = false } = {}) =>
  `<section class="card${wide ? ' wide' : ''}"><h2>${esc(title)}</h2>${note ? `<p class="note">${esc(note)}</p>` : ''}${body}</section>`;

// ─── Figures ───────────────────────────────────────────────────────────────
// value null means the tracker failed, shown as a dash. `href` makes it a link.
function tile(label, value, { note = '', tone = '', href = '' } = {}) {
  const inner = `<span class="stat-label">${esc(label)}</span><span class="stat-val">${value == null ? '—' : esc(typeof value === 'number' ? num(value) : value)}</span>
    <span class="stat-note ${tone}">${value == null ? 'Could not load' : esc(note)}</span>`;
  return href ? `<a class="stat" href="${href}">${inner}</a>` : `<div class="stat">${inner}</div>`;
}
const tiles = (...list) => `<div class="stats">${list.join('')}</div>`;

// ─── Charts ────────────────────────────────────────────────────────────────
// The fewest clean gridlines that cover the tallest column.
function axis(max) {
  const top = Math.max(1, max);
  const size = 10 ** Math.floor(Math.log10(top));
  const step = [0.25, 0.5, 1, 2, 5, 10].map((k) => k * size).find((s) => Number.isInteger(s) && top / s <= 4) || 1;
  const ticks = [];
  for (let v = 0; v < top + step; v += step) ticks.push(v);
  return ticks;
}

const legend = (series) => `<ul class="legend">${series.map((s) => `<li><i class="${s.tone}"></i>${esc(s.name)}</li>`).join('')}</ul>`;
const asTable = (columns, rows) => `<details class="as-table"><summary>Show as table</summary><div class="table-wrap">${table(columns, rows)}</div></details>`;

// Columns per day, stacked when there is more than one series.
// rows: [{ day, [key]: n }]; series: [{ key, name, tone }], tone c1 | c2 | c3 | bad.
function dayChart(rows, series, label) {
  if (!rows) return failed;
  const total = (row) => series.reduce((sum, s) => sum + row[s.key], 0);
  const sum = rows.reduce((n, row) => n + total(row), 0);
  if (!sum) return '<p class="empty">Nothing in this period yet.</p>';
  const ticks = axis(Math.max(...rows.map(total)));
  const top = ticks[ticks.length - 1];
  const columns = rows.map((row) => {
    const parts = series.map((s) => `${s.tone}|${s.name}|${num(row[s.key])}`).join('\n');
    const stack = series.filter((s) => row[s.key]).map((s) => `<i class="${s.tone}" style="flex:${row[s.key]}"></i>`).reverse().join('');
    return `<div class="col" data-label="${esc(calendarDay(row.day, { weekday: 'short', day: 'numeric', month: 'short' }))}" data-parts="${esc(parts)}">`
      + `${stack ? `<span style="height:${(total(row) / top) * 100}%">${stack}</span>` : ''}</div>`;
  }).join('');
  const marks = [rows[0], rows[Math.floor((rows.length - 1) / 2)], rows[rows.length - 1]].map((r) => `<span>${esc(calendarDay(r.day))}</span>`).join('');
  return `${series.length > 1 ? legend(series) : ''}
  <div class="chart" role="img" tabindex="0" aria-label="${esc(`${label}. ${num(sum)} in total over ${rows.length} days. Use the arrow keys to read each day.`)}">
    <div class="grid">${ticks.map((t) => `<span style="bottom:${(t / top) * 100}%"><b>${num(t)}</b></span>`).join('')}</div>
    <div class="cols">${columns}</div>
  </div><div class="x-axis">${marks}</div>
  ${asTable(['Day', ...series.map((s) => s.name)], rows.map((r) => [esc(calendarDay(r.day)), ...series.map((s) => num(r[s.key]))]).reverse())}`;
}

// One row per name: bar, count and share of `whole`.
function barList(rows, { whole = null, unit = 'members' } = {}) {
  if (!rows) return failed;
  if (!rows.length) return '<p class="empty">Nothing here yet.</p>';
  const top = whole || Math.max(1, ...rows.map((r) => r.n || 0));
  return `<ul class="bars">${rows.map((r) => `<li><span class="bar-name">${esc(r.label)}</span>
    <span class="bar-track"><i style="width:${r.n ? Math.max(1, (r.n / top) * 100) : 0}%"></i></span>
    <span class="bar-n">${r.n == null ? '—' : num(r.n)}${whole && r.n != null ? `<small>${share(r.n, whole)}%</small>` : `<small class="sr">${esc(unit)}</small>`}</span></li>`).join('')}</ul>`;
}

// One whole split into parts. parts: [{ name, n, tone }].
function splitBar(parts) {
  const whole = parts.reduce((n, p) => n + p.n, 0);
  if (!whole) return '<p class="empty">Nothing here yet.</p>';
  return `<div class="split" role="img" aria-label="${esc(parts.map((p) => `${p.name} ${p.n}`).join(', '))}">${parts.filter((p) => p.n)
    .map((p) => `<i class="${p.tone}" style="flex:${p.n}" title="${esc(`${p.name}: ${num(p.n)} (${share(p.n, whole)}%)`)}"></i>`).join('')}</div>
  <ul class="legend rows">${parts.map((p) => `<li><i class="${p.tone}"></i><span>${esc(p.name)}</span><b>${num(p.n)}</b><small>${share(p.n, whole)}%</small></li>`).join('')}</ul>`;
}

// Cells are HTML: the caller escapes them.
function table(columns, rows, { empty = 'Nothing here yet.', id = '' } = {}) {
  return `<table${id ? ` id="${id}"` : ''}><thead><tr>${columns.map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${rows.length
    ? rows.map((cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${columns.length}" class="muted">${esc(empty)}</td></tr>`}</tbody></table>`;
}
const tableCard = (...args) => `<div class="table-wrap">${table(...args)}</div>`;

const tabs = (path, param, options, current) => `<nav class="bar" aria-label="Filter">${options.map(([key, label]) =>
  `<a class="tab${key === current ? ' on' : ''}" href="${path}?${param}=${encodeURIComponent(key)}"${key === current ? ' aria-current="true"' : ''}>${esc(label)}</a>`).join('')}</nav>`;

module.exports = {
  esc, logo, num, share, plural, date, calendarDay, ago, badge, failed, head, shell, range, NAV,
  card, tile, tiles, axis, dayChart, barList, splitBar, table, tableCard, tabs,
};
