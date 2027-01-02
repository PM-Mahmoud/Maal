'use strict';
// evals/harness/answer.js (HEL-450)
// Asks the advisor one case and records what the graders need: the answer, how
// long it took, what it cost, which calculators it called with which inputs,
// and the pages it was given. It goes through services/advisor.js chatRich, the
// same call the web chat makes, so the fact-check, the calculators and the
// reviewed rules all run as they do for a member.
//
// The people in the cases are invented (evals/harness/fixtures.js). No member
// data is read and no database is needed.

const { definitions, validateCalculator, runCalculator } = require('../../lib/advisor-calculators');
const { costUsd, readUsage, pricesFromEnv } = require('../../lib/ai-usage');
const { loadFixture } = require('./fixtures');

const round1 = (ms) => Math.round(ms / 100) / 10;

// The app's calculators for the case's invented person, keeping a note of
// every call so a grader can check the right one ran with the right inputs.
function recordingCalculators(fixture, log) {
  return {
    definitions,
    async run(name, args) {
      log.calls.push({ name, args });
      validateCalculator(name, args);
      const out = await runCalculator(name, args, { profile: fixture.profile, debts: fixture.debts });
      if (out?.widget) log.results.push({ calculator: name, rows: out.widget.data.rows });
      return out;
    },
  };
}

/** What the model calls cost, in US dollars. Null when any model used has no listed price. */
function costOf(calls, prices = pricesFromEnv().prices) {
  const costs = calls.map((call) => costUsd(call.model, readUsage(call.usage), prices));
  return !costs.length || costs.includes(null) ? null : costs.reduce((a, b) => a + b, 0);
}

/**
 * Answers one case. A case with several turns is asked in order, each answer
 * fed back as the conversation, and the last answer is the one that is marked.
 * `chatRich` is services/advisor.js chatRich (or a stand-in in tests).
 * Returns { answer, seconds, firstWordSeconds, cost, calls, models,
 * calculatorCalls, calculatorResults, citations, consulted, error }.
 */
async function answerCase(c, { chatRich, now = Date.now, prices } = {}) {
  const fixture = await loadFixture(c.fixture);
  const usage = [];
  const log = { calls: [], results: [] };
  const messages = [];
  const run = { answer: '', seconds: null, firstWordSeconds: null, cost: null, calls: 0, models: [], calculatorCalls: [], calculatorResults: [], citations: [], consulted: false, error: '' };
  try {
    for (const turn of c.turns) {
      messages.push({ role: 'user', content: turn });
      // Only the last turn's calculator calls and timing are marked.
      log.calls = [];
      log.results = [];
      const started = now();
      let firstWord = null;
      const out = await chatRich(fixture.user, fixture.profile, fixture.maal, messages.slice(), [], fixture.extra, {
        calculators: recordingCalculators(fixture, log),
        onUsage: (u) => usage.push(u),
        onDraft: () => { if (firstWord === null) firstWord = now(); },
        // Lets the advisor ask the stronger model when one is configured, as it may for a member.
        secondLooks: { take: async () => true, giveBack() {} },
      });
      if (out?.live === false) throw new Error('no AI provider is configured');
      run.seconds = round1(now() - started);
      run.firstWordSeconds = firstWord === null ? null : round1(firstWord - started);
      run.answer = String(out?.reply || '');
      run.consulted = out?.consulted === true;
      run.citations = (out?.citations || []).map((cite) => cite?.url).filter((url) => typeof url === 'string');
      messages.push({ role: 'assistant', content: run.answer });
    }
  } catch (e) {
    run.answer = '';
    run.error = String((e && e.message) || e).slice(0, 160);
  }
  run.calculatorCalls = log.calls;
  run.calculatorResults = log.results;
  run.calls = usage.length;
  run.models = [...new Set(usage.map((u) => u.model).filter(Boolean))].sort();
  run.cost = costOf(usage, prices);
  return run;
}

module.exports = { answerCase, costOf, recordingCalculators };
