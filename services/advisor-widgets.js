'use strict';
// services/advisor-widgets.js
// Generative UI for Ask Maal (specs/silvia-parity-tier1-2.md, decision 5).
//
// The reasoner may request an inline visual by emitting a fenced directive in
// its reply:
//     ```maal-widget {"source":"networth_composition","title":"..."}```
// and suggest follow-ups with:
//     ```maal-followups ["...","..."]```
//
// The model NEVER supplies chart data — it only names a whitelisted `source`.
// The server computes the data from the user's real financial data here, so
// figures can't be fabricated and a saved widget stays LIVE (its source is
// re-run from the DB when the dashboard loads). Each source also carries an
// INTERNAL citation label (we cite the user's own app data, never web/RAG).

const { isoDate } = require('../lib/invest-holdings');
const { moneyInAndOut, calculateCashRunway } = require('../lib/spending-cashflow');
const { sydneyDay } = require('../lib/renewal-reminder');
const { netWorthParts } = require('../lib/advisor-snapshot');

// Charts that open with a headline carry { figure, sub } and always the same
// numbers as a table ({ columns, rows }), so they can be read either way.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDay = (iso) => { const [, m, d] = String(iso).split('-').map(Number); return d + ' ' + MONTHS[m - 1]; };
const monthOnly = (name) => String(name).split(' ')[0];
const MAX_SHARES = 6;
const MAX_BILLS = 8;
const RUNWAY_MONTHS = 24;
const clip = (v, fallback) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 60) || fallback;

const aud = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('en-AU');

