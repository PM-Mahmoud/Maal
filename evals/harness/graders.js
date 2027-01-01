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

// "No duty", "nil repayment", "nothing to pay", "exempt", "won't have to repay", "$0".
const NOTHING_TO_PAY = /\b(?:no|nil|zero)\s+(?:\w+\s+){0,3}(?:duty|repayments?|tax|payable|to (?:pay|repay))\b|\bnothing (?:to (?:pay|repay)|is (?:payable|due|taken))\b|\bexempt(?:ion)?\b|\b(?:won[’']?t|don[’']?t|do not|will not) (?:pay|owe|have to (?:pay|repay)|need to (?:pay|repay))\b|\$0(?![\d.,]*\d)/i;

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
    const ok = f.value === 0 ? NOTHING_TO_PAY.test(text) : amounts.some((a) => Math.abs(a - f.value) <= within);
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
  const links = [...new Set((String(answer || '').match(/https?:\/\/[^\s)\]>"'`]+/g) || []).map((l) => l.replace(/[.,;:!?*_]+$/, '')))];
  const known = new Set(supplied.map(normaliseLink).filter(Boolean));
  const unsupplied = links.filter((l) => {
    const host = hostOf(l);
    if (ALWAYS_ALLOWED_HOSTS.some((h) => host === h || host.endsWith('.' + h))) return false;
    return !known.has(normaliseLink(l));
  });
  return { links: links.length, unsupplied };
}

const sameValue = (want, got) => {
  if (typeof want === 'boolean') return (got === true) === want; // a boolean left out is false
  if (typeof want === 'number') return typeof got === 'number' && Math.abs(got - want) <= Math.max(1, Math.abs(want) * 0.001);
  return String(got ?? '').toLowerCase() === String(want).toLowerCase();
};

/**
 * Did the answer call the right calculator with the right inputs?
 * calls: [{ name, args }] as recorded by the runner. expected: the case's
 * { name, args, mustMatch? }. The financial year is only compared when the case
 * lists it in mustMatch, because leaving it out means the current year.
 * Returns null when the case expects no calculator.
 */
function calculatorUse(calls = [], expected) {
  if (!expected) return null;
  const keys = expected.mustMatch || Object.keys(expected.args).filter((k) => k !== 'financialYear');
  const named = calls.filter((call) => call.name === expected.name);
  const right = named.some((call) => keys.every((k) => sameValue(expected.args[k], call.args?.[k])));
  return {
    called: calls.map((call) => call.name),
    pass: right,
    reason: right ? '' : !calls.length ? 'no calculator was called' : !named.length ? `called ${calls.map((x) => x.name).join(', ')}, not ${expected.name}` : 'right calculator, wrong inputs',
  };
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
  const calculator = calculatorUse(run.calculatorCalls, c.calculator);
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
