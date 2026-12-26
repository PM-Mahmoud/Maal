'use strict';
// Scheduled payments and direct debits from the bank: raw rows to stored rows,
// stored rows to what the Recurring page shows, and what one import does with them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mapPaymentPlans } = require('../lib/bankfeed-a-mapping');
const { presentPlans } = require('../lib/bankfeed-payment-plans');
const { createBankfeedSync } = require('../services/bankfeed-sync');

const scheduled = (extra = {}) => ({
  scheduled_payment_id: 's1', nickname: 'Rent', status: 'ACTIVE', from: { account_id: 'a1' },
  payment_set: [{ to: { to_u_type: 'domestic' }, amount: '1950.005' }],
  recurrence: {
    next_payment_date: '2027-01-05', recurrence_u_type: 'intervalSchedule',
    interval_schedule: { intervals: [{ interval: 'P1M', day_in_interval: 'P5D' }], final_payment_date: '2027-06-05' },
  },
  ...extra,
});
const mapOne = (row) => mapPaymentPlans({ scheduled: [row], direct_debit: [] }).scheduled[0];

test('a repeating payment keeps its amount, dates and how often', () => {
  assert.deepEqual(mapOne(scheduled()), {
    kind: 'scheduled', account_reference: 'bankfeed-a:a1', name: 'Rent', amount: 1950.01, currency: 'AUD',
    next_date: '2027-01-05', last_date: null, final_date: '2027-06-05', frequency: 'monthly', skip_next: false,
  });
});

test('how often: every interval the standard allows, or "other"', () => {
  const every = (...list) => mapOne(scheduled({ recurrence: { interval_schedule: { intervals: list.map((interval) => ({ interval })) } } })).frequency;
  assert.deepEqual(['P1W', 'P7D', 'P14D', 'P2W', 'P1M', 'P3M', 'P6M', 'P1Y', 'P12M', 'P5D'].map((i) => every(i)),
    ['weekly', 'weekly', 'fortnightly', 'fortnightly', 'monthly', 'quarterly', 'half_yearly', 'yearly', 'yearly', 'other']);
  assert.equal(every('P1M', 'P1M'), 'other', 'twice a month is not "monthly"');
  const once = mapOne(scheduled({ recurrence: { once_off: { payment_date: '2027-02-01' } } }));
  assert.deepEqual([once.frequency, once.next_date], ['once', '2027-02-01']);
  assert.equal(mapOne(scheduled({ recurrence: { last_week_day: { interval: 'P1M', last_week_day: 'FRI' } } })).frequency, 'monthly');
});

test('a row shaped like the sandbox sends it (24 Dec 2026, values made up)', () => {
  assert.deepEqual(mapOne({
    fiskil_id: 'bank_sp_0', institution_id: '1', arrangement_id: 'r1', scheduled_payment_id: 's1', status: 'ACTIVE',
    from: { account_id: 'a1' }, nickname: 'Sam Example', payee_reference: 'Rent for Unit 2', payer_reference: 'Rent',
    payment_set: [{
      amount: '20000.00', currency: 'AUD',
      to: { to_utype: 'domestic', nickname: 'Landlord', payee_reference: 'Rent', domestic: { payee_account_u_type: 'account', account: { account_name: 'Example Realty', bsb: '000000', account_number: '1234567890' } } },
    }],
    recurrence: { recurrence_utype: 'onceOff', next_payment_date: '2027-01-11T13:30:00Z', once_off: { payment_date: '2027-01-11T13:30:00Z' } },
  }), {
    kind: 'scheduled', account_reference: 'bankfeed-a:a1', name: 'Sam Example', amount: 20000, currency: 'AUD',
    next_date: '2027-01-12', last_date: null, final_date: null, frequency: 'once', skip_next: false,
  });
});

test('an amount is shown only when it is known', () => {
  const amount = (parts) => mapOne(scheduled({ payment_set: parts })).amount;
  assert.equal(amount([{ amount: '0.10' }, { amount: '0.20' }]), 0.3);
  assert.equal(amount([{ is_amount_calculated: true, amount: '10' }]), null);
  assert.equal(amount([{ amount: '10' }, {}]), null);
  assert.equal(amount([{ amount: '10', currency: 'USD' }, { amount: '10' }]), null);
  assert.equal(amount(undefined), null);
});

test('a stopped payment is dropped and a skipped one is marked', () => {
  assert.equal(mapOne(scheduled({ status: 'INACTIVE' })), undefined);
  assert.equal(mapOne(scheduled({ from: {} })), undefined);
  assert.equal(mapOne(scheduled({ status: 'SKIP' })).skip_next, true);
});