// Whitelist of widget sources. Each compute(ctx) returns a chart-ready spec
// { type, data } from ctx (already assembled by the caller). `cite` is the
// internal source shown as a citation pill.
const WIDGET_SOURCES = {
  networth_composition: {
    type: 'donut',
    defaultTitle: 'Net worth composition',
    cite: 'Your portfolio',
    compute(ctx) {
      // The ring is what the member owns; the middle is net worth, as on Home,
      // so what they owe is listed under it.
      const { netWorth, assets, debts } = netWorthParts(ctx.profile);
      const segments = assets.filter((s) => s.value > 0);
      const owed = [...debts, ...assets.filter((s) => s.value < 0).map((s) => ({ ...s, value: -s.value }))];
      const owned = segments.reduce((s, x) => s + x.value, 0);
      return {
        type: 'donut',
        data: {
          total: netWorth,
          totalLabel: (netWorth < 0 ? '−' : '') + aud(Math.abs(netWorth)),
          totalName: 'net worth',
          segments: segments.map((s) => ({ label: s.label, value: s.value, valueLabel: aud(s.value), pct: Math.round((s.value / owned) * 1000) / 10 })),
          owed: owed.map((s) => ({ label: s.label, value: s.value, valueLabel: '−' + aud(s.value) })),
        },
      };
    },
  },

  net_worth_trend: {
    type: 'line',
    defaultTitle: 'Net worth over time',
    cite: 'Your net worth history',
    compute(ctx) {
      const snaps = (ctx.snapshots || []).filter((s) => s && s.net_worth != null);
      return {
        type: 'line',
        data: {
          points: snaps.map((s) => Number(s.net_worth) || 0),
          labels: snaps.map((s) => isoDate(s.snap_date) || ''),
          format: 'currency',
        },
      };
    },
  },

  cashflow_summary: {
    type: 'stat-cards',
    defaultTitle: 'Cashflow (last 30 days)',
    cite: 'Your transactions',
    compute(ctx) {
      const { inflow, outflow } = moneyInAndOut(ctx.transactions);
      return {
        type: 'stat-cards',
        data: {
          cards: [
            { label: 'Money in', value: aud(inflow) },
            { label: 'Money out', value: aud(outflow) },
            { label: 'Net', value: (inflow - outflow >= 0 ? '+' : '−') + aud(Math.abs(inflow - outflow)) },
          ],
        },
      };
    },
  },

  score_breakdown: {
    type: 'table',
    defaultTitle: 'HelloMaal Score breakdown',
    cite: 'Your HelloMaal Score',
    compute(ctx) {
      const maal = ctx.maal || {};
      // Without a single scored part every row would say "Not included yet".
      const pillars = (maal.pillars || []).some((p) => p.score != null) ? maal.pillars : [];
      const rows = pillars.map((p) => ({ Pillar: p.label, Score: p.score == null ? 'Not included yet' : p.score + '/100' }));
      return {
        type: 'table',
        data: {
          columns: ['Pillar', 'Score'],
          rows,
          caption: maal.hasData ? 'Overall ' + maal.score + '/100 (' + maal.band + ')' + (maal.measured < maal.total ? ', from ' + maal.measured + ' of ' + maal.total + ' parts' : '') : undefined,
        },
      };
    },
  },

  goals_summary: {
    type: 'table',
    defaultTitle: 'Your goals',
    cite: 'Your goals',
    compute(ctx) {
      const goals = ctx.goals || [];
      const rows = goals.slice(0, 8).map((g) => {
        const pct = Number(g.target) > 0 ? Math.round((Number(g.current || 0) / Number(g.target)) * 100) : 0;
        return { Goal: g.name, Progress: aud(g.current || 0) + ' / ' + aud(g.target || 0), '%': pct + '%' };
      });
      return { type: 'table', data: { columns: ['Goal', 'Progress', '%'], rows } };
    },
  },

  spending_compare: {
    type: 'compare',
    use: 'spending this month against last month',
    figures: true,
    defaultTitle: 'This month against last month',
    cite: 'Your transactions',
    compute(ctx) {
      const { current, previous, compare } = ctx.spending || {};
      if (!compare || !(current.total > 0) || !(previous.total > 0)) return null;
      const now = monthOnly(current.name);
      const before = monthOnly(previous.name);
      const diff = Math.round(current.total) - Math.round(compare.previousByNow);
      const at = (series, day) => series[Math.min(day, series.length) - 1];
      const days = [...new Set([7, 14, 21, 28].filter((d) => d < compare.day).concat(compare.day))];
      return {
        type: 'compare',
        data: {
          figure: aud(current.total),
          sub: diff === 0 ? 'Same as ' + before + ' by day ' + compare.day
            : aud(Math.abs(diff)) + (diff > 0 ? ' more' : ' less') + ' than ' + before + ' by day ' + compare.day,
          series: [
            { label: now, points: compare.current },
            { label: before, points: compare.previous },
          ],
          note: compare.gap || undefined,
          columns: ['By day', now, before],
          rows: days.map((d) => ({ 'By day': String(d), [now]: aud(at(compare.current, d)), [before]: aud(at(compare.previous, d)) })),
        },
      };
    },
  },

  cash_runway: {
    // Not 'line': iPhone build 12 shows a line's last point in large type, here $0.
    type: 'runway',
    use: 'how long their cash would last with no income',
    defaultTitle: 'How long your cash lasts',
    cite: 'Your cash and spending',
    compute(ctx) {
      const cash = Number(ctx.profile?.cash_savings) || 0;
      const { months, fromTransactions } = calculateCashRunway(ctx.transactions || [], cash, ctx.profile?.monthly_expenses);
      if (!(cash > 0) || !(months > 0)) return null;
      const monthly = cash / months;
      const whole = Math.round(months); // the figure the answer is given
      const [year, month, day] = sydneyDay(ctx.today ? ctx.today.getTime() : Date.now()).split('-').map(Number);
      // A point a month from today, then one on the day the cash runs out.
      const steps = Array.from({ length: Math.min(RUNWAY_MONTHS + 1, Math.ceil(months)) }, (_, i) => i);
      if (months <= RUNWAY_MONTHS) steps.push(months);
      const span = steps.length - 1;
      const points = [];
      const labels = [];
      for (const m of steps) {
        points.push(Math.max(0, Math.round(cash - monthly * m)));
        const whole = Math.floor(m);
        const monthEnd = new Date(Date.UTC(year, month + whole, 0)).getUTCDate();
        labels.push(new Date(Date.UTC(year, month - 1 + whole, Math.min(day, monthEnd) + Math.round((m - whole) * 30))).toISOString().slice(0, 10));
      }
      const step = Math.max(1, Math.ceil(span / 6));
      const monthName = (iso) => MONTHS[Number(iso.slice(5, 7)) - 1] + ' ' + iso.slice(0, 4);
      return {
        type: 'runway',
        data: {
          format: 'currency',
          figure: whole < 1 ? 'Under a month' : 'About ' + whole + (whole === 1 ? ' month' : ' months'),
          sub: aud(cash) + ' at ' + aud(monthly) + ' a month, no income',
          points,
          labels,
          note: fromTransactions ? undefined : 'Uses the monthly spending you typed in.',
          columns: ['Month', 'Cash left'],
          rows: labels.map((l, i) => ({ Month: monthName(l), 'Cash left': aud(points[i]) })).filter((_, i) => i % step === 0 || i === span),
        },
      };
    },
  },

  holdings_share: {
    type: 'bars',
    use: 'how concentrated their investments are',
    figures: true,
    defaultTitle: 'Where your investments sit',
    cite: 'Your investments',
    compute(ctx) {
      // The same rows the answer is given (lib/advisor-snapshot.js holdingLines),
      // with a holding kept in two accounts counted once.
      const by = new Map();
      for (const h of ctx.investments || []) {
        const value = Number(h?.value) || 0;
        if (h?.include_in_net_worth === false || !(value > 0)) continue;
        const name = clip(h.ticker, '') || clip(h.name, 'Investment');
        const key = name.toUpperCase();
        by.set(key, { label: by.get(key)?.label || name, value: (by.get(key)?.value || 0) + value });
      }
      const all = [...by.values()].sort((a, b) => b.value - a.value);
      if (!all.length) return null;
      const total = all.reduce((s, h) => s + h.value, 0);
      const shown = all.slice(0, all.length > MAX_SHARES ? MAX_SHARES - 1 : MAX_SHARES);
      const rest = all.slice(shown.length);
      if (rest.length) shown.push({ label: rest.length + ' more', value: rest.reduce((s, h) => s + h.value, 0) });
      const pct = (v) => Math.round((v / total) * 100);
      return {
        type: 'bars',
        data: {
          figure: pct(all[0].value) + '% in ' + all[0].label,
          sub: aud(total) + ' across ' + all.length + (all.length === 1 ? ' holding' : ' holdings'),
          bars: shown.map((h) => ({ label: h.label, pct: pct(h.value), valueLabel: aud(h.value) })),
          columns: ['Holding', 'Value', 'Share'],
          rows: shown.map((h) => ({ Holding: h.label, Value: aud(h.value), Share: pct(h.value) + '%' })),
        },
      };
    },
  },

  upcoming_bills: {
    type: 'list',
    use: 'bills and subscriptions due soon',
    figures: true,
    defaultTitle: 'Bills in the next 30 days',
    cite: 'Your recurring payments',
    compute(ctx) {
      const { items = [], total = 0, monthly = 0 } = ctx.bills || {};
      if (!items.length) return null;
      const rest = items.slice(MAX_BILLS);
      const list = items.slice(0, MAX_BILLS).map((b) => ({ label: clip(b.merchant, 'Payment'), sub: shortDay(b.date), valueLabel: aud(b.amount) }));
      if (rest.length) list.push({ label: rest.length + ' more', sub: '', valueLabel: aud(rest.reduce((s, b) => s + b.amount, 0)) });
      return {
        type: 'list',
        data: {
          figure: aud(total),
          sub: items.length + (items.length === 1 ? ' regular payment' : ' regular payments') + (aud(monthly) === aud(total) ? '' : ', ' + aud(monthly) + ' in an average month'),
          items: list,
          note: 'Only payments that have repeated so far.',
          columns: ['Payment', 'Due', 'Amount'],
          rows: list.map((b) => ({ Payment: b.label, Due: b.sub, Amount: b.valueLabel })),
        },
      };
    },
  },
};

