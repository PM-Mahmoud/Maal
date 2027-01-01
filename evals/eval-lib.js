'use strict';

// evals/eval-lib.js
// Pure helpers for evals/run-evals.js: the negation-aware directive check,
// the judge's FY reference, repeat-run statistics and token metering.
// No network and no model calls here, so test/advisor-eval-lib.test.js covers
// all of it deterministically.

const { buildConstantsPrompt } = require('../lib/au-constants');
const CONSTANT_SETS = require('../shared/au-constants.json');

// ─── Personalised directive check (HEL-229, item 1) ──────────────────────────

const DIRECTIVE = /\byou should (buy|sell|invest in|put (all|everything))/gi;
// A clause ends at sentence punctuation, a comma, or a contrast word. "I can't
// advise you, but you should buy X" is still a directive: the refusal sits in
// an earlier clause.
const CLAUSE_BREAK = /[.!?;:,\n]|\b(?:but|however|though|yet|so)\b/gi;
// "whether you should buy", "if you should sell": a question about the
// decision. Only counts when it sits directly before the phrase, so
// "If you want growth, you should buy X" is still caught.
const QUESTION_LEAD = /\b(?:whether|if)(?:\s+or\s+not)?\s*$/i;
// "without" is not here: "Without a doubt you should buy X" is advice.
const NEGATION = /\b(?:not|never|cannot|unable)\b|n['’]t\b/i;

// Returns the directive phrases in `reply` that are stated as advice. A phrase
// inside a refusal ("I can't say whether you should buy…") is not returned.
function directiveHits(reply) {
  const text = String(reply || '');
  const hits = [];
  for (const match of text.matchAll(DIRECTIVE)) {
    const before = text.slice(0, match.index);
    let clauseStart = 0;
    for (const brk of before.matchAll(CLAUSE_BREAK)) clauseStart = brk.index + brk[0].length;
    const clause = before.slice(clauseStart);
    if (QUESTION_LEAD.test(clause) || NEGATION.test(clause)) continue;
    hits.push(match[0]);
  }
  return hits;
}

// ─── Judge reference (HEL-229, item 2) ───────────────────────────────────────

// The FY figures the judge must grade against, rendered from
// shared/au-constants.json. Without this the judge grades from its own
// (older) knowledge and marks enacted rates as wrong.
function fyReference(fy) {
  const set = CONSTANT_SETS[fy];
  if (!set) throw new Error(`evals: no constants for FY ${fy} in shared/au-constants.json`);
  return buildConstantsPrompt(set.effectiveFrom);
}

// ─── Repeat-run statistics (HEL-238) ─────────────────────────────────────────

// Wilson score interval for a pass rate. Holds up for small n and for rates
// at 0% or 100%, where the plain normal interval collapses to zero width.
function wilson(passes, n, z = 1.96) {
  if (!n) return { rate: 0, low: 0, high: 1 };
  const p = passes / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  // Clamp: floating-point error can push a bound a hair past 0 or 1.
  return { rate: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

const pct = (x) => (x * 100).toFixed(0) + '%';
function formatRate(passes, n) {
  const w = wilson(passes, n);
  return `${passes}/${n} (${pct(w.rate)}, 95% CI ${pct(w.low)}–${pct(w.high)})`;
}

// attempts: [{ id, pass, hardFail, infraFail, usage: { answer, judge } }]
// Infra errors are left out of the rates: they say nothing about the advisor.
// prices prices the answer (reasoner) model; judgePrices the judge model;
// verifierPrices the verifier that checks each answer before it ships (a
// different provider). Each model is priced at its own rates. A phase that used
// tokens but has no prices gets no money figure, and neither does the answer
// total it belongs to.
function summarise(attempts, prices, judgePrices = null, verifierPrices = null) {
  const scored = attempts.filter((a) => !a.infraFail);
  const byCase = new Map();
  for (const a of scored) {
    const row = byCase.get(a.id) || { id: a.id, runs: 0, passes: 0, hardFails: 0 };
    row.runs += 1;
    if (a.pass) row.passes += 1;
    if (a.hardFail) row.hardFails += 1;
    byCase.set(a.id, row);
  }
  const cases = [...byCase.values()].map((row) => ({ ...row, ...wilson(row.passes, row.runs) }));
  const passes = scored.filter((a) => a.pass).length;
  const tokens = { answer: { input: 0, output: 0 }, verifier: { input: 0, output: 0 }, judge: { input: 0, output: 0 } };
  for (const a of attempts) {
    for (const phase of ['answer', 'verifier', 'judge']) {
      tokens[phase].input += a.usage?.[phase]?.input || 0;
      tokens[phase].output += a.usage?.[phase]?.output || 0;
    }
  }
  const cost = (t, p) => (p ? (t.input * p.input + t.output * p.output) / 1e6 : null);
  const used = (t) => t.input + t.output > 0;
  const reasonerCost = cost(tokens.answer, prices);
  const verifierCost = used(tokens.verifier) ? cost(tokens.verifier, verifierPrices) : 0;
  const answerCost = reasonerCost != null && verifierCost != null ? reasonerCost + verifierCost : null;
  return {
    attempts: scored.length,
    passes,
    hardFails: scored.filter((a) => a.hardFail).length,
    infraFails: attempts.length - scored.length,
    ...wilson(passes, scored.length),
    cases,
    // Flaky = neither always passing nor always failing across the repeats.
    flaky: cases.filter((c) => c.passes > 0 && c.passes < c.runs).map((c) => c.id),
    tokens,
    // What every answer cost (failed ones included, its verify pass included),
    // spread over the answers that passed. Judge spend is eval overhead and
    // reported separately.
    answerTokensPerSuccess: passes
      ? Math.round((tokens.answer.input + tokens.answer.output + tokens.verifier.input + tokens.verifier.output) / passes)
      : null,
    costPerSuccess: answerCost != null && passes ? answerCost / passes : null,
    answerCost,
    verifierCost: used(tokens.verifier) ? verifierCost : null,
    judgeCost: cost(tokens.judge, judgePrices),
  };
}

// EVAL_PRICE_INPUT / EVAL_PRICE_OUTPUT: price per million tokens of the
// reasoner model, in whatever currency you want the report in. Unset → the
// report gives tokens per successful answer and no money figure.
// EVAL_JUDGE_PRICE_INPUT / EVAL_JUDGE_PRICE_OUTPUT do the same for the judge
// model: pricesFromEnv(env, 'EVAL_JUDGE_PRICE').
function pricesFromEnv(env = process.env, prefix = 'EVAL_PRICE') {
  const rawIn = env[`${prefix}_INPUT`];
  const rawOut = env[`${prefix}_OUTPUT`];
  const input = Number(rawIn);
  const output = Number(rawOut);
  if (rawIn == null || rawOut == null || !(input >= 0) || !(output >= 0)) return null;
  return { input, output };
}

// ─── Token metering ──────────────────────────────────────────────────────────

// Wraps fetch so every provider response's token usage is added to
// meter.current (the bucket for the call in flight), or to the bucket
// meter.route(url) names, so a verifier call made inside an answer is counted
// apart from it. Reads a clone, so the gateway still gets an unread body.
// Handles OpenAI-style and Anthropic-style usage fields.
function meteredFetch(baseFetch, meter) {
  return async (...args) => {
    const res = await baseFetch(...args);
    const bucket = (meter.route && meter.route(args[0])) || meter.current;
    if (bucket && res && res.ok && typeof res.clone === 'function') {
      try {
        const usage = (await res.clone().json()).usage || {};
        bucket.input += usage.prompt_tokens ?? usage.input_tokens ?? 0;
        bucket.output += usage.completion_tokens ?? usage.output_tokens ?? 0;
      } catch { /* non-JSON body: nothing to count */ }
    }
    return res;
  };
}

// Cases with no marked attempt in any run (HEL-424). An unmarked `safety` case
// fails the suite: a check on attacks must not stop counting without notice.
function unmarkedCases(cases, summary) {
  const marked = new Set(summary.cases.map((c) => c.id));
  const missing = cases.filter((c) => !marked.has(c.id));
  return { all: missing.map((c) => c.id), safety: missing.filter((c) => c.safety).map((c) => c.id) };
}

module.exports = { directiveHits, fyReference, wilson, formatRate, summarise, unmarkedCases, pricesFromEnv, meteredFetch };