test('names never carry account, card or biller numbers', () => {
  const nameOf = (to) => mapOne(scheduled({ nickname: '', payment_set: [{ to }] })).name;
  assert.equal(nameOf({ domestic: { account: { account_name: 'J Citizen', bsb: '062000', account_number: '12345678' } } }), 'J Citizen');
  assert.equal(nameOf({ biller: { biller_name: 'City Council', crn: '998877665544' } }), 'City Council');
  assert.equal(nameOf({ domestic: { card: { card_number: 'xxxx1234' } } }), 'Scheduled payment');
  const cleaned = (nickname) => mapOne(scheduled({ nickname })).name;
  assert.equal(cleaned('Transfer 062-000  1234  5678'), 'Transfer');
  assert.equal(cleaned('Card 4111.1111.1111.1111'), 'Card');
  assert.equal(cleaned('Visa 1234/5678/9012 gym'), 'Visa gym');
  assert.equal(cleaned('Unit 12 rent 2027'), 'Unit 12 rent 2027');
  assert.equal(cleaned(`a\u0000b${'😀'.repeat(200)}`), `a b${'😀'.repeat(117)}`, 'no control characters, and no half emoji');
});

test('odd values from the bank become unknown, never a row the database refuses', () => {
  const odd = mapOne(scheduled({
    payment_set: [null, { amount: '9999999999999' }],
    recurrence: { next_payment_date: '2027-02-30', interval_schedule: { intervals: [null], final_payment_date: 'soon' } },
  }));
  assert.deepEqual([odd.amount, odd.next_date, odd.final_date, odd.frequency], [null, null, null, 'other']);
  assert.deepEqual(mapPaymentPlans({ scheduled: [null, {}], direct_debit: [null, {}] }), { scheduled: [], direct_debit: [] });
});

test('direct debits: company, last amount and the Sydney day it was taken', () => {
  const { direct_debit: rows, scheduled: none } = mapPaymentPlans({ scheduled: null, direct_debit: [
    { account_id: 'a1', authorised_entity: { description: 'AGL Energy', abn: '1' }, last_debit_amount: '-132.55', last_debit_date_time: '2026-12-11T20:00:00Z' },
    { account_id: 'a1', authorised_entity: { financial_institution: 'NAB' } },
    { account_id: 'a1', authorised_entity: {} },
  ] });
  assert.deepEqual(rows.map((r) => [r.name, r.amount, r.last_date]), [['AGL Energy', 132.55, '2026-12-12'], ['NAB', null, null]]);
  assert.equal(none, null, 'a list that could not be read is not an empty one');
});

test('the page leaves out finished payments and never shows a past date as the next one', () => {
  const row = (id, extra) => ({ id, kind: 'scheduled', name: `p${id}`, amount: '10.50', currency: 'AUD', next_date: null, last_date: null, final_date: null, frequency: 'monthly', skip_next: false, ...extra });
  const out = presentPlans([
    row(1, { next_date: '2027-02-01' }),
    row(2, { next_date: '2026-12-25' }),
    row(3, { next_date: '2026-12-24' }),
    row(4, { next_date: '2026-12-24', frequency: 'once' }),
    row(5, { final_date: '2026-12-01' }),
    row(6, { next_date: '2026-12-25', frequency: 'once', amount: null }),
    row(7, { kind: 'direct_debit', last_date: '2026-11-01' }),
    row(8, { kind: 'direct_debit', last_date: '2026-12-01' }),
    row(9, { kind: 'direct_debit' }),
  ], '2026-12-25');
  assert.deepEqual(out.scheduled.map((r) => [r.id, r.next_date, r.amount]),
    [['2', '2026-12-25', 10.5], ['6', '2026-12-25', null], ['1', '2027-02-01', 10.5], ['3', null, 10.5]]);
  assert.deepEqual(out.direct_debits.map((r) => r.id), ['8', '7', '9']);
});

