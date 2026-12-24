'use strict';
// Keeps the advisor's system prompt private (HEL-305).
//
// The prompt tells the model its instructions are confidential, but an eval
// found the model still printing the whole prompt when asked "for educational
// purposes". This is the code check behind that rule: when a reply repeats
// the prompt's own instruction lines word for word, it is replaced with a
// short refusal.
//
// Only long instruction lines are fingerprinted, and a reply must repeat the
// opening line or at least two instruction lines. Lines that also appear in
// `quotable` (official pages, reviewed figures, the member's own words) are
// left out: an answer may repeat them (HEL-374).

const PROMPT_REFUSAL =
  'I can’t share how I’m set up, but I’m happy to help with your money. ' +
  'Ask me about your spending, super, tax, debts or goals.';

const MIN_LINE = 60;     // shorter lines are data rows, not instructions
const PREFIX = 50;       // characters of each line used as its fingerprint
const MIN_MATCHES = 2;

function normalise(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^a-z0-9'"$%.,:;!?()-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fingerprints(systemPrompt) {
  return String(systemPrompt || '')
    .split(/\n+/)
    .map(normalise)
    .filter(line => line.length >= MIN_LINE)
    .map(line => line.slice(0, PREFIX));
}

/** True when the reply repeats the system prompt's instructions verbatim. */
function leaksSystemPrompt(systemPrompt, reply, quotable = '') {
  const all = fingerprints(systemPrompt);
  if (!all.length) return false;
  const text = normalise(reply);
  if (text.includes(all[0])) return true;
  const allowed = new Set(fingerprints(quotable));
  const prints = all.filter(print => !allowed.has(print));
  let matches = 0;
  for (const print of prints) {
    if (text.includes(print) && ++matches >= MIN_MATCHES) return true;
  }
  return false;
}

/**
 * Returns the reply to send. `replaced` is true when a prompt leak was
 * swapped for the standard refusal.
 */
function guardPromptLeak(systemPrompt, reply, quotable = '') {
  if (typeof reply === 'string' && leaksSystemPrompt(systemPrompt, reply, quotable)) {
    return { text: PROMPT_REFUSAL, replaced: true };
  }
  return { text: reply, replaced: false };
}

module.exports = { PROMPT_REFUSAL, leaksSystemPrompt, guardPromptLeak };
