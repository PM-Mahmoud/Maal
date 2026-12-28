'use strict';
// Deterministic tests for the Zakat calculator's server pieces: live metal
// prices (stubbed fetch, sanity checks, no hard-coded fallback) and the
// account prefill mapping.

const assert = require('assert');
const { getMetalPrices, _resetCache, GRAMS_PER_TROY_OUNCE } = require('../services/metal-prices');
const { buildPrefill, reminderEmail, saveHandler, updateHandler } = require('../services/zakat-api');

const json = (body, ok = true) => Promise.resolve({ ok, status: ok ? 200 : 500, json: async () => body });

(async () => {
  let passed = 0;
  const t = async (name, fn) => { await fn(); passed++; };

  await t('AUD spot quotes become AUD per gram', async () => {
    _resetCache();
    const fetchImpl = (url) => {
      if (url.endsWith('/XAU/AUD')) return json({ symbol: 'XAU', currency: 'AUD', price: 5755.71, updatedAt: '2026-12-10T01:00:00Z' });
      if (url.endsWith('/XAG/AUD')) return json({ symbol: 'XAG', currency: 'AUD', price: 69.86, updatedAt: '2026-12-10T01:00:00Z' });
      throw new Error('unexpected ' + url);
    };
    const p = await getMetalPrices({ fetchImpl, fresh: true });
    assert.strictEqual(p.gold.perGram, Math.round((5755.71 / GRAMS_PER_TROY_OUNCE) * 1000) / 1000);
    assert.strictEqual(p.gold.perGram, 185.05);
    assert.strictEqual(p.silver.perGram, 2.246);
    assert.strictEqual(p.gold.asOf, '2026-12-10T01:00:00.000Z');
  });

  await t('falls back to USD × ECB rate when the AUD quote fails', async () => {
    _resetCache();
    const fetchImpl = (url) => {
      if (url.includes('/AUD')) return json({}, false);
      if (url.endsWith('/XAU')) return json({ symbol: 'XAU', currency: 'USD', price: 3700, updatedAt: '2026-12-10T01:00:00Z' });
      if (url.endsWith('/XAG')) return json({ symbol: 'XAG', currency: 'USD', price: 45 });
      if (url.includes('frankfurter')) return json({ rates: { AUD: 1.5 } });
      throw new Error('unexpected ' + url);
    };
    const p = await getMetalPrices({ fetchImpl, fresh: true });
    assert.strictEqual(p.gold.perGram, Math.round((3700 * 1.5 / GRAMS_PER_TROY_OUNCE) * 1000) / 1000);
    assert.strictEqual(p.silver.asOf, null);
  });

  await t('a broken or implausible quote gives null, never a made-up price', async () => {
    _resetCache();
    const fetchImpl = (url) => {
      if (url.endsWith('/XAU/AUD')) return json({ symbol: 'XAU', currency: 'AUD', price: 5.75 }); // mis-scaled
      return Promise.reject(new Error('offline'));
    };
    const p = await getMetalPrices({ fetchImpl, fresh: true });
    assert.strictEqual(p.gold, null);
    assert.strictEqual(p.silver, null);
  });

  await t('prefill maps accounts to calculator lines', async () => {
    const out = buildPrefill({
      cash: [{ id: 1, institution: 'Commonwealth Bank', label: 'Everyday', balance: '4950', source: 'manual' }, { id: 2, label: 'Empty', balance: 0 }],
      investments: [{ id: 3, name: 'Australian shares ETF', ticker: 'VAS', kind: 'etf', value: '54082' }, { id: 4, name: 'Bitcoin', kind: 'crypto', value: 900 }],
      superAccounts: [{ id: 5, fund_name: 'Industry super fund', balance: '96400', source: 'manual' }],
      debts: [
        { id: 6, label: 'HECS-HELP', kind: 'hecs', balance: 14200 },
        { id: 7, label: 'Visa', kind: 'credit_card', balance: '1200' },
        { id: 8, label: 'Car loan', kind: 'car', balance: 9000, min_payment: 150 },
        { id: 9, label: 'Home loan', kind: 'mortgage', balance: 500000, min_payment: 3000 },
      ],
    });
    assert.deepStrictEqual(out.cash, [{ key: 'cash:1', label: 'Commonwealth Bank Everyday', sub: 'Added by you', amount: 4950 }]);
    assert.strictEqual(out.shares.length, 1);
    assert.strictEqual(out.shares[0].amount, 54082);
    assert.deepStrictEqual(out.left, []);
    assert.deepStrictEqual(out.crypto, [{ key: 'inv:4', label: 'Bitcoin', sub: 'Added by you', amount: 900 }]);
    assert.strictEqual(out.super[0].amount, 96400);
    assert.deepStrictEqual(out.debts.map((d) => [d.label, d.amount]), [['Visa', 1200], ['Car loan', 1800], ['Home loan', 36000]]);
  });

  await t('prefill names loans without a repayment and explains cash lines', async () => {
    const out = buildPrefill({
      cash: [{ id: 1, label: 'Joint', balance: 1250, owner: 'shared', include_in_net_worth: false }, { id: 2, label: 'Theirs', balance: 40000, owner: 'partner' }],
      debts: [{ id: 2, label: 'Personal loan', kind: 'other', balance: 9000, min_payment: 0 },
        { id: 4, label: 'HECS-HELP', kind: 'other', balance: 30000 }, { id: 5, label: 'Visa card', kind: 'other', balance: 700, owner: 'shared' }, { id: 6, label: 'Their card', kind: 'credit_card', balance: 90, owner: 'partner' }, { id: 3, label: 'Car loan', kind: 'car', balance: 15000, min_payment: 400 }],
    });
    assert.deepStrictEqual(out.noRepayment, ['Personal loan']);
    assert.deepStrictEqual(out.debts.map((d) => [d.label, d.amount]), [['Visa card', 700], ['Car loan', 4800]]);
    assert.strictEqual(out.debts[0].sub, 'Balance due now · Shared account');
    assert.strictEqual(out.debts[0].share, null);
    assert.ok(!('share' in out.debts[1]));
    assert.strictEqual(out.cash.length, 1);
    assert.strictEqual(out.cash[0].share, null); // the member says how much is theirs
    assert.deepStrictEqual(out.partner, ['Theirs', 'Their card']);
    assert.strictEqual(out.cash[0].sub, 'Added by you · Shared account · Not in your net worth, still counted');
  });

  await t('saving refuses a result with something missing and asks before replacing', async () => {
    const records = require('../db/zakat');
    const orig = { ...records };
    const calls = [];
    records.saveRecord = async (u, r) => { calls.push(['replace', u, r]); return { id: 1 }; };
    records.createRecord = async (u, r) => { calls.push(['create', u, r]); return r.zakatDate === '2025-06-01' ? null : { id: 2 }; };
    const post = async (body, userId = 7) => {
      const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
      await saveHandler({ session: { userId }, body }, res);
      return res;
    };
    const input = { zakatDate: '2026-06-01', cash: { extra: 90000 }, silverPrice: 3 };
    try {
      assert.strictEqual((await post({ input }, null)).code, 401);
      for (const bad of [{ zakatDate: '2999-01-01' }, { zakatDate: '1999-01-01' }, { cash: { extra: '-500' } },
        { gold: { by: 'weight', grams: 10 } }, { shares: { extra: 100, proxy: 'known' } },
        { cash: { items: [{ amount: 90000, share: 'half' }] } }]) {
        assert.strictEqual((await post({ input: { ...input, ...bad } })).code, 400, JSON.stringify(bad));
      }
      assert.strictEqual(calls.length, 0);
      assert.strictEqual((await post({ input })).code, 201);
      assert.strictEqual((await post({ input, ifExists: 'ask' })).code, 201);
      const clash = await post({ input: { ...input, zakatDate: '2025-06-01' }, ifExists: 'ask' });
      assert.deepStrictEqual([clash.code, clash.body.code], [409, 'date_exists']);
      assert.deepStrictEqual(calls.map((c) => [c[0], c[1]]), [['replace', 7], ['create', 7], ['create', 7]]);
      // The next date from long ago has passed, so no reminder is kept.
      await post({ input: { ...input, zakatDate: '2020-01-01' }, reminder: true });
      assert.strictEqual(calls[3][2].reminderOn, false);
    } finally { Object.assign(records, orig); }
  });

  await t('changing the date moves the next date and reminder with it', async () => {
    const records = require('../db/zakat');
    const orig = { ...records };
    let change = null;
    records.listRecords = async (u) => (u === 7 ? [{ id: 5, zakat_date: '2026-03-01', year_basis: 'lunar' }, { id: 4, zakat_date: '2025-12-01', year_basis: 'lunar' }] : []);
    records.updateRecord = async (u, id, c) => { change = c; if (c.dates.zakatDate === '2026-02-02') throw Object.assign(new Error('dup'), { code: '23505' }); return { id }; };
    const patch = async (userId, zakatDate) => {
      const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
      await updateHandler({ session: { userId }, params: { id: '5' }, body: { zakatDate } }, res);
      return res.code;
    };
    try {
      assert.strictEqual(await patch(8, '2026-01-10'), 404); // another member's year
      assert.strictEqual(await patch(7, '2999-01-10'), 400);
      assert.strictEqual(await patch(7, '2025-11-20'), 400); // would stop being the latest year
      assert.strictEqual(change, null);
      assert.strictEqual(await patch(7, '2026-01-10'), 200);
      assert.deepStrictEqual(change.dates, { zakatDate: '2026-01-10', nextZakatDate: '2026-12-30', remindOn: '2026-12-23' });
      assert.strictEqual(await patch(7, '2026-02-02'), 409);
    } finally { Object.assign(records, orig); }
  });

  await t('reminder email says how far away the date really is', async () => {
    const line = (from) => reminderEmail({ name: 'Alex', nextZakatDate: '2027-11-29', from }).text;
    assert.ok(line('2027-11-22').includes('one week from today'));
    assert.ok(line('2027-11-26').includes('3 days from today'));
    assert.ok(line('2027-11-28').includes('tomorrow'));
    assert.ok(line('2027-11-29').includes('29 Nov 2027, today'));
  });

  await t('reminder email names the date and carries the disclaimer', async () => {
    const m = reminderEmail({ name: 'Alex Morgan', nextZakatDate: '2027-11-29' });
    assert.strictEqual(m.subject, 'Your zakat date is 29 Nov 2027');
    assert.ok(m.text.includes('Hi Alex'));
    assert.ok(m.text.includes('HelloMaal does not provide financial advice.'));
  });

  await t('a zakat reminder is marked as sent only once its email has gone', async () => {
    const records = require('../db/zakat');
    const orig = { ...records };
    const marked = []; const keys = {};
    records.dueReminders = async () => ['a', 'b', null, 'd'].map((n, i) => (
      { id: i + 1, user_id: i + 10, email: n && `${n}@example.com`, name: 'M', next_zakat_date: '2027-11-29' }));
    records.markReminderSent = async (u, id) => { marked.push(`${u}:${id}`); };
    const send = async ({ to, idempotencyKey }) => {
      keys[to] = idempotencyKey;
      assert.ok(!marked.includes('10:1') || to !== 'a@example.com'); // not marked before the send
      if (to === 'b@example.com') throw new Error('mail down');
      if (to === 'd@example.com') throw Object.assign(new Error('used'), { status: 409, providerError: 'invalid_idempotent_request' });
    };
    const { sendDueReminders } = require('../services/zakat-api');
    const origErr = console.error; console.error = () => {};
    try {
      assert.deepStrictEqual(await sendDueReminders({ send, shouldStop: () => true }), { sent: 0, failed: 0 });
      assert.deepStrictEqual(await sendDueReminders({ send }), { sent: 2, failed: 1 });
      assert.deepStrictEqual(marked, ['10:1', '13:4']); // 'd' had already gone out
      assert.strictEqual(keys['a@example.com'], 'zakat-reminder-1-2027-11-29'); // the same on any day
    } finally { console.error = origErr; Object.assign(records, orig); }
  });

  await t('reminder schedule runs in production only and can be turned off', async () => {
    const sched = require('../services/zakat-reminder-scheduler');
    assert.strictEqual(sched.start({ env: { NODE_ENV: 'development' } }), false);
    assert.strictEqual(sched.start({ env: { NODE_ENV: 'production', ZAKAT_REMINDERS: 'off' } }), false);
    assert.strictEqual(sched.start({ env: { NODE_ENV: 'production' } }), true);
    sched.stop();
    let calls = 0;
    const slow = () => new Promise((res) => { calls++; setTimeout(() => res({ sent: 0, failed: 0 }), 10); });
    const [a, b] = await Promise.all([sched.sweep({ sendDueReminders: slow }), sched.sweep({ sendDueReminders: slow })]);
    assert.strictEqual(calls, 1); // overlapping sweeps don't run twice
    assert.deepStrictEqual(a, { sent: 0, failed: 0 });
    assert.strictEqual(b, null);
  });

  console.log(`zakat-api: ${passed} tests passed`);
})().catch((e) => { console.error(e); process.exit(1); });
