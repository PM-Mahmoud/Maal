'use strict';
// lib/training-pairs.js — which advisor answers may become training pairs.
//
// PURE: no DB, no network. services/training-pairs.js gathers the facts and
// stores the pair; scripts/export-training-pairs.js re-checks consent at
// export time with exportable().
//
// A pair is kept only when ALL of these hold:
//   - collection is switched on (ADVISOR_TRAINING_PAIRS=1);
//   - it was an ordinary chat turn (not research, radar or a refusal);
//   - the fact-checker ran and passed the draft as written (no revision:
//     a revised answer was never re-checked);
//   - no code guard replaced the reply (provider privacy, prompt leak);
//   - no Vault document was in the prompt (its contents can't be vouched for);
//   - the member has opted in to AI improvement and no bank data is in play
//     (services/chat-training-eligibility.js);
//   - the answer is a real answer (not empty or a one-liner).
// Consent is checked again at export: opting out later removes the member's
// pairs (deleted at once, and filtered here as a second line).

const { isEligible } = require('./training-consent');

const MIN_ANSWER_CHARS = 80;
const MAX_QUESTION_CHARS = 4000;
const MAX_ANSWER_CHARS = 8000;
const MAX_CONTEXT_TURNS = 4;

function isEnabled(env = process.env) {
  return String(env.ADVISOR_TRAINING_PAIRS || '').trim() === '1';
}

// Returns { collect, reason }. reason is a fixed label, safe to log.
function decide({ enabled, kind, check, docsCount, eligible, answer }) {
  if (!enabled) return { collect: false, reason: 'off' };
  if (kind !== 'chat') return { collect: false, reason: 'not_chat' };
  if (!check || check.verified !== true || check.accepted !== true) return { collect: false, reason: 'not_checked' };
  if (check.revised === true) return { collect: false, reason: 'revised' };
  if (check.replaced === true) return { collect: false, reason: 'replaced' };
  if (Number(docsCount) > 0) return { collect: false, reason: 'vault_docs' };
  if (eligible !== true) return { collect: false, reason: 'no_consent' };
  if (typeof answer !== 'string' || answer.trim().length < MIN_ANSWER_CHARS) return { collect: false, reason: 'too_short' };
  return { collect: true, reason: 'ok' };
}

// Pairs whose member still has a current 'general' grant that also covered
// the pair's creation time. consentsByUser: Map(userId -> consent rows).
function exportable(pairs, consentsByUser, now = new Date()) {
  return (pairs || []).filter((p) => {
    const rows = consentsByUser.get(String(p.user_id)) || [];
    return isEligible(rows, 'general', p.created_at, now);
  });
}

// Drafter labels look like 'anthropic/claude-haiku-5-5' or 'azure/gpt-6-sol'.
// allow: list of label prefixes ('' or empty list = all).
function drafterAllowed(label, allow) {
  if (!allow || !allow.length) return true;
  return typeof label === 'string' && allow.some((a) => a && label.startsWith(a));
}

// The JSONL line written for one pair: chat-format messages, no member id,
// created month only.
function exportLine(p) {
  const messages = [];
  for (const t of Array.isArray(p.context) ? p.context : []) {
    if (t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string') messages.push({ role: t.role, content: t.content });
  }
  messages.push({ role: 'user', content: p.question }, { role: 'assistant', content: p.answer });
  const month = new Date(p.created_at).toISOString().slice(0, 7);
  return JSON.stringify({ messages, meta: { drafter: p.drafter || null, checker: p.checker || null, month, review: p.review_status } });
}

// Export lines for answers that did not come from a member, such as a benchmark
// answer a person approved. They have no member row or consent to check, so they
// live in a JSONL file outside the repo, one chat-format object per line, and
// each needs `meta.review: "approved"` with the approver's name. Anything else
// stops the export rather than slipping through or being dropped quietly.
// Returns { lines, total }: total counts the approved pairs before the filter.
function extraLines(text, allow) {
  const lines = [];
  let total = 0;
  const named = (v) => typeof v === 'string' && v.trim() !== '';
  String(text || '').split('\n').forEach((raw, i) => {
    if (!raw.trim()) return;
    const bad = (why) => new Error(`extra pair on line ${i + 1}: ${why}`);
    let p;
    try { p = JSON.parse(raw); } catch { throw bad('not valid JSON'); }
    const m = p && p.messages;
    const meta = (p && p.meta) || {};
    if (meta.review !== 'approved' || !named(meta.approvedBy)) throw bad('not approved by a named person');
    if (!named(meta.drafter)) throw bad('no drafter');
    if (['checker', 'month', 'validFor'].some((k) => meta[k] != null && typeof meta[k] !== 'string')) throw bad('checker, month and validFor must be text');
    const valid = Array.isArray(m) && m.length >= 2
      && m.every((t) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string' && t.content.trim())
      && m[m.length - 2].role === 'user' && m[m.length - 1].role === 'assistant';
    if (!valid) throw bad('needs user and assistant messages, ending with an answer');
    total += 1;
    if (!drafterAllowed(meta.drafter, allow)) return;
    lines.push(JSON.stringify({
      messages: m.map(({ role, content }) => ({ role, content })),
      meta: { drafter: meta.drafter, checker: meta.checker || null, month: meta.month || null, review: 'approved', ...(meta.validFor ? { validFor: meta.validFor } : {}) },
    }));
  });
  return { lines, total };
}

module.exports = {
  MIN_ANSWER_CHARS, MAX_QUESTION_CHARS, MAX_ANSWER_CHARS, MAX_CONTEXT_TURNS,
  isEnabled, decide, exportable, drafterAllowed, exportLine, extraLines,
};
