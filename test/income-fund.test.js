'use strict';
// Services → Income fund helpers (shared/income-fund.mjs) and the services API
// (services/services-api.js): holding maths, month steps, chart scale, link
// safety, and waitlist handlers scoped to the signed-in user.
const assert = require('node:assert/strict');
const test = require('node:test');

const lib = import('../shared/income-fund.mjs');

test('annualise compounds a gain over the days held', async () => {
  const { annualise } = await lib;
  // $341.20 on $10,000 over 182 days ≈ 6.96% p.a.
  assert.equal(annualise(341.2, 10000, 182).toFixed(2), '6.96');
  // A full year is the plain return.
  assert.equal(annualise(700, 10000, 365).toFixed(4), '7.0000');
  assert.equal(annualise(-500, 10000, 365).toFixed(4), '-5.0000');
  assert.equal(annualise(100, 0, 30), null);
  assert.equal(annualise(100, 1000, 0), null);
  assert.equal(annualise(-2000, 1000, 30), -100);
});

test('summariseHolding coerces string money and works out returns', async () => {
  const { summariseHolding } = await lib;
  const h = summariseHolding({
    asAt: '2026-11-30', startDate: '2026-06-01', invested: '10000.00', value: '10341.20',
    incomePaid: '318.60', reinvested: '0', unitsHeld: '10120.5', unitPrice: '0.99',
    months: [{ month: '2026-07', value: '10050', income: '53.4' }, { month: '2026-06', value: '10000', income: '52.1' }, { month: 'bad', value: 1, income: 1 }],
  });
  assert.equal(h.invested, 10000);
  assert.equal(h.value, 10341.2);
  assert.equal(h.growth, 341.2);          // not "10341.2010000" string concat
  assert.equal(h.totalGain, 341.2);
  assert.equal(h.incomeTotal, 318.6);
  assert.equal(h.incomeReturnPa.toFixed(2), '6.49');
  assert.equal(h.totalReturnPa.toFixed(2), '6.96'); // 182 days, 1 Jun to 30 Nov
  assert.deepEqual(h.months.map((m) => m.month), ['2026-06', '2026-07']);
  assert.equal(h.unitPriceDate, '2026-11-30');
  assert.equal(h.incomeAccount, null);
  assert.equal(summariseHolding(null), null);
  assert.equal(summariseHolding({ invested: 1 }), null);
});

test('month steps follow the Sydney calendar date', async () => {
  const { monthStep, stepDates, sydneyDate, daysInMonth } = await lib;
  assert.equal(monthStep('2026-12-01'), 0);
  assert.equal(monthStep('2026-12-10'), 0);
  assert.equal(monthStep('2026-12-11'), 1);
  assert.equal(monthStep('2026-12-21'), 2);
  assert.deepEqual(stepDates('2026-12-15'), ['1–10 Dec', '11–20 Dec', '21–31 Dec']);
  assert.deepEqual(stepDates('2027-02-03'), ['1–10 Feb', '11–20 Feb', '21–28 Feb']);
  assert.equal(daysInMonth('2028-02-01'), 29);
  // 14:00 UTC on 30 Nov is already 1 Dec in Sydney (AEDT, UTC+11).
  assert.equal(sydneyDate(new Date('2026-11-30T14:00:00Z')), '2026-12-01');
});

test('chartScale covers the values in four round steps', async () => {
  const { chartScale } = await lib;
  const s = chartScale([10000, 10055.4, 10341.2]);
  assert.equal(s.step, 100);
  assert.equal(s.min, 10000);
  assert.equal(s.max, 10400);
  const flat = chartScale([5000, 5000]);
  assert.ok(flat.max > flat.min);
});

test('safeHttpsUrl only keeps https links', async () => {
  const { safeHttpsUrl } = await lib;
  assert.equal(safeHttpsUrl('https://example.com/a?ref=1'), 'https://example.com/a?ref=1');
  assert.equal(safeHttpsUrl('http://example.com'), null);
  assert.equal(safeHttpsUrl('javascript:alert(1)'), null);
  assert.equal(safeHttpsUrl(''), null);
  assert.equal(safeHttpsUrl(undefined), null);
});

// ---- services API with stubbed db ----
function stubModule(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
function res() {
  return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
}

test('waitlist handlers are scoped to the session user and dedupe', async () => {
  const rows = [];
  stubModule('../db/feedback', {
    addFeedback: async (userId, message, page) => { rows.push({ userId, message, page }); },
    listServiceInterest: async (userId) => rows.filter((r) => r.userId === userId).map((r) => r.message.slice(19)),
  });
  stubModule('../db/users', { findUserById: async (id) => ({ id, email: `u${id}@example.com` }) });
  const sent = [];
  stubModule('../services/email', { sendTeamNotification: async (m) => { sent.push(m); } });
  delete require.cache[require.resolve('../services/services-api')];
  const api = require('../services/services-api');

  let r = res();
  await api.joinHandler({ session: {}, body: { service: 'tax' } }, r);
  assert.equal(r.code, 401);

  r = res();
  await api.joinHandler({ session: { userId: 7 }, body: { service: 'brokerage' } }, r);
  assert.equal(r.code, 400);

  r = res();
  await api.joinHandler({ session: { userId: 7 }, body: { service: 'tax', page: '/app/services/tax' } }, r);
  assert.deepEqual(r.body, { joined: true, service: 'tax', email: 'u7@example.com' });
  r = res();
  await api.joinHandler({ session: { userId: 7 }, body: { service: 'tax' } }, r);
  assert.equal(rows.length, 1, 'joining twice adds one row');
  assert.equal(rows[0].message, '[service-interest] tax');
  assert.equal(sent.length, 1);

  r = res();
  await api.waitlistHandler({ session: { userId: 7 } }, r);
  assert.deepEqual(r.body.joined, ['tax']);
  // Credit score is kept per member too, not in the browser.
  r = res();
  await api.joinHandler({ session: { userId: 7 }, body: { service: 'credit-score' } }, r);
  assert.equal(r.body.joined, true);
  r = res();
  await api.waitlistHandler({ session: { userId: 7 } }, r);
  assert.deepEqual(r.body.joined, ['tax', 'credit-score']);
  r = res();
  await api.waitlistHandler({ session: { userId: 8 } }, r);
  assert.deepEqual(r.body.joined, [], 'another user sees nothing');
});

test('income fund endpoint has no holding yet and only https partner links', async () => {
  const api = require('../services/services-api');
  const before = { a: process.env.INCOME_FUND_APPLY_URL, p: process.env.INCOME_FUND_PDS_URL };
  process.env.INCOME_FUND_APPLY_URL = 'https://partner.example/apply?ref=hm';
  process.env.INCOME_FUND_PDS_URL = 'http://partner.example/pds';
  try {
    let r = res();
    await api.incomeFundHandler({ session: {} }, r);
    assert.equal(r.code, 401);
    r = res();
    await api.incomeFundHandler({ session: { userId: 1 } }, r);
    assert.deepEqual(r.body, { holding: null, applyUrl: 'https://partner.example/apply?ref=hm', pdsUrl: null });
  } finally {
    if (before.a === undefined) delete process.env.INCOME_FUND_APPLY_URL; else process.env.INCOME_FUND_APPLY_URL = before.a;
    if (before.p === undefined) delete process.env.INCOME_FUND_PDS_URL; else process.env.INCOME_FUND_PDS_URL = before.p;
  }
});
