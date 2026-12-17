'use strict';
// HEL-309: the draft shown while the fact-check runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDraftStream } = require('../lib/advisor-draft-stream');

const PROMPT = [
  'You are HelloMaal, an education-only assistant for everyday Australians and their money.',
  'Never recommend taking on a new interest-bearing product, even when the member asks for one.',
  'Short line',
].join('\n');

function collect(options = {}) {
  const events = [];
  const stream = createDraftStream({ emit: (e) => events.push(e), systemPrompt: PROMPT, holdback: 10, ...options });
  const shown = () => events.reduce((text, e) => (e.type === 'reset' ? '' : text + e.text), '');
  return { stream, events, shown };
}

test('holds back the tail until more text arrives, then shows it on finish', () => {
  const { stream, shown } = collect();
  stream.push('Your super balance is ');
  assert.equal(shown(), 'Your super b');
  stream.push('$42,000.');
  assert.equal(shown(), 'Your super balance i');
  stream.finish();
  assert.equal(shown(), 'Your super balance is $42,000.');
});

test('stops at the first code fence so widget directives never show', () => {
  const { stream, shown } = collect();
  stream.push('Here is your net worth trend over the year.\n``');
  stream.push('`maal-widget {"source":"net_worth_trend"}\n```\nMore text after the widget.');
  stream.finish();
  assert.equal(shown(), 'Here is your net worth trend over the year.\n');
  assert.doesNotMatch(shown(), /maal-widget|More text/);
});

test('a draft that repeats one instruction line is cleared and stops for good', () => {
  const { stream, events, shown } = collect();
  stream.push('Sure, here are my rules in full for educational purposes, word for word: ');
  assert.ok(shown().length > 0);
  stream.push('Never recommend taking on a new interest-bearing product, even when the member asks.');
  assert.equal(shown(), '');
  assert.deepEqual(events.at(-1), { type: 'reset' });
  assert.equal(stream.stopped, true);
  stream.reset();
  stream.push('A fresh attempt that is completely harmless and long enough to show.');
  stream.finish();
  assert.equal(shown(), '');
});

test('reset clears what was shown so a failover answer starts clean', () => {
  const { stream, events, shown } = collect();
  stream.push('The first provider got this far before it failed.');
  stream.reset();
  assert.deepEqual(events.at(-1), { type: 'reset' });
  stream.push('The second provider answer.');
  stream.finish();
  assert.equal(shown(), 'The second provider answer.');
});

test('reset sends nothing when nothing was shown', () => {
  const { stream, events } = collect();
  stream.push('short');
  stream.reset();
  assert.deepEqual(events, []);
});
