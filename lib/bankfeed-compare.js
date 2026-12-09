'use strict';

// Pure summary for the side-by-side comparison. Output is counts, percentages
// and dates only; no names, descriptions, amounts or identifiers.

const DAY_MS = 86_400_000;

function pct(part, whole) {
  return whole ? Math.round((part / whole) * 1000) / 10 : null;
}

function summarise({ accounts = [], transactions = [], latenciesMs = [], errors = [], now = new Date(), windowDays = 90 }) {
  const cutoff = new Date(now.getTime() - windowDays * DAY_MS).toISOString().slice(0, 10);
  const recent = transactions.filter((row) => row.post_date && row.post_date >= cutoff);
  const dates = recent.map((row) => row.post_date).sort();
  const asOf = accounts.map((a) => a.balance_as_of).filter(Boolean).map((v) => new Date(v).getTime()).filter(Number.isFinite);
  const sorted = [...latenciesMs].sort((a, b) => a - b);
  return {
    accounts: accounts.length,
    transactions_last_window: recent.length,
    window_days: windowDays,
    date_range: dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null,
    pct_with_merchant: pct(recent.filter((row) => row.merchant).length, recent.length),
    pct_with_category: pct(recent.filter((row) => row.category).length, recent.length),
    balance_freshness_hours: asOf.length ? Math.round((now.getTime() - Math.max(...asOf)) / 36e5 * 10) / 10 : null,
    balances_with_timestamp: accounts.length ? pct(asOf.length, accounts.length) : null,
    requests: latenciesMs.length,
    latency_ms: sorted.length
      ? { median: sorted[Math.floor(sorted.length / 2)], max: sorted[sorted.length - 1] }
      : null,
    errors: errors.length,
    error_kinds: [...new Set(errors)],
  };
}

function formatTable(results) {
  const rows = [
    ['accounts found', (s) => s.accounts],
    ['transactions (last window)', (s) => s.transactions_last_window],
    ['date range', (s) => (s.date_range ? `${s.date_range.from}..${s.date_range.to}` : 'n/a')],
    ['% with merchant', (s) => (s.pct_with_merchant ?? 'n/a')],
    ['% with category', (s) => (s.pct_with_category ?? 'n/a')],
    ['balance freshness (hours)', (s) => (s.balance_freshness_hours ?? 'n/a')],
    ['requests', (s) => s.requests],
    ['latency median/max (ms)', (s) => (s.latency_ms ? `${s.latency_ms.median}/${s.latency_ms.max}` : 'n/a')],
    ['errors', (s) => (s.errors ? `${s.errors} (${s.error_kinds.join(', ')})` : '0')],
  ];
  const ids = Object.keys(results);
  const width = 28;
  const lines = [''.padEnd(width) + ids.map((id) => id.padEnd(30)).join('')];
  for (const [label, get] of rows) {
    lines.push(label.padEnd(width) + ids.map((id) => (results[id].skipped ? 'skipped' : String(get(results[id]))).padEnd(30)).join(''));
  }
  return lines.join('\n');
}

module.exports = { summarise, formatTable };
