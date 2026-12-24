'use strict';

const assert = require('assert');
const { summarise, formatTable } = require('../lib/bankfeed-compare');
const { createBankfeedSync } = require('../services/bankfeed-sync');
const mapping = require('../lib/bankfeed-a-mapping');

(async () => {
  const now = new Date('2026-03-31T00:00:00Z');
  const s = summarise({
    now,
    accounts: [{ balance_as_of: '2026-03-30T12:00:00Z' }, { balance_as_of: null }],
    transactions: [
      { post_date: '2026-03-10', merchant: 'M', category: 'C' },
      { post_date: '2026-02-01', merchant: null, category: null },
      { post_date: '2025-01-01', merchant: 'M', category: 'C' },
    ],
    latenciesMs: [30, 10, 20], errors: ['transactions:500'],
  });
  assert.equal(s.transactions_last_window, 2);
  assert.deepStrictEqual(s.date_range, { from: '2026-02-01', to: '2026-03-10' });
  assert.equal(s.pct_with_merchant, 50);
  assert.equal(s.balance_freshness_hours, 12);
  assert.equal(s.balances_with_timestamp, 50);
  assert.deepStrictEqual(s.latency_ms, { median: 20, max: 30 });
  assert.equal(s.errors, 1);
  assert.deepStrictEqual(summarise({ now }).date_range, null);
  assert.ok(!JSON.stringify(s).includes('"M"'), 'no descriptive data in output');
  assert.match(formatTable({ 'bankfeed-a': s, 'bankfeed-b': { skipped: 'x' } }), /skipped/);

  // generic sync: maps, persists via fence, and refreshes once on 401
  let calls = 0;
  const saved = {};
  const upserts = [];
  const sync = createBankfeedSync({
    providerId: 'bankfeed-a', mapping,
    adapter: {
      refreshTokens: async () => ({ access_token: 'new' }),
      getAccounts: async (c) => { calls++; if (c.access_token === 'old') { const e = new Error('401'); e.status = 401; throw e; } return [{ account_id: 'a1', display_name: 'X' }]; },
      getBalance: async () => ({ current_balance: '10' }),
      getTransactions: async () => [{ transaction_id: 't1', amount: '-3', posting_date_time: '2026-03-01T00:00:00Z' }, { amount: '1' }],
    },
    store: { replaceAccounts: async (u, a) => { saved.accounts = [u, a.length]; }, upsertTransactions: async (u, t, o) => { saved.tx = [u, t.length]; saved.refs = o.accountReferences; } },
    connectionStore: { getConnection: async (u, p) => { assert.equal(p, 'bankfeed-a'); return { access_token: 'old', provider_user_id: 'eu' }; }, updateTokens: async (u, p, t) => upserts.push([u, p, t.access_token]) },
  });
  const summary = await sync(5);
  assert.deepStrictEqual(summary, { accounts: 1, transactions: 1 });
  // one transaction failed mapping, so a1's window is incomplete: no stale-row cleanup for it
  assert.deepStrictEqual(saved, { accounts: [5, 1], tx: [5, 1], refs: [] });
  assert.deepStrictEqual(upserts, [[5, 'bankfeed-a', 'new']]);
  assert.equal(calls, 2);

  // the member disconnected while the import was running: stop, don't bring the connection back
  await assert.rejects(() => createBankfeedSync({
    providerId: 'bankfeed-a', mapping, store: {},
    adapter: { refreshTokens: async () => ({ access_token: 'new' }) },
    connectionStore: { getConnection: async () => ({ access_token: 'old', token_expires_at: new Date(0) }), updateTokens: async () => false },
  })(5), /No bankfeed-a provider connection/);

  // every transaction maps: the account is eligible for stale-row cleanup
  const complete = {};
  await createBankfeedSync({
    providerId: 'bankfeed-a', mapping,
    adapter: {
      refreshTokens: async () => ({}),
      getAccounts: async () => [{ account_id: 'a1', display_name: 'X' }],
      getBalance: async () => ({ current_balance: '10' }),
      getTransactions: async () => [{ transaction_id: 't1', amount: '-3', posting_date_time: '2026-03-01T00:00:00Z' }],
    },
    store: { replaceAccounts: async () => {}, upsertTransactions: async (u, t, o) => { complete.refs = o.accountReferences; } },
    connectionStore: { getConnection: async () => ({ access_token: 'ok', provider_user_id: 'eu' }), upsertConnection: async () => {} },
  })(5);
  assert.equal(complete.refs.length, 1);
  // history that loads in stages: clean up only after the oldest row returned, never for an empty account
  const staged = {};
  await createBankfeedSync({
    providerId: 'bankfeed-a', mapping,
    adapter: {
      loadsHistoryInStages: true,
      getAccounts: async () => [{ account_id: 'a1' }, { account_id: 'empty' }],
      getBalance: async () => ({ current_balance: '10' }),
      getTransactions: async (c, id) => (id === 'a1' ? [
        { transaction_id: 't2', amount: '-3', posting_date_time: '2026-07-10T00:00:00Z' },
        { transaction_id: 't1', amount: '-3', posting_date_time: '2026-06-30T00:00:00Z' },
      ] : []),
    },
    store: { replaceAccounts: async () => {}, upsertTransactions: async (u, t, o) => Object.assign(staged, o) },
    connectionStore: { getConnection: async () => ({ access_token: 'ok' }) },
  })(5);
  assert.deepStrictEqual(staged.accountReferences, ['bankfeed-a:a1']);
  assert.deepStrictEqual(staged.accountWindowStarts, { 'bankfeed-a:a1': '2026-07-01' });

  // all accounts' transactions in one request: each row goes to its own account,
  // and rows of an account that isn't shared are left out
  const row = (id, account) => ({ transaction_id: id, account_id: account, amount: '-3', posting_date_time: '2026-07-10T00:00:00Z' });
  const importAll = async (getAllTransactions) => {
    const order = [];
    const run = createBankfeedSync({
      providerId: 'bankfeed-a', mapping,
      adapter: {
        getAccounts: async () => [{ account_id: 'a1' }, { account_id: 'a2' }],
        getBalance: async () => ({ current_balance: '10' }),
        getTransactions: async () => { throw new Error('one by one'); },
        getAllTransactions: async (...args) => { order.push('asked'); return getAllTransactions(...args); },
      },
      store: {
        replaceAccounts: async (u, a) => { order.push(`accounts ${a.length}`); },
        upsertTransactions: async (u, t, o) => { order.push(t.map((x) => [x.provider_id, x.account_reference]), o.accountReferences); },
      },
      connectionStore: { getConnection: async () => ({ access_token: 'ok' }) },
    });
    let error = null;
    await run(5).catch((e) => { error = e.message; });
    return { order, error };
  };
  const good = await importAll(async () => [row('t1', 'a1'), row('t2', 'a2'), row('t3', 'a2'), row('t4', 'gone')]);
  assert.equal(good.error, null);
  assert.deepStrictEqual(good.order.slice(0, 2), ['accounts 2', 'asked'], 'accounts are saved before the slow request');
  assert.deepStrictEqual(good.order[2].map((x) => x[1]), ['bankfeed-a:a1', 'bankfeed-a:a2', 'bankfeed-a:a2']);
  assert.deepStrictEqual(good.order[3], ['bankfeed-a:a1', 'bankfeed-a:a2']);
  for (const odd of [row('t2', undefined), row('t2', null), row('t2', ''), null]) {
    assert.deepStrictEqual((await importAll(async () => [row('t1', 'a1'), odd])).order[3], [], 'a row with no account: nothing is cleaned up');
  }
  // transactions that never arrive fail the import, so it is tried again, but the accounts stay
  assert.deepStrictEqual(await importAll(async () => { throw new Error('timeout'); }), { order: ['accounts 2', 'asked'], error: 'timeout' });

  console.log('✓ comparison summary and generic sync');
})().catch((e) => { console.error(e); process.exit(1); });
