'use strict';
// HEL-300: every dollar figure in an advisor answer is quoted from what it was
// given, worked out correctly, or part of a stated example. Report only.
const test = require('node:test');
const assert = require('node:assert/strict');
for (const k of Object.keys(process.env)) if (/^(AZURE_OPENAI|ANTHROPIC|GROQ|AI_|GATEWAY_|LLM_|DATABASE_URL)/.test(k)) delete process.env[k];
const { checkFigures, moneyIn } = require('../lib/figure-check');
const { buildConstantsPrompt } = require('../lib/au-constants');

const unmatched = (reply, from) => checkFigures(reply, from).unmatched;
const DATA = 'Cash and savings: $18,250\nAnnual income: $83,000\nHome loan: $411,386.40\nMonthly spending: $3,142';

test('reads the ways a figure is written', () => {
  const values = (t) => moneyIn(t).map((f) => f.value);
  assert.deepEqual(values('$1,250.50, A$90k, $1.2 million, $3bn and $ 40.'), [1250.5, 90000, 1200000, 3e9, 40]);
  assert.deepEqual(values('$5–10k, $400 to 500, $1,000-$2,000'), [5000, 10000, 400, 500, 1000, 2000]);
  assert.deepEqual(values('$500 to 5% and $300 - 12 months, 15c per $1, https://x.au/?p=$900'), [500, 300]);
  assert.deepEqual(values(''), []);
});

test('quoted: member data, the question, a calculator result and the constants', () => {
  assert.deepEqual(unmatched('Your cash is $18,250 and you spend about $3,100 a month.', { grounding: DATA }), []);
  assert.deepEqual(unmatched('Your home loan is $411,386, or about $411k.', { grounding: DATA }), []);
  assert.deepEqual(unmatched('On $85,000 you are in the 30% bracket.', { said: ['I earn 85k'] }), []);
  assert.deepEqual(unmatched('The tax is $20,984.', { grounding: 'CALCULATOR RESULTS: {"tax":20984}' }), []);
  assert.deepEqual(unmatched('The concessional cap is $32,500.', { grounding: buildConstantsPrompt(new Date('2026-12-29')) }), []);
  assert.deepEqual(unmatched('The basic rate is $1,135.40 a fortnight.', { grounding: 'From servicesaustralia.gov.au: $1,135.40' }), []);
});

test('a figure from nowhere is unmatched, and so is a wrong copy of a real one', () => {
  assert.deepEqual(unmatched('Your cash is $31,000.', { grounding: DATA }), [31000]);
  assert.deepEqual(unmatched('Your home loan is $441,386.', { grounding: DATA }), [441386]);
  assert.deepEqual(unmatched('Your cash is about $33,000.', { grounding: DATA }), [33000]);
});

test('worked out: correct sums pass and wrong ones do not', () => {
  const said = ['I pay $500 a month'];
  assert.deepEqual(unmatched('That is $6,000 a year, or $115 a week.', { said }), []);
  assert.deepEqual(unmatched('That is $7,000 a year.', { said }), [7000]);
  const split = ['rent $1,200, food $650, car $310'];
  assert.deepEqual(unmatched('$1,200 + $650 + $310 is $2,160.', { said: split }), []);
  assert.deepEqual(unmatched('$1,200 + $650 + $310 is $2,360.', { said: split }), [2360]);
  // The 30% rate and the 2% levy are charged together.
  assert.deepEqual(unmatched('At 30% plus the 2% Medicare levy, $2,000 more is about $640 of tax, so you keep $1,360.', { said: ['a $2,000 raise'] }), []);
  // A sum built on a rounded sum.
  assert.deepEqual(unmatched('183 packs at $45 is about $8,200 a year, or about $685 a month.', { said: ['$45 a pack'] }), []);
});

test('worked out: loan repayments and growth', () => {
  const loan = { said: ["I'm borrowing $20,000 at 9% over 5 years"] };
  assert.deepEqual(unmatched('About $415 a month, roughly $24,910 in total, so about $4,910 of interest.', loan), []);
  assert.deepEqual(unmatched('About $465 a month.', loan), [465]);
  assert.deepEqual(unmatched('Over five years $20,000 grows to $25,526 at 5%.', { said: ['$20,000'] }), []);
});

test('worked out: sums written out, and sums from the member data', () => {
  const raise = { said: ['a $2,000 raise'], grounding: 'HELP $400' };
  assert.deepEqual(unmatched('30% plus 2% of $2,000 is $640. $2,000 − $640 − $400 leaves $960.', raise), []);
  const own = { grounding: DATA, member: DATA };
  assert.deepEqual(unmatched('Three months of spending is $9,426.', own), []);
  assert.deepEqual(unmatched('Three months of spending is $9,900.', own), [9900]);
});

