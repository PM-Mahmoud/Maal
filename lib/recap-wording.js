'use strict';
// lib/recap-wording.js: the pure half of the AI-written weekly recap (HEL-413).
//
// Claude writes sentences with placeholders such as {spent}; it never writes a
// figure. The server fills the placeholders from the member's own rows when the
// recap is opened, so no number a member reads comes from a model.
//
//   recapFacts(rows)     what the week holds: rounded facts for the prompt, exact
//                        values for the placeholders, and a hash of the facts
//   recapMessages(facts) the prompt
//   parseWording(raw)    the answer, section by section, keeping only sections
//                        that pass every check; the rest keep today's wording
//   applyWording(recap)  the saved sentences with the exact figures filled in
//
// What leaves HelloMaal: figures rounded to two digits and our own category
// names. No name, account, shop, goal name or date. Tests: test/recap-wording.test.js

const crypto = require('crypto');
const { recapWindow, buildNetWorth, summariseFlows, aud, pct } = require('./weekly-recap');
const { isKnownGroup } = require('./transaction-categories');

// Part of the hash: raise it when the prompt or the checks change, and every
// recap is written again the next night.
const WORDING_VERSION = 1;
const SECTIONS = Object.freeze({ net_worth: 'netWorth', spending: 'spending', cash_flow: 'cashFlow' });
const TOP_CATEGORIES = 3;
const SMALL = 1; // under a dollar's difference reads as "no change"

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Two leading digits only: $1,284.50 → $1,300. */
function rough(n) {
  const v = Math.abs(Number(n) || 0);
  if (v < 10) return aud(Math.round(v));
  const step = 10 ** (Math.floor(Math.log10(v)) - 1);
  return aud(Math.round(v / step) * step);
}

const slug = (group) => group.toLowerCase().replace(/&/g, '').replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '');
const moreOrLess = (diff, show) => `${show(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}`;

/**
 * { hash, sections: { net_worth: { direction, lines, values, groups } , … } }.
 * `lines` are what the model reads, `values` what the member reads. A section
 * with no data is left out; with none at all the result is null.
 */
function recapFacts({ now = new Date(), snapshots = [], transactions = [] } = {}) {
  const win = recapWindow(now);
  const nw = buildNetWorth(snapshots, win);
  const cur = summariseFlows(transactions, win.start, win.end);
  const prev = summariseFlows(transactions, win.prevStart, win.prevEnd);
  const sections = {};

  // `show` is the rounded form for the prompt; the value itself stays here.
  const section = (key, direction) => {
    const s = { direction, lines: [], values: {}, groups: {} };
    sections[key] = s;
    return (token, text, meaning) => {
      s.values[token] = text(aud);
      s.lines.push(`{${token}} reads as "${text(rough)}": ${meaning}`);
    };
  };

  if (nw.hasData) {
    const flat = Math.abs(nw.change) < SMALL;
    const add = section('net_worth', flat ? 'flat' : nw.direction);
    add('net_worth', (f) => (nw.closing < 0 ? '-' : '') + f(Math.abs(nw.closing)), 'net worth at the end of the week');
    if (!flat) {
      add('net_worth_change', (f) => `${nw.direction} ${f(Math.abs(nw.change))}`, 'change over the week');
      // The percentage is a figure too, so it is rounded for the prompt.
      if (nw.changePct !== null && Math.abs(nw.changePct) < 99.5) {
        sections.net_worth.values.net_worth_percent = pct(nw.changePct);
        sections.net_worth.lines.push(`{net_worth_percent} reads as "${Math.abs(nw.changePct) < 1 ? 'less than 1' : Math.round(Math.abs(nw.changePct))}%": the size of that change`);
      }
    }
  }

  if (cur.count) {
    const diff = round2(cur.spent - prev.spent);
    const compared = prev.spent > 0;
    const flat = compared && Math.abs(diff) < SMALL;
    const add = section('spending', !compared ? 'unknown' : flat ? 'flat' : diff > 0 ? 'up' : 'down');
    add('spent', (f) => f(cur.spent), 'total spent this week');
    if (compared && !flat) add('spent_change', (f) => moreOrLess(diff, f), 'compared with the week before');
    // Named only when we may name it: shops and custom labels never leave the app.
    sections.spending.top = isKnownGroup(cur.categories[0]?.group) ? cur.categories[0].group : null;
    for (const c of cur.categories.filter((x) => isKnownGroup(x.group)).slice(0, TOP_CATEGORIES)) {
      const key = slug(c.group);
      sections.spending.groups[key] = c.group;
      add(key, (f) => f(c.amount), `spent on ${c.group} this week`);
      const before = prev.categories.find((p) => p.group === c.group)?.amount || 0;
      if (before > 0 && Math.abs(c.amount - before) >= SMALL) {
        add(`${key}_change`, (f) => moreOrLess(c.amount - before, f), `${c.group} compared with the week before`);
      }
    }
  }

  if (cur.income > 0) {
    const net = round2(cur.income - cur.spent);
    const add = section('cash_flow', net >= 0 ? 'ahead' : 'behind');
    add('money_in', (f) => f(cur.income), 'money that came in this week');
    add('money_out', (f) => f(cur.spent), 'money that went out on spending');
    add('net', (f) => `${f(Math.abs(net))} ${net >= 0 ? 'ahead' : 'behind'}`, 'what was left after spending');
  }

  if (!Object.keys(sections).length) return null;
  // Only what the model saw. A late transaction that doesn't change the rounded
  // facts keeps the saved words, and the figures in them still update.
  const seen = Object.entries(sections).map(([key, s]) => [key, s.direction, s.lines]);
  const hash = crypto.createHash('sha256').update(JSON.stringify([WORDING_VERSION, win.start, seen])).digest('hex');
  return { hash, weekStart: win.start, sections };
}

