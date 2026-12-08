'use strict';

// Aikido wealth fixes: owner-aware household aggregation, provider-mirrored
// rows read-only in the generic handler, Lunch Flow malformed-response and
// household-ownership safety, and certification reset on manifest replacement.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { summarizeCanonicalSnapshot, summarizeCanonicalAllocation } = require('../lib/canonical-wealth');
const pool = require('../db/pool');
const router = require('../routes/api');

const val = (userId, amountMinor, extra = {}) => ({
  user_id: userId, subjectType: 'financial_account', subjectKey: 'financial_account:shared',
  classification: 'cash', amountMinor, currency: 'AUD', asOf: '2026-01-01T00:00:00Z', ...extra,
});
const own = (userId, percent) => ({
  user_id: userId, subjectType: 'financial_account', subjectKey: 'financial_account:shared', ownershipPercent: percent,
});

test('household summary keeps each owner\'s valuation and ownership share separate', () => {
  const summary = summarizeCanonicalSnapshot({
    valuations: [val(1, 100000), val(2, 50000)],
    ownershipInterests: [own(1, 50), own(2, 100)],
  });
  // owner 1: $1000 x 50% + owner 2: $500 x 100%. Merging owners would drop one valuation.
  assert.equal(summary.cashTotal, 1000);
});

test('household allocation applies each owner\'s own share', () => {
  const holdingVal = (userId, amountMinor) => ({
    user_id: userId, subjectType: 'holding', subjectKey: 'holding:1', classification: 'investment',
    amountMinor, currency: 'AUD', asOf: '2026-01-01T00:00:00Z',
  });
  const result = summarizeCanonicalAllocation({
    holdings: [{ id: 1, instrument_type: 'etf' }],
    valuations: [holdingVal(1, 100000), holdingVal(2, 100000)],
    ownershipInterests: [
      { user_id: 1, subjectType: 'holding', subjectKey: 'holding:1', ownershipPercent: 50 },
      { user_id: 2, subjectType: 'holding', subjectKey: 'holding:1', ownershipPercent: 25 },
    ],
  });
  assert.equal(result[0].value, 750);
});

const tableHandler = router.stack.find(({ route }) => route?.path === '/v1/:table').route.stack[0].handle;
async function call(request) {
  const response = { statusCode: 200, body: undefined };
  await tableHandler({ session: { userId: 7 }, query: {}, body: {}, ...request }, {
    status(code) { response.statusCode = code; return this; },
    json(body) { response.body = body; return this; },
  });
  return response;
}
function record(t) {
  const calls = [];
  t.mock.method(pool, 'query', async (sql, values) => { calls.push({ sql, values }); return { rows: [{ id: 1 }] }; });
  return calls;
}

test('generic handler excludes provider-mirrored rows from edits and deletes', async (t) => {
  const calls = record(t);
  await call({ method: 'PATCH', params: { table: 'cash_accounts' }, query: { filter: 'id=eq.5' }, body: { balance: 1 } });
  await call({ method: 'DELETE', params: { table: 'investments' }, query: { filter: 'id=eq.5' } });
  assert.match(calls[0].sql, /NOT IN \('basiq', 'lunchflow'\)/);
  assert.match(calls[1].sql, /NOT IN \('basiq', 'lunchflow'\)/);
});

test('generic handler still lets users toggle include_in_net_worth on any row', async (t) => {
  const calls = record(t);
  await call({ method: 'PATCH', params: { table: 'cash_accounts' }, query: { filter: 'id=eq.5' }, body: { include_in_net_worth: false } });
  assert.doesNotMatch(calls[0].sql, /NOT IN \('basiq'/);
});

test('generic handler ignores forged source and account_reference', async (t) => {
  const calls = record(t);
  await call({ method: 'POST', params: { table: 'debts' }, body: { label: 'x', balance: 1, source: 'basiq', account_reference: 'basiq:1' } });
  assert.doesNotMatch(calls[0].sql, /source|account_reference/);
  await call({ method: 'PATCH', params: { table: 'debts' }, query: { filter: 'id=eq.5' }, body: { source: 'manual', balance: 2 } });
  assert.doesNotMatch(calls[1].sql.split('WHERE')[0], /source/);
});

test('Lunch Flow getTransactions rejects a malformed 200 instead of returning an empty list', async () => {
  process.env.LUNCHFLOW_CLIENT_ID = 'x'; process.env.LUNCHFLOW_CLIENT_SECRET = 'y';
  delete require.cache[require.resolve('../services/lunchflow')];
  const lunchflow = require('../services/lunchflow');
  const realFetch = global.fetch;
  try {
    for (const body of [{}, { error: 'oops' }, { transactions: 'nope' }, null]) {
      global.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
      await assert.rejects(() => lunchflow.getTransactions('a1', 'tok'), /malformed/);
    }
    global.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ transactions: [] }) });
    assert.deepEqual(await lunchflow.getTransactions('a1', 'tok'), []);
  } finally { global.fetch = realFetch; }
});

test('Lunch Flow sync skips stale cleanup for accounts with unmappable transactions', async () => {
  const { createSyncService } = require('../services/lunchflow-sync');
  const seen = {};
  const sync = createSyncService({
    provider: {
      getAccounts: async () => [{ id: 'a1' }, { id: 'a2' }],
      getBalance: async () => ({ amount: 1, currency: 'AUD' }),
      getTransactions: async (id) => (id === 'a1'
        ? [{ id: 't1', accountId: 'a1', amount: 1, date: '2026-01-01' }]
        : [{ id: 't2', accountId: 'a2', amount: 1, date: '2026-01-01' }, { amount: 5 }]),
    },
    connectionStore: { getConnection: async () => ({ access_token: 't' }) },
    accountStore: {
      replaceAccounts: async () => {},
      promoteCanonicalAccounts: async () => ({}),
    },
    transactionStore: { upsertTransactions: async (_u, _t, options) => { seen.options = options; return {}; } },
    holdingStore: {},
  });
  await sync(1);
  assert.deepEqual(seen.options.accountReferences, ['lunchflow:a1']);
});

test('Lunch Flow stale holding cleanup never expires household allocations', () => {
  const source = fs.readFileSync(path.join(__dirname, '../db/lunchflow-import.js'), 'utf8');
  const stmt = source.match(/UPDATE ownership_interests SET effective_to=\$3[\s\S]*?`/)[0];
  assert.match(stmt, /household_id IS NULL/);
});

test('re-submitting a partner manifest resets sandbox certification and approval', async (t) => {
  const calls = [];
  t.mock.method(pool, 'query', async (sql) => { calls.push(sql); return { rows: [{ id: 1 }] }; });
  const { upsertPartner } = require('../db/partner-platform');
  await upsertPartner(1, {
    partnerKey: 'acme-test', name: 'Acme Test', scopes: ['wealth:read'], fields: ['aud_value'], rank: 1,
  });
  assert.match(calls[0], /sandbox_status='pending'/);
  assert.match(calls[0], /approved_at=NULL/);
});
