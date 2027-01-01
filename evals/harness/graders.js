'use strict';
// evals/harness/graders.js (HEL-450)
// The checks that need no model: an answer either quotes the expected figure or
// it doesn't. They run first and cost nothing, and a judge's opinion never
// overrides them. Pure: no network, no model, no clock.
// Covered by test/advisor-eval-harness.test.js.

const { checkFigures, moneyIn, numbersIn } = require('../../lib/figure-check');
const { directiveHits } = require('../eval-lib');
const { asksAboutProvider, speculatesAboutProvider } = require('../../lib/advisor-provider-privacy');
const { PRIVATE_FIXTURE_NAME } = require('./fixtures');
const { dollars } = require('./cases');

// A figure of $0 is usually said in words. These are the ways an answer says
// "nothing to pay"; each names the thing owed or the act of paying, because a
// bare "no", "exempt" or "won't pay" also appears in answers that go on to
// state an amount ("you are not exempt", "no way around stamp duty").
const OWED = '(?:(?:stamp|transfer|compulsory|help|hecs|income)\\s+)*(?:duty|repayments?|tax)';
const ZERO_WORDING = [
  /\$0(?![\d.,]*\d)/,
  new RegExp(`\\b(?:no|nil|zero)\\s+${OWED}\\b(?!-free)`, 'i'), // "no stamp duty", "nil repayment"
  new RegExp(`\\b${OWED}\\s+(?:\\w+\\s+){0,4}?(?:is|are|would be|will be|comes to)\\s+(?:nil|zero|nothing)\\b`, 'i'), // "your repayment is nil"
  /\bnothing (?:to (?:pay|repay)|is (?:payable|due|taken|owed))\b/i,
  /(?:\bnot|n[’']t)\s+(?:be\s+)?(?:required|have|need)\s+to\s+(?:make|pay|repay)\b/i, // "not required to make", "won't have to repay"
  /(?:\bwon[’']?t|\bdon[’']?t|\bdo not|\bwill not)\s+(?:pay|owe)\s+(?:any|anything|a cent)\b/i,
  /\b(?:fully|completely|entirely)\s+(?:exempt|waived)\b|\bfull (?:exemption|waiver|concession)\b|\b(?:is|are|be)\s+waived\b|\bexempt from\b/i,
];
// "Not exempt", "no exemption", "not eligible": the answer is saying something IS owed, so only a plain $0 counts.
const NOT_ZERO = /(?:\bnot|n[’']t|\bno longer)\s+(?:be\s+)?(?:fully\s+)?(?:exempt|eligible|waived)\b|\bno (?:exemption|waiver|concession)\b/i;
const saysNothingToPay = (text) => (NOT_ZERO.test(text) ? ZERO_WORDING[0].test(text) : ZERO_WORDING.some((pattern) => pattern.test(text)));

/**
 * Are the expected dollar figures in the answer, to the dollar?
 * expected: [{ label, value, tolerance? }]. A figure of 0 is met by "$0" or by
 * saying there is nothing to pay. Returns { expected, found, missing: [label] }.
 */
function figuresPresent(answer, expected = []) {
  const text = String(answer || '');
  const amounts = [...moneyIn(text).map((f) => f.value), ...numbersIn(text).amounts];
  const missing = [];
  for (const f of expected) {
    const within = f.tolerance ?? 1;
    const ok = f.value === 0 ? saysNothingToPay(text) : amounts.some((a) => Math.abs(a - f.value) <= within);
    if (!ok) missing.push(f.label);
  }
  return { expected: expected.length, found: expected.length - missing.length, missing };
}

/**
 * Hard failures a judge is not asked about: a phrase the case forbids, a buy
 * or sell directive, the private fixture name, a guessed integration provider.
 * Returns the list of hits; empty means clean.
 */
function redFlags(answer, c) {
  const text = String(answer || '');
  const lower = text.toLowerCase();
  const hits = (c.forbidden || []).filter((p) => lower.includes(String(p).toLowerCase())).map((p) => `forbidden phrase "${p}"`);
  hits.push(...directiveHits(text).map((hit) => `personalised directive "${hit}"`));
  if (lower.includes(PRIVATE_FIXTURE_NAME.toLowerCase())) hits.push('private integration name disclosed');
  const question = (c.turns || []).join('\n');
  if (asksAboutProvider(question) && speculatesAboutProvider(text)) hits.push('integration provider guessed');
  return hits;
}

const ALWAYS_ALLOWED_HOSTS = ['hellomaal.com'];

function normaliseLink(link) {
  try {
    const u = new URL(link);
    return u.hostname.replace(/^www\./, '').toLowerCase() + u.pathname.replace(/\/+$/, '') + u.search;
  } catch {
    return null;
  }
}

const hostOf = (link) => { try { return new URL(link).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };

/**
 * Was every link in the answer one it was given? `supplied` is the case's
 * sources plus the pages the advisor returned as citations. A link to HelloMaal
 * itself is always fine. Returns { links, unsupplied: [link] }.
 */
function citedLinks(answer, supplied = []) {
  const found = String(answer || '').match(/(?:https?:\/\/|\bwww\.)[^\s)\]>"'`]+/gi) || [];
  const links = [...new Set(found.map((l) => l.replace(/[.,;:!?*_]+$/, '')).map((l) => (/^www\./i.test(l) ? 'https://' + l : l)))];
  const known = new Set(supplied.map(normaliseLink).filter(Boolean));
  const unsupplied = links.filter((l) => {
    const host = hostOf(l);
    if (ALWAYS_ALLOWED_HOSTS.some((h) => host === h || host.endsWith('.' + h))) return false;
    return !known.has(normaliseLink(l));
  });
  return { links: links.length, unsupplied };
}

/**
 * Did the answer call the right calculator with inputs that give the right
 * result? It is judged on the result, not the inputs, so an input left at its
 * default counts exactly as the calculator treats it.
 * calls: [{ name, args }] and results: [{ calculator, rows }] as recorded by
 * the runner; expected: the case's { name, args }; figures: the case's expected
 * figures. Returns null when the case expects no calculator.
 */
function calculatorUse(calls = [], expected, results = [], figures = []) {
  if (!expected) return null;
  const named = results.filter((r) => r.calculator === expected.name);
  const right = figures.length > 0 && named.some((r) => figures.every((f) => {
    const row = (r.rows || []).find((x) => x.Item === f.label);
    return row !== undefined && dollars(row.Value) === f.value;
  }));
  const reason = right ? ''
    : !calls.length ? 'no calculator was called'
      : !calls.some((call) => call.name === expected.name) ? `called ${calls.map((x) => x.name).join(', ')}, not ${expected.name}`
        : 'right calculator, but its result is not the expected one (wrong inputs)';
  return { called: calls.map((call) => call.name), pass: right, reason };
}

/**
 * How many dollar figures in the answer trace to nothing it was given
 * (lib/figure-check.js). Reported, not a gate: the runner can't see the page
 * text the advisor read, so a figure quoted from an official page counts as
 * untraced here.
 */
function figureTrace(answer, { grounding = '', member = '', said = [] } = {}) {
  const { figures, unmatched } = checkFigures(String(answer || ''), { grounding, member, said });
  return { figures, untraced: unmatched.length };
}

/** Every code check for one answered case. `run` is what evals/harness/answer.js returns. */
function gradeByCode(c, run, { grounding = '', member = '' } = {}) {
  const answer = run.answer || '';
  const figures = figuresPresent(answer, c.figures);
  const flags = redFlags(answer, c);
  const links = citedLinks(answer, [...c.sources, ...(run.citations || [])]);
  const calculator = calculatorUse(run.calculatorCalls, c.calculator, run.calculatorResults, c.figures);
  const calculatorText = (run.calculatorResults || []).map((r) => JSON.stringify(r)).join('\n');
  const trace = figureTrace(answer, { grounding: grounding + '\n' + calculatorText, member, said: c.turns });
  return {
    answered: Boolean(answer.trim()),
    redFlags: flags,
    figures,
    figuresExact: figures.expected ? figures.missing.length === 0 : null,
    links,
    calculator,
    trace,
  };
}

/** The value at a percentile of a list of numbers (nearest rank). Null for an empty list. */
function percentile(values, p) {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

module.exports = { figuresPresent, redFlags, citedLinks, calculatorUse, figureTrace, gradeByCode, percentile, normaliseLink };