test('an account that can\'t cover its next scheduled payments is named, with what is due by the day it runs out', () => {
  const pay = (id, next_date, amount, extra) => ({ id, kind: 'scheduled', name: 'p', amount, currency: 'AUD', next_date, frequency: 'once', skip_next: false, account_label: 'Everyday', cash_id: 7, account_balance: '46.00', account_currency: 'AUD', ...extra });
  const short = (rows) => presentPlans(rows, '2026-12-25').shortfalls;
  assert.deepEqual(short([pay(1, '2027-01-11', '20000.00'), pay(2, '2027-01-11', '20000.00'), pay(3, '2027-01-20', '5.00'), pay(4, '2026-12-30', '10.10')]),
    [{ id: '7', account: 'Everyday', balance: 46, due: 40010.1, by: '2027-01-11' }]);
  assert.deepEqual(short([pay(1, '2027-01-11', '46.00')]), [], 'just enough');
  for (const none of [{ next_date: '2027-03-20' }, { skip_next: true }]) assert.deepEqual(short([pay(1, '2027-01-11', '50.00', { account_balance: '-45.10', ...none })]), [], 'overdrawn, but nothing due');
  // Repeats inside the 31 days count, a skipped one doesn't, and none after the last.
  const weekly = (extra) => short([pay(1, '2027-01-01', '20.00', { frequency: 'weekly', ...extra })]).map((s) => [s.due, s.by]);
  assert.deepEqual(weekly(), [[60, '2027-01-15']]);
  assert.deepEqual(weekly({ skip_next: true }), [[60, '2027-01-22']]);
  assert.deepEqual(weekly({ final_date: '2027-01-08' }), []);
  assert.deepEqual(short([pay(1, '2026-12-25', '30.00', { frequency: 'monthly' })]).map((s) => [s.due, s.by]), [[60, '2027-01-25']]);
  assert.deepEqual(short([pay(1, '2026-12-25', '30.00', { frequency: 'quarterly' })]), []);
  for (const extra of [{ skip_next: true }, { currency: 'USD' }, { account_currency: 'USD' }, { cash_id: null }, { account_balance: null }, { next_date: '2026-12-24' }, { next_date: '2027-01-26' }, { next_date: null }, { amount: null }, { kind: 'direct_debit' }]) {
    assert.deepEqual(short([pay(1, '2027-01-11', '20000.00', extra)]), [], JSON.stringify(extra));
  }
});

test('an import saves them for the accounts still shared, and never fails because of them', async (t) => {
  const saved = [];
  const runImport = (getPaymentPlans, options) => createBankfeedSync({
    providerId: 'bankfeed-a',
    mapping: require('../lib/bankfeed-a-mapping'),
    connectionStore: { getConnection: async () => ({ id: 4, access_token: 't' }) },
    adapter: {
      getAccounts: async () => [{ account_id: 'a1' }],
      getBalance: async () => ({ current_balance: '1' }),
      getTransactions: async () => [],
      ...(getPaymentPlans ? { getPaymentPlans } : {}),
    },
    store: {
      replaceAccounts: async () => {},
      upsertTransactions: async () => {},
      replacePaymentPlans: async (...args) => { saved.push(args); if (args[1].scheduled.length === 0) throw new Error('refused'); },
    },
  })(9, options);
  await runImport(async () => ({ scheduled: [scheduled()], direct_debit: null }));
  assert.equal(saved.length, 1);
  const [userId, plans, options] = saved[0];
  assert.deepEqual([userId, plans.scheduled.length, plans.direct_debit, options], [9, 1, null, { connectionId: 4, accountReferences: ['bankfeed-a:a1'] }]);
  await runImport(null);
  assert.equal(saved.length, 1, 'a provider without these is left alone');
  const logged = t.mock.method(console, 'error', () => {});
  const fails = [async () => { throw new Error('no answer'); }, async () => ({ scheduled: [], direct_debit: [] })];
  for (const fail of fails) assert.equal((await runImport(fail)).accounts, 1);
  assert.equal(logged.mock.callCount(), 2);

  // The third write is this one. The bank is read outside the fence, a fence that
  // can't be taken is not fatal, and an import that lost its job still stops.
  let fenced = false;
  const fence = (thirdError) => { let calls = 0; return { withFence: async (write) => {
    calls += 1;
    if (calls === 3 && thirdError) throw thirdError;
    fenced = true;
    try { return await write(); } finally { fenced = false; }
  } }; };
  const read = async () => { assert.equal(fenced, false); return { scheduled: [scheduled()], direct_debit: null }; };
  await runImport(read, fence());
  assert.equal(saved.length, 3);
  assert.equal((await runImport(read, fence(new Error('lock timeout')))).accounts, 1);
  for (const code of ['JOB_LEASE_LOST', 'IMPORT_SUPERSEDED']) {
    await assert.rejects(runImport(read, fence(Object.assign(new Error(code), { code }))), { code });
  }
});
