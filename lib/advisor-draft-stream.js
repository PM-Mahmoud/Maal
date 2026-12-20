'use strict';
// Sends the advisor's draft to the web chat while it is written (HEL-309).
//
// The member sees the draft under a "Checking figures" label; the checked
// answer replaces it when the fact-check finishes. The final answer still
// goes through every guard. This module keeps the draft itself safe to show:
//
// - It holds back the last HOLDBACK characters until more text arrives, so a
//   prompt-leak check sees a line before any of it is shown.
// - It stops at the first ``` fence: widget and follow-up directives come
//   after it and are never shown as text.
// - It clears the draft and stops for good as soon as it repeats any
//   NGRAM words in a row from the advisor's instructions, wherever in a line
//   they start. The held-back tail (about 20 words of English) is longer
//   than NGRAM words, so at most NGRAM - 1 words of instructions reach the
//   browser before the check fires. (The final guard, lib/advisor-prompt-leak.js, replaces the whole
//   answer; a draft is shown before it can be checked, so this one is
//   stricter.) Pass only the instructions as `systemPrompt`, not the
//   member's own documents, which the advisor may quote.
//
// Checking is a set lookup per word window, so a long prompt costs nothing
// extra per streamed piece.
//
// - It also stops for good when the draft contains `canary`, the token planted
//   in the member's documents (HEL-315, lib/prompt-canary.js): the held-back
//   tail is longer than the token, so the token itself is never shown.
//
// emit({ type: 'delta', text }) adds text; emit({ type: 'reset' }) clears it.

const HOLDBACK = 120;
const NGRAM = 10;

function words(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^a-z0-9$%]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

function windows(list, size) {
  const out = [];
  for (let i = 0; i + size <= list.length; i++) out.push(list.slice(i, i + size).join(' '));
  return out;
}

const { containsCanary } = require('./prompt-canary');

function createDraftStream({ emit, systemPrompt, canary = null, holdback = HOLDBACK, ngram = NGRAM }) {
  const secret = new Set(windows(words(systemPrompt), ngram));
  let text = '';
  let sent = 0;
  let checkedWords = 0; // word windows before this index were already checked
  let closed = false;   // a fence was reached: nothing more this attempt
  let stopped = false;  // the draft repeated the instructions: nothing more at all

  const leaks = () => {
    if (canary && containsCanary(text, canary)) return true;
    if (!secret.size) return false;
    const list = words(text);
    const from = Math.max(0, checkedWords - ngram);
    for (let i = from; i + ngram <= list.length; i++) {
      if (secret.has(list.slice(i, i + ngram).join(' '))) return true;
    }
    // The last window may still grow, so recheck it next time.
    checkedWords = Math.max(0, list.length - 1);
    return false;
  };

  function flush(limit) {
    if (stopped) return;
    if (leaks()) {
      stopped = true;
      if (sent > 0) emit({ type: 'reset' });
      sent = 0;
      return;
    }
    const fence = text.indexOf('```');
    let end = limit;
    if (fence >= 0 && fence <= end) { end = fence; closed = true; }
    // Never end a delta inside a surrogate pair.
    if (end > sent && end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1;
    if (end > sent) {
      emit({ type: 'delta', text: text.slice(sent, end) });
      sent = end;
    }
  }

  return {
    push(delta) {
      if (stopped || closed || !delta) return;
      text += delta;
      flush(text.length - holdback);
    },
    // The provider failed part way and another starts again from scratch.
    reset() {
      if (sent > 0 && !stopped) emit({ type: 'reset' });
      text = '';
      sent = 0;
      checkedWords = 0;
      closed = false;
    },
    // The drafting call finished: show the held-back tail.
    finish() {
      if (stopped || closed) return;
      flush(text.length);
    },
    get stopped() { return stopped; },
  };
}

module.exports = { createDraftStream, HOLDBACK, NGRAM };
