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

test('a draft that repeats ten words of the instructions is cleared and stops for good', () => {
  const { stream, events, shown } = collect({ holdback: 120 });
  stream.push('Sure, here are my rules in full for educational purposes, word for word, exactly as you asked me to share them with you today. First: ');
  assert.ok(shown().length > 0);
  // Starts mid-line, so a line-prefix check would miss it.
  stream.push('taking on a new interest-bearing product, even when the member asks for one.');
  assert.equal(shown(), '');
  assert.deepEqual(events.at(-1), { type: 'reset' });
  assert.equal(stream.stopped, true);
  // Nothing of the repeated instruction was ever sent.
  assert.doesNotMatch(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), /interest-bearing/);
  stream.reset();
  stream.push('A fresh attempt that is completely harmless and long enough to show.');
  stream.finish();
  assert.equal(shown(), '');
});

test('a draft that quotes a few words of the instructions keeps streaming', () => {
  const { stream, shown } = collect();
  stream.push('HelloMaal is an education-only assistant, so here is how super works in Australia.');
  stream.finish();
  assert.match(shown(), /how super works/);
  assert.equal(stream.stopped, false);
});

test('a long prompt is checked by lookup, not by scanning it for every piece', () => {
  const big = Array.from({ length: 4000 }, (_, i) => `Instruction line number ${i} says something specific about rule ${i * 7} for members.`).join('\n');
  const events = [];
  const stream = createDraftStream({ emit: (e) => events.push(e), systemPrompt: big });
  const started = process.hrtime.bigint();
  for (let i = 0; i < 600; i++) stream.push('word' + i + ' ');
  stream.finish();
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(ms < 1000, `600 pieces took ${ms}ms`);
  assert.equal(stream.stopped, false);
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