test('an earlier answer does not vouch for a figure', () => {
  const r = checkFigures('Your cash is $31,000.', { grounding: DATA, earlier: ['Your cash is $31,000.'] });
  assert.deepEqual([r.quoted, r.repeated, r.unmatched], [0, 1, []]);
});

test('bold, ranges and dates are read as they are meant', () => {
  assert.deepEqual(unmatched('You spend about **$3,100** a month.', { grounding: DATA }), []);
  for (const [text, want] of [['$411,386 to 6.25%', [411386]], ['$500 to 2.5 years', [500]], ['$1,000 – 30 June', [1000]]]) {
    assert.deepEqual(moneyIn(text).map((f) => f.value), want);
  }
  assert.deepEqual(unmatched('You owe $2,026.', { grounding: 'from 20 September 2026' }), [2026]);
});

// Round figures are the known weak spot (see the top of lib/figure-check.js), so this uses exact ones.
test('a wrong exact figure is seldom explained by chance, even among many numbers', () => {
  const reply = (x) => `You earn $83,000, spend $3,142 a month and hold $18,250. A loan at 6% over 25 years or 5.5% over 30 years, 12% super, 30% tax, 2% levy, 26 pays. That is $${x.toLocaleString('en-AU')} a year.`;
  let passed = 0;
  for (let x = 10037; x < 100000; x += 1000) if (!unmatched(reply(x), { grounding: DATA }).length) passed += 1;
  assert.ok(passed <= 13, `${passed} of 90 passed`);
});

test('an unmatched figure never supports another', () => {
  assert.deepEqual(unmatched('You have $31,000, so $15,500 each.', { grounding: DATA }), [31000, 15500]);
});

test('examples the answer says are examples are counted apart', () => {
  const r = checkFigures('For example, someone on $64,000 pays more. Your cash is $18,250.', { grounding: DATA });
  assert.deepEqual(r, { figures: 2, quoted: 1, worked: 0, example: 1, repeated: 0, unmatched: [] });
  assert.deepEqual(unmatched('If the premium falls by $180 a year, it pays off.', {}), []);
  assert.deepEqual(unmatched('For example, rent. You owe $64,000.', {}), [64000], 'only within that sentence');
});

test('the work is bounded on hostile text', () => {
  const values = Array.from({ length: 1500 }, (_, i) => 10007 + i * 7919);
  const reply = values.map((v, i) => `$${v} ${i % 97 + 3.1}% ${i % 390} years`).join(' ');
  const start = process.cpuUsage().user;
  for (const said of [values.slice(0, 20).join(' '), '$'.repeat(1e5), '1,'.repeat(1e5), '9'.repeat(1e5), '. '.repeat(1e5)]) {
    checkFigures(reply, { said: [said] });
    checkFigures(said, { grounding: said });
  }
  assert.ok((process.cpuUsage().user - start) / 1000 < 1500);
});

test('advisor: reports counts only and leaves the answer as it is', async (t) => {
  process.env.GATEWAY_BASE_URL = 'https://model.example.invalid';
  process.env.GATEWAY_API_KEY = 'fixture';
  process.env.GATEWAY_MODEL = 'm';
  process.env.GATEWAY_MODEL_VERIFIER = 'verifier';
  const gateway = require('../services/gateway');
  const advisor = require('../services/advisor');
  const answer = 'You pay $6,036 a year. Your secret figure is $77,123.';
  gateway._setFetchForTests(async (_url, init) => {
    const { model } = JSON.parse(init.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: model === 'verifier' ? '{"pass":true}' : answer } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  });
  const lines = [];
  for (const level of ['log', 'warn', 'error']) t.mock.method(console, level, (...a) => lines.push(a.map(String).join(' ')));
  try {
    assert.equal(await advisor.chat({ id: 0, name: 'Sam' }, {}, { hasData: false }, [{ role: 'user', content: 'I pay $503 a month' }], [], {}), answer);
  } finally { gateway._setFetchForTests(null); }
  assert.deepEqual(lines.filter((l) => l.includes('figure check')), ['[advisor] figure check: {"figures":2,"quoted":0,"worked":1,"example":0,"repeated":0,"unmatched":1}']);
  assert.doesNotMatch(lines.join('\n'), /77,?123|6,036|\$503/);
});
