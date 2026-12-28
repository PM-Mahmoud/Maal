'use strict';
// services/training-pairs.js — keeps fact-checked advisor answers from
// opted-in members as de-identified training pairs (rules: lib/training-pairs.js).
// Runs after the reply has been sent and never throws: a failure here must
// never touch the member's chat.

const rules = require('../lib/training-pairs');
const { cleanContent } = require('./advisor-analytics');

function nameParts(name) {
  return typeof name === 'string' ? name.split(/\s+/).filter((p) => p.length >= 2) : [];
}

// cleanContent() only catches digit runs of 9 or more, but Australian bank
// account numbers can be 6 to 10 digits. Training pairs are kept for years, so
// any run of 6 or more digits goes too (years and small numbers stay).
const LONG_NUMBER = /\b\d{6,}\b/g;

function scrub(text, names) {
  return cleanContent(text, names).replace(LONG_NUMBER, '[number]');
}

// De-identify one turn's text: what advisor analytics removes (emails,
// phones, addresses, account/card numbers, BSBs, dollar amounts, the member's
// own name) plus any long digit run, then cap it.
function buildPair({ question, history, answer, userName }) {
  const names = nameParts(userName);
  const context = (Array.isArray(history) ? history : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
    .slice(-rules.MAX_CONTEXT_TURNS)
    .map((m) => ({ role: m.role, content: scrub(String(m.content || ''), names) }));
  return {
    question: scrub(String(question || ''), names).slice(0, rules.MAX_QUESTION_CHARS),
    context,
    answer: scrub(String(answer || ''), names).slice(0, rules.MAX_ANSWER_CHARS),
  };
}

/**
 * Decide and, if allowed, store one pair. Returns the decision reason.
 * deps (tests): isChatEligible, insert, env.
 */
async function collect({ userId, userName, kind, question, history, answer, check, docsCount }, deps = {}) {
  try {
    const env = deps.env || process.env;
    const enabled = rules.isEnabled(env);
    if (!enabled) return 'off';
    const isChatEligible = deps.isChatEligible || require('./chat-training-eligibility').isChatEligible;
    const eligible = await isChatEligible(userId);
    const d = rules.decide({ enabled, kind, check, docsCount, eligible, answer });
    if (!d.collect) return d.reason;
    const pair = buildPair({ question, history, answer, userName });
    const insert = deps.insert || require('../db/training-pairs').insert;
    await insert(userId, { ...pair, drafter: check.drafter || 'unknown', checker: check.checker || null });
    return 'stored';
  } catch {
    return 'error';
  }
}

module.exports = { collect, buildPair };
