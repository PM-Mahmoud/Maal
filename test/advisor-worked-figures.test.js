'use strict';
// HEL-424: the compensation waiting time is worked out in code, not by the model.
const test = require('node:test');
const assert = require('node:assert/strict');

for (const key of Object.keys(process.env)) if (/^(AZURE_OPENAI|ANTHROPIC|AI_|GATEWAY_|LLM_|DATABASE_URL)/.test(key)) delete process.env[key];

const { workedFigures, preclusionWeeks, dollarAmounts } = require('../lib/advisor-worked-figures');
const { getConstants } = require('../lib/au-constants');

const D = '2027-01-01';
const Q = "I'm about to settle a workers comp claim for $200,000, part of it for lost wages. Can I still get Centrelink?";

test('weeks are half the lump sum over the weekly limit, part weeks dropped', () => {
  const { singlePerFortnight } = getConstants(D).pensionIncomeCutOut;
  assert.equal(singlePerFortnight, 2701.4);
  assert.equal(preclusionWeeks(200000, singlePerFortnight), 74);
  assert.equal(preclusionWeeks(50000, singlePerFortnight), 18); // 18.5 weeks
  assert.equal(preclusionWeeks(300000, singlePerFortnight), 111);
  assert.equal(preclusionWeeks(2701.4 * 10, singlePerFortnight), 10); // an exact number of weeks
  for (const bad of [0, -5, 'abc', undefined]) assert.equal(preclusionWeeks(bad, singlePerFortnight), null);
  assert.equal(preclusionWeeks(200000, 0), null);
});

test('the limit matches the reviewed rule the member is shown', () => {
  const set = getConstants(D);
  const { text } = set.reviewedRules.find((r) => r.topic === 'Compensation payouts and Centrelink');
  assert.match(text, /about \$1,350 from 20 September 2026/);
  assert.match(text, /\$200,000 is about 74 weeks/);
  assert.equal(Math.floor(set.pensionIncomeCutOut.singlePerFortnight / 2), 1350);
});

test('dollar amounts are read however they are typed', () => {
  assert.deepEqual(dollarAmounts('$200,000 or $200k, 200 grand'), [200000]);
  assert.deepEqual(dollarAmounts('$1.2 million, $1.5m, 80,000 dollars'), [1200000, 1500000, 80000]);
  assert.deepEqual(dollarAmounts('I am 45, hurt in 2024, off work 12 months, postcode 2000'), []);
  assert.deepEqual(dollarAmounts('$450 a week'), []);
  assert.deepEqual(dollarAmounts('$200 000, AUD 210,000, $1.2 mill and $300,000.50'), [200000, 210000, 1200000, 300001]);
});

test('a compensation and Centrelink question gets the worked weeks', () => {
  const text = workedFigures([Q], D);
  assert.match(text, /Lump sum \$200,000: half is \$100,000, which gives 74 weeks\./);
  assert.match(text, /includes lost earnings/);
  // A follow-up with a new amount, and one with none.
  assert.match(workedFigures([Q, 'What if it was $300,000?'], D), /\$300,000: half is \$150,000, which gives 111 weeks/);
  assert.match(workedFigures([Q, 'Does that stop my wife getting it too?'], D), /74 weeks/);
});

test('the settlement is picked out from other amounts, or no figure is given', () => {
  const lines = (...qs) => (workedFigures(qs, D).match(/^- .*/gm) || []).join('|');
  assert.match(lines("I'm getting a workers comp settlement. Legal fees are $30,000, medical bills $20,000, I earned $70,000 a year, and the lump sum is $200,000. When can I get Centrelink?"), /^- Lump sum \$200,000[^|]*74 weeks\.$/);
  assert.match(lines(Q, 'What if I also had $5,000 in the bank?'), /^- Lump sum \$200,000/, 'an unrelated later amount does not replace it');
  assert.equal(lines('My workers comp payout is $200,000 or $250,000. What about Centrelink?'), '', 'two candidates: not guessed');
});

test('a court award or an earlier settlement gets no figure, because the sum is different', () => {
  for (const q of ['A court awarded me $400,000 compensation after a contested hearing, $200,000 of it for lost earnings. When can I get Centrelink?',
    'I settled my workers comp for $200,000 in May 2024. When can I get Centrelink?',
    'I settled my workers comp for $200,000 two years ago. When can I get Centrelink?']) assert.equal(workedFigures([q], D), '', q);
});

test('other questions, and dates past the limit, get nothing', () => {
  for (const q of ['I got a $90,000 redundancy payout. How much tax?', 'Can I get Centrelink with $200,000 in the bank?',
    'I got a compensation payout. Can I still get Centrelink?', '', undefined]) assert.equal(workedFigures([q], D), '', String(q));
  assert.equal(workedFigures(undefined, D), '');
  assert.equal(workedFigures([Q], '2027-03-20'), '');
  assert.equal(workedFigures([Q], '2026-09-19'), '');
  assert.notEqual(workedFigures([Q], '2027-03-19'), '');
});

test('the advisor and its checker both see the worked weeks, and quoting them is not a leak', async (t) => {
  const gateway = require('../services/gateway');
  const advisor = require('../services/advisor');
  if (!workedFigures([Q])) return; // the limit has lapsed: covered above
  let prompt = '';
  let checked = '';
  const answer = 'Half of the lump sum is $100,000, which gives about 74 weeks before most payments can start.';
  t.mock.method(gateway, 'hasAnyProvider', () => true);
  t.mock.method(gateway, 'completeAs', async (_role, messages) => { prompt = messages[0].content; return answer; });
  t.mock.method(gateway, 'verifyAndRevise', async ({ messages, draft }) => { checked = messages[0].content; return { text: draft, accepted: true, revised: false, issues: [] }; });
  const reply = await advisor.chat({ name: 'Sam' }, {}, null, [{ role: 'user', content: Q }], [], {});
  assert.equal(reply, answer);
  assert.match(prompt, /which gives 74 weeks/);
  assert.match(checked, /which gives 74 weeks/);
});