const SYSTEM_PROMPT = [
  'You write the weekly recap in HelloMaal, an Australian money app. One member reads it on their phone.',
  'For each section you are given, write a title and a body. The member sees the numbers in a chart above your words, so say what is worth noticing.',
  '',
  'Placeholders:',
  '- Write every figure as its placeholder, for example {spent}. HelloMaal puts the real figure in. The text in quotes shows how it will read in your sentence, and is rounded.',
  '- Never write a digit, a number word, a dollar sign or a fraction such as "half" yourself.',
  '- Use only the placeholders listed under that section, spelled exactly, and use at least one in each body.',
  '- A change placeholder already holds its direction. "{spent_change} than the week before" reads as "$90 less than the week before", and "Your net worth is {net_worth_change}" reads as "Your net worth is up $400".',
  '- When you use a category placeholder, name that category in the same sentence, exactly as it is given, and no other category.',
  '- In a body, show movement only with the change placeholders, never with words like "rose", "fell", "more", "steady" or "ahead".',
  '- Keep these words around these placeholders: "you spent {spent}", "{spent_change} than the week before", "your net worth is {net_worth_change}", "{money_in} came in", "{money_out} went out", "you finished {net}".',
  '- Only the first category listed is the biggest. Never call another one the biggest, or say which one changed the most.',
  '',
  'Style:',
  '- Title: one plain sentence under 60 characters, in sentence case, with no placeholder and no full stop.',
  '- Body: one or two short sentences, under 200 characters altogether.',
  '- Plain, warm Australian English to "you". No exclamation marks, dashes, semicolons or emoji.',
  '- Say what happened. Never give a reason you were not given, never tell the member what to do, never judge their spending, and never predict.',
  '',
  'Respond with ONLY a JSON object that has one key per section you were given:',
  '{"spending": {"title": "Food & Dining led a quieter week", "body": "You spent {spent}, {spent_change} than the week before. Food & Dining was the biggest part at {food_dining}."}}',
].join('\n');

const DIRECTION_NOTE = {
  net_worth: { up: 'Net worth rose.', down: 'Net worth fell.', flat: 'Net worth did not change.' },
  spending: { up: 'Total spending was higher than the week before.', down: 'Total spending was lower than the week before.', flat: 'Total spending was the same as the week before.', unknown: 'There is no earlier week to compare with, so do not compare.' },
  cash_flow: { ahead: 'More came in than went out.', behind: 'More went out than came in.' },
};

function recapMessages(facts) {
  const blocks = Object.entries(facts.sections).map(([key, s]) => [`Section "${key}". ${DIRECTION_NOTE[key][s.direction]}`, ...s.lines.map((l) => `- ${l}`)].join('\n'));
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: blocks.join('\n\n') },
  ];
}

// ─── Checks ────────────────────────────────────────────────────────────────
// Each one turns a section back to today's wording, so they can be strict.
const TOKEN = /\{([a-z_]{1,60})\}/g;
const NUMBERS = /[\d$%]|\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|dozens?|hundreds?|thousands?|millions?|grand|dollars?|cents|bucks|half|halved|double|doubled|twice|triple|tripled|thirds?|quarters?|percent|per cent|majority|most of)\b/i;
const ADVICE = /\b(?:should|must|need to|needs to|try|consider|recommend|aim|make sure|remember to|worth (?:cutting|checking|reviewing)|will|going to|expect)\b/i;
const REASONS = /\b(?:because|due to|thanks to|caused|as a result)\b/i;
const RISE = /\b(?:up|rose|rise|rises|rising|grew|grow|growing|growth|higher|gain|gained|increase|increased|climb|climbed|jump|jumped|more|bigger|busier|heavier|larger|lifted|improved)\b/i;
const FALL = /\b(?:down|fell|fall|falls|falling|dip|dipped|drop|dropped|lower|decline|declined|decrease|decreased|slip|slipped|ease|eased|less|fewer|quieter|lighter|smaller|shrank|shrunk|lost|loss|cut|slowed|reduced)\b/i;
const SAME = /\b(?:steady|unchanged|same|flat|stable|level|still|similar)\b/i;
const BIGGEST = /\b(?:biggest|largest|highest|most|top|led|main|mostly|mainly)\b/i;
const BIGGEST_CHANGE = /\b(?:biggest|largest|most|main)\b[^.]{0,30}\b(?:change|move|moved|shift|difference|swing)\b|\b(?:changed|moved|shifted)\b[^.]{0,20}\bmost\b/i;
const AHEAD = /\b(?:ahead|surplus|left over|kept|saved|covered|positive|in front)\b/i;
const BEHIND = /\b(?:behind|shortfall|short|overspent|outpaced|negative|in the red)\b/i;
// Each figure has the words around it that say what it is, so a real figure
// can't be put in the wrong place ("You spent {money_in}").
const PLACES = {
  net_worth: /\b(?:to|at|is) \{net_worth\}/i,
  net_worth_change: /\bnet worth is \{net_worth_change\}/i,
  spent: /\byou spent \{spent\}/i,
  money_in: /\{money_in\} came in\b/i,
  money_out: /\{money_out\} went out\b/i,
  net: /\b(?:ended|finished|finishing|ending|week) \{net\}/i,
};

