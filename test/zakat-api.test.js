'use strict';
// Deterministic tests for the Zakat calculator's server pieces: live metal
// prices (stubbed fetch, sanity checks, no hard-coded fallback) and the
// account prefill mapping.

const assert = require('assert');
const { getMetalPrices, _resetCache, GRAMS_PER_TROY_OUNCE } = require('../services/metal-prices');
const { buildPrefill, reminderEmail } = require('../services/zakat-api');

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
    assert.deepStrictEqual(out.left, ['Bitcoin']);
    assert.strictEqual(out.super[0].amount, 96400);
    assert.deepStrictEqual(out.debts.map((d) => [d.label, d.amount]), [['Visa', 1200], ['Car loan', 1800], ['Home loan', 36000]]);
  });

  await t('reminder email names the date and carries the disclaimer', async () => {
    const m = reminderEmail({ name: 'Alex Morgan', nextZakatDate: '2027-11-29' });
    assert.strictEqual(m.subject, 'Your zakat date is 29 Nov 2027');
    assert.ok(m.text.includes('Hi Alex'));
    assert.ok(m.text.includes('HelloMaal does not provide financial advice.'));
  });

  console.log(`zakat-api: ${passed} tests passed`);
})().catch((e) => { console.error(e); process.exit(1); });
