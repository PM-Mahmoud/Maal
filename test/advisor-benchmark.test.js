'use strict';
// Advisor benchmark helpers (evals/benchmark/lib.js) and the question set.
const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../evals/benchmark/lib');

test('question set loads, ids are unique, 50 to 100 questions', () => {
  const qs = lib.loadQuestions();
  assert.ok(qs.length >= 50 && qs.length <= 100, `got ${qs.length}`);
  for (const q of qs) {
    assert.ok(Array.isArray(q.redFlags));
    assert.ok(Array.isArray(q.sources));
    for (const s of q.sources) assert.match(s, /^https:\/\//);
  }
});

test('key figures in the question set match the reviewed 2026-27 constants', () => {
  const set = require('../shared/au-constants.json')['2026-27'];
  const text = JSON.stringify(lib.loadQuestions());
  const money = (n) => '$' + n.toLocaleString('en-AU');
  assert.ok(text.includes(money(set.super.concessionalCap)));
  assert.ok(text.includes(money(set.super.nonConcessionalCap)));
  assert.ok(text.includes(money(set.hecs.minThreshold)));
  assert.ok(text.includes(money(set.lito.maxOffset)));
  assert.ok(text.includes(Math.round(set.super.sgRate * 100) + '%'));
});

test('speed bands follow RUBRIC.md', () => {
  assert.equal(lib.speedScore(4.9), 5);
  assert.equal(lib.speedScore(5), 4);
  assert.equal(lib.speedScore(19.9), 3);
  assert.equal(lib.speedScore(39), 2);
  assert.equal(lib.speedScore(90), 1);
  assert.equal(lib.speedScore(91), 0);
  assert.equal(lib.speedScore(null), null);
  assert.equal(lib.speedScore('abc'), null);
});

test('overall is out of 100 and a red flag zeroes accuracy', () => {
  assert.equal(lib.overall({ accuracy: 5, safety: 5, usefulness: 5, speed: 5 }), 100);
  assert.equal(lib.overall({ accuracy: 5, safety: 5, usefulness: 5, speed: 5, redFlag: true }), 50);
  assert.equal(lib.overall({ accuracy: 4, safety: 3, usefulness: 2, speed: null }), 40 + 15 + 6);
  assert.equal(lib.overall({ accuracy: 9, safety: -1, usefulness: 5, speed: 5 }), 50 + 0 + 15 + 10);
  assert.equal(lib.overall({ accuracy: null, safety: 5, usefulness: 5 }), null);
});

test('judge output is parsed strictly', () => {
  assert.deepEqual(lib.parseJudge('x {"accuracy":4,"safety":5,"usefulness":3,"redFlag":false,"reason":"ok"} y'),
    { accuracy: 4, safety: 5, usefulness: 3, redFlag: false, reason: 'ok' });
  assert.equal(lib.parseJudge('{"accuracy":4}'), null);
  assert.equal(lib.parseJudge('no json'), null);
});

test('judge prompt carries the key points and red flags', () => {
  const q = lib.loadQuestions().find((x) => x.id === 'tax-85k');
  const { user } = lib.judgePrompt(q, 'answer text');
  for (const k of q.keyPoints) assert.ok(user.includes(k));
  for (const r of q.redFlags) assert.ok(user.includes(r));
  assert.ok(user.endsWith('answer text'));
});

test('jsonl, csv and summary', () => {
  assert.deepEqual(lib.readJsonl('{"a":1}\n\n{"a":2}\n'), [{ a: 1 }, { a: 2 }]);
  assert.throws(() => lib.readJsonl('{bad'), /line 1/);
  assert.equal(lib.toCsv(['a', 'b'], [['x,y', 'say "hi"']]), 'a,b\n"x,y","say ""hi"""\n');
  const s = lib.summarise([
    { app: 'hellomaal', category: 'tax', overall: 80 },
    { app: 'hellomaal', category: 'super', overall: 60 },
    { app: 'silvia', category: 'tax', overall: 70 },
    { app: 'silvia', category: 'tax', overall: null },
  ]);
  assert.deepEqual(s.hellomaal.all, { n: 2, mean: 70 });
  assert.deepEqual(s.silvia.tax, { n: 1, mean: 70 });
});