// Movement in a body comes only from the change placeholders, which hold the true
// direction. A title has no placeholders, so its words must fit the direction.
function contradicts(key, direction, title, body) {
  if ([RISE, FALL, SAME, AHEAD, BEHIND].some((words) => words.test(body))) {
    if (!(direction === 'flat' && SAME.test(body) && ![RISE, FALL].some((w) => w.test(body)))) return true;
  }
  if (key === 'cash_flow') {
    return RISE.test(title) || FALL.test(title) || SAME.test(title)
      || (direction !== 'ahead' && AHEAD.test(title)) || (direction !== 'behind' && BEHIND.test(title));
  }
  return (direction !== 'up' && RISE.test(title)) || (direction !== 'down' && FALL.test(title)) || (direction !== 'flat' && SAME.test(title));
}

const tidy = (v) => (typeof v === 'string' ? v.slice(0, 1000).replace(/\s+[—–]\s+/g, ', ').replace(/\s+/g, ' ').trim() : '');

/** One section's { title, body } when it passes every check, else null. */
function checkSection(key, answer, facts) {
  const section = facts.sections[key];
  if (!section || !answer || typeof answer !== 'object') return null;
  const title = tidy(answer.title).replace(/\.$/, '');
  const body = tidy(answer.body);
  if (!title || title.length > 70 || !body || body.length > 260) return null;
  if (/[{}]/.test(title)) return null;
  const tokens = [...body.matchAll(TOKEN)].map((m) => m[1]);
  if (!tokens.length || tokens.some((t) => !Object.hasOwn(section.values, t))) return null;
  const words = body.replace(TOKEN, ' ');
  const plain = `${title} ${words}`;
  if (/[{}<>;—–!]/.test(plain) || NUMBERS.test(plain) || ADVICE.test(plain) || REASONS.test(plain)) return null;
  // A category's figure must sit in a sentence that names that category alone, and only
  // the biggest category may be called the biggest.
  if (BIGGEST_CHANGE.test(plain)) return null;
  for (const sentence of [title, ...body.split(/(?<=\.)\s+/)]) {
    if (key === 'spending' && BIGGEST.test(sentence)) {
      const named = Object.values(section.groups).filter((g) => sentence.toLowerCase().includes(g.toLowerCase()));
      if (named.length !== 1 || named[0] !== section.top) return null;
    }
    const mentioned = Object.values(section.groups).filter((g) => sentence.toLowerCase().includes(g.toLowerCase()));
    for (const [, token] of sentence.matchAll(TOKEN)) {
      const group = section.groups[token.replace(/_change$/, '')];
      if (group && (mentioned.length !== 1 || mentioned[0] !== group)) return null;
      if (/^(?!net_worth).*_change$/.test(token) && !sentence.includes(`{${token}} than the week before`)) return null;
      if (Object.hasOwn(PLACES, token) && !PLACES[token].test(sentence)) return null;
    }
  }
  return contradicts(key, section.direction, title, words) ? null : { title, body };
}

/** The model's answer → { section: { title, body } } with only the sections that pass, or null. */
function parseWording(raw, facts) {
  const m = String(raw || '').slice(0, 20000).match(/\{[\s\S]*\}/);
  if (!m) return null;
  let answer;
  try { answer = JSON.parse(m[0]); } catch { return null; }
  const out = {};
  for (const key of Object.keys(facts.sections)) {
    const checked = checkSection(key, Object.hasOwn(Object(answer), key) ? answer[key] : null, facts);
    if (checked) out[key] = checked;
  }
  return Object.keys(out).length ? out : null;
}

/** The recap with saved wording in place of the rule-written copy. Sections without any keep theirs. */
function applyWording(recap, wording, facts) {
  const out = { ...recap, aiWritten: false };
  for (const [key, field] of Object.entries(SECTIONS)) {
    // Checked again: the row was saved by an earlier version of the app.
    const saved = checkSection(key, wording?.[key], facts);
    if (!saved || !out[field]?.hasData) continue;
    const { values } = facts.sections[key];
    out[field] = { ...out[field], copy: { title: saved.title, body: [saved.body.replace(TOKEN, (_, t) => values[t])] } };
    out.aiWritten = true;
  }
  return out;
}

module.exports = { WORDING_VERSION, SECTIONS, SYSTEM_PROMPT, rough, recapFacts, recapMessages, parseWording, applyWording };