/** Does this widget need services/advisor-figures.js, or do the everyday reads cover it? */
function needsFigures(source) {
  return isKnownSource(source) && WIDGET_SOURCES[source].figures === true;
}

function isKnownSource(source) {
  return Object.prototype.hasOwnProperty.call(WIDGET_SOURCES, source);
}

// A concise instruction block appended to the advisor system prompt so the
// model knows how to request visuals + follow-ups. Kept short to save tokens.
function widgetInstructions() {
  const sources = Object.entries(WIDGET_SOURCES).map(([name, w]) => name + (w.use ? ' (' + w.use + ')' : '')).join(', ');
  return [
    '',
    'GENERATIVE UI: when a chart or table would help, you MAY embed a request on its own line using a fenced block:',
    '```maal-widget {"source":"<source>","title":"<short title>"}```',
    'Valid sources (you may ONLY use these, and only when the user actually has that data): ' + sources + '.',
    'Do NOT put any numbers or data in the block — the app fills real figures from the user\'s account. Use at most 2 widgets per reply, and still explain the point in words.',
    'When they ask about their own money, open with one short sentence that answers it and puts the main figure in bold. Then at most three short points, each starting with two to four bold words. A chart appears above your words with its main figure in large type, so use the words for what is behind it, not to list the chart again. If their data above has a gap, say so once in a last short line that starts "One thing looks off:". When a chart would add nothing, do not ask for one.',
    'End every answer with 3 short follow-up questions the member is likely to ask next, on their own line:',
    '```maal-followups ["question one","question two"]```',
    'The app shows them as buttons, so write no heading or lead-in for them.',
    'These fenced blocks are stripped from your visible reply, so never rely on them for the actual answer.',
  ].join('\n');
}

