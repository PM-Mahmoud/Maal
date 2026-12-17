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
// - It resets the draft and stops for good when the text repeats any one long
//   line of the system prompt (the final guard needs two; a draft is shown
//   before it can be checked, so one is enough here).
//
// emit({ type: 'delta', text }) adds text; emit({ type: 'reset' }) clears it.

const HOLDBACK = 120;
const MIN_LINE = 60;
const PREFIX = 50;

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

function createDraftStream({ emit, systemPrompt, holdback = HOLDBACK }) {
  const prints = fingerprints(systemPrompt);
  let text = '';
  let sent = 0;
  let closed = false;   // a fence was reached: nothing more this attempt
  let stopped = false;  // the draft looked like the prompt: nothing more at all

  const leaks = () => {
    if (!prints.length) return false;
    const value = normalise(text);
    return prints.some(print => value.includes(print));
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

module.exports = { createDraftStream, HOLDBACK };