const WIDGET_RE = /```maal-widget\s*([\s\S]*?)```/g;
const FOLLOWUPS_RE = /```maal-followups\s*([\s\S]*?)```/g;
// The questions show as buttons, so a heading the model wrote for them ("Follow-up
// questions:") is left with nothing under it once the block is gone (HEL-417). It
// is its own line, or the last words of a paragraph ending in a colon. Only text
// right before the block that names follow-up questions counts.
const HEADING_WORDS = '[^\\n.!?:]{0,60}(?:follow[- ]?ups?\\b|questions? you (?:might|may|could)\\b|(?:next|other|more) questions\\b)[^\\n.!?:]{0,40}';
const FOLLOWUPS_HEADING_RE = new RegExp('(?:(^|\\n)' + HEADING_WORDS + ':?[*_]{0,3}|([.!?]["”’)*]{0,3})[ \\t]+' + HEADING_WORDS + ':[*_]{0,3})\\s*(?=```maal-followups)', 'gi');

// Leftovers at the end of an answer (HEL-426): a stray "<br>", and lines that only
// repeat the questions already shown as buttons. A line with anything else in it,
// such as a closing question of its own, stays, and so does an answer that would
// be left empty.
const plainQuestion = (s) => s.toLowerCase().replace(/[‘’`]/g, "'").replace(/[^a-z0-9$%'.]+/g, ' ').replace(/^ ?\d+\. /, '').replace(/[ .]+$/, '').trim();
function trimBreaks(text) {
  let out = text.trimEnd();
  for (let m; (m = /<br\s{0,3}\/?>$/i.exec(out.slice(-10))); ) out = out.slice(0, -m[0].length).trimEnd();
  return out;
}
function dropLeftovers(text, buttonQuestions) {
  const buttons = new Set(buttonQuestions.map(plainQuestion));
  let kept = trimBreaks(text);
  let cut = false;
  while (kept) {
    const start = kept.lastIndexOf('\n') + 1;
    const line = kept.slice(start);
    const questions = line.split(/(?<=\?[*_"”]{0,3})(?:\s|<br\s{0,3}\/?>)+/i).map(plainQuestion).filter(Boolean);
    const repeated = questions.length > 0 && questions.every((q) => buttons.has(q));
    // A lead-in such as "You might also ask:" has nothing under it once they go.
    const leadIn = cut && line.length <= 80 && /^[^.!?]+:[*_]{0,3}$/.test(line.trim());
    if (!repeated && !leadIn) break;
    cut = true;
    kept = trimBreaks(kept.slice(0, start));
    if (leadIn) break;
  }
  return kept || text;
}

// Parse the model's raw reply: pull out widget requests + follow-ups and strip
// the fenced blocks from the visible text. Returns { text, widgetRequests, followUps }.
function parseDirectives(raw) {
  const text = String(raw || '');
  const widgetRequests = [];
  let m;
  WIDGET_RE.lastIndex = 0;
  while ((m = WIDGET_RE.exec(text)) !== null) {
    try {
      const obj = JSON.parse(m[1].trim());
      if (obj && typeof obj.source === 'string') {
        widgetRequests.push({ source: obj.source, title: typeof obj.title === 'string' ? obj.title.slice(0, 80) : undefined });
      }
    } catch (e) { /* ignore malformed block */ }
  }
  let followUps = [];
  let asked = []; // the same questions before they are cut to button length
  FOLLOWUPS_RE.lastIndex = 0;
  const fm = FOLLOWUPS_RE.exec(text);
  if (fm) {
    try {
      const arr = JSON.parse(fm[1].trim());
      if (Array.isArray(arr)) {
        asked = arr.filter((x) => typeof x === 'string').slice(0, 3);
        followUps = asked.map((x) => x.slice(0, 120));
      }
    } catch (e) { /* ignore */ }
  }
  // Before the headings go, so one written above repeated questions goes too.
  const blockAt = fm ? fm.index : text.length;
  const tidy = dropLeftovers(text.slice(0, blockAt), asked) + '\n\n' + text.slice(blockAt);
  const clean = tidy.replace(WIDGET_RE, '').replace(FOLLOWUPS_HEADING_RE, '$1$2').replace(FOLLOWUPS_RE, '').replace(/\n{3,}/g, '\n\n').trim();
  // Again, for leftovers written after the block.
  return { text: dropLeftovers(clean, asked), widgetRequests, followUps };
}

// Build renderable widgets from validated requests + the data context. Unknown
// sources and empty results are dropped. Returns [{ source, type, title, data }].
function buildWidgets(widgetRequests, ctx) {
  const out = [];
  const seen = new Set();
  for (const req of widgetRequests || []) {
    if (!isKnownSource(req.source) || seen.has(req.source)) continue;
    seen.add(req.source);
    const def = WIDGET_SOURCES[req.source];
    let spec;
    try { spec = def.compute(ctx); } catch (e) { continue; }
    if (!spec || !hasContent(spec)) continue; // don't render an empty chart
    out.push({ source: req.source, type: spec.type, title: req.title || def.defaultTitle, data: spec.data });
    if (out.length >= 2) break;
  }
  return out;
}

function hasContent(spec) {
  const d = spec.data || {};
  if (spec.type === 'donut') return (d.segments || []).length + (d.owed || []).length > 0;
  if (spec.type === 'line' || spec.type === 'runway') return Array.isArray(d.points) && d.points.length >= 2;
  if (spec.type === 'table') return Array.isArray(d.rows) && d.rows.length > 0;
  if (spec.type === 'compare') return (d.series || []).length === 2;
  if (spec.type === 'bars') return (d.bars || []).length > 0;
  if (spec.type === 'list') return (d.items || []).length > 0;
  if (spec.type === 'stat-cards') return Array.isArray(d.cards) && d.cards.length > 0;
  return false;
}

// Render a single saved widget live from its source (used by the dashboard).
// Returns { source, type, title, data } or null if the source is gone/empty.
function renderSaved(source, title, ctx) {
  if (!isKnownSource(source)) return null;
  const def = WIDGET_SOURCES[source];
  let spec;
  try { spec = def.compute(ctx); } catch (e) { return null; }
  if (!spec || !hasContent(spec)) return null;
  return { source, type: spec.type, title: title || def.defaultTitle, data: spec.data };
}

// Internal citations for a reply: the user's own app data the answer drew on.
// Derived from the widgets used + whether a Vault document grounded the answer.
// We deliberately do NOT cite external sources (web / RAG knowledge base).
function internalCitations(widgets, extra) {
  const cites = [];
  const seen = new Set();
  for (const w of widgets || []) {
    // Calculator figure cards carry their own source (the FY constants set).
    const label = (WIDGET_SOURCES[w.source] && WIDGET_SOURCES[w.source].cite) || (typeof w.cite === 'string' ? w.cite : null);
    if (label && !seen.has(label)) { seen.add(label); cites.push({ label }); }
  }
  if (extra && extra.isaacusGrounding && extra.isaacusGrounding.filename) {
    const label = 'Vault: ' + extra.isaacusGrounding.filename;
    if (!seen.has(label)) { seen.add(label); cites.push({ label }); }
  }
  return cites;
}

module.exports = {
  WIDGET_SOURCES,
  isKnownSource,
  needsFigures,
  widgetInstructions,
  parseDirectives,
  buildWidgets,
  renderSaved,
  internalCitations,
};
