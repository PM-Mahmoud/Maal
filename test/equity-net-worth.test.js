'use strict';
// test/equity-net-worth.test.js — HEL-156: visible vested equity counts in
// net worth; hidden or unvested equity does not. Covers the db/assets.js
// aggregation change (equityTotal component) and the routes/equity.js API
// with stubbed DB modules. No real database.

const assert = require('node:assert/strict');
const test = require('node:test');
const assets = require('../db/assets');
const equityDb = require('../db/equity');
const pool = require('../db/pool');
const canonical = require('../db/canonical-wealth');
const { snapshotValuesFromProfile } = require('../db/snapshots');
const { createEquityRouter } = require('../routes/equity');

const register = { cashTotal: 1000, investmentsTotal: 0, propertyTotal: 0, propertyMortgageTotal: 0, debtsTotal: 200, superTotal: 5000, incomeTotal: 0, otherAssetsTotal: 300 };

test('wealth totals add equityTotal as an asset; missing equity changes nothing', () => {
  assert.deepEqual(assets.wealthTotalsFromSummary(register), { assetTotal: 6300, liabilityTotal: 200, netWorth: 6100 });
  const withEquity = assets.withVisibleEquity({ ...register }, '13600.004');
  assert.equal(withEquity.equityTotal, 13600);
  assert.deepEqual(assets.wealthTotalsFromSummary(withEquity), { assetTotal: 19900, liabilityTotal: 200, netWorth: 19700 });
});

test('snapshots and profile consumers see equity through other_assets_total', () => {
  const merged = assets.mergeAssetSummaryIntoProfile({}, assets.withVisibleEquity({ ...register }, 13600));
  assert.equal(merged.other_assets_total, 13900);
  assert.equal(snapshotValuesFromProfile(merged).netWorth, 19700);
  const none = assets.mergeAssetSummaryIntoProfile({}, assets.withVisibleEquity({ ...register }, 0));
  assert.equal(snapshotValuesFromProfile(none).netWorth, 6100);
});

test('getAssetSummary attaches visible equity for the same user', async (t) => {
  t.mock.method(canonical, 'getCanonicalSnapshot', async () => { const e = new Error('missing'); e.code = '42P01'; throw e; });
  const queries = [];
  t.mock.method(pool, 'query', async (sql, params) => {
    queries.push(params);
    if (/FROM equity_companies/.test(sql)) {
      return { rows: [{ id: 1, name: 'Kestrel Robotics', company_type: 'private', market_value: '4', latest_share_price: '5' }] };
    }
    if (/FROM equity_grants/.test(sql)) {
      return { rows: [
        { id: 11, company_id: 1, grant_ref: 'KR-001', grant_type: 'share', quantity: '100', grant_date: '2025-01-01', exercise_price: '1', has_schedule: false, show_in_net_worth: true },
        { id: 12, company_id: 1, grant_ref: 'KR-002', grant_type: 'share', quantity: '999', grant_date: '2025-01-01', exercise_price: '1', has_schedule: false, show_in_net_worth: false },
      ] };
    }
    return { rows: [{ key: 'cashAccounts', accounts: [{ balance: '1000' }] }] };
  });
  const summary = await assets.getAssetSummary(42);
  assert.equal(summary.equityTotal, 500);
  assert.equal(summary.cashTotal, 1000);
  assert.ok(queries.every((p) => p[0] === 42));
});

test('visibleEquityTotal is 0 before the equity migration has run', async (t) => {
  t.mock.method(pool, 'query', async () => { const e = new Error('relation does not exist'); e.code = '42P01'; throw e; });
  assert.equal(await equityDb.visibleEquityTotal(42), 0);
});

// ─── Router ──────────────────────────────────────────────────────────────────

function handler(router, method, path) {
  return router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]).route.stack[0].handle;
}
async function call(fn, req) {
  let status = 200; let body;
  await fn({ params: {}, body: {}, ...req }, { status(c) { status = c; return this; }, json(v) { body = v; } });
  return { status, body };
}

test('router: overview uses session user and profile income; toggling net worth is validated', async () => {
  const calls = [];
  const grant = { id: '11', company_id: '1', grant_ref: 'KR-001', grant_type: 'option', quantity: '100', grant_date: '2025-01-01', exercise_price: '1', exercised: '0', tax_treatment: 'deferred', has_schedule: false, show_in_net_worth: false };
  const company = { id: '1', name: 'Kestrel Robotics', company_type: 'private', market_value: '4', latest_share_price: '5', grants: [grant] };
  const db = {
    listCompaniesWithGrants: async (uid) => { calls.push(['list', uid]); return [company]; },
    getGrant: async (uid, id) => { calls.push(['getGrant', uid, id]); return id === '11' ? grant : null; },
    getCompany: async (uid, id) => { calls.push(['getCompany', uid, id]); return company; },
    updateGrant: async (uid, id, values) => { calls.push(['updateGrant', uid, id, values]); return { ...grant, ...values }; },
  };
  const router = createEquityRouter({ db, profileDb: { getProfileByUserId: async () => ({ annual_income: '120000' }) }, now: () => '2026-11-30' });

  const o = await call(handler(router, 'get', '/v1/equity'), { session: { userId: 7 } });
  assert.equal(o.status, 200);
  assert.equal(o.body.companies[0].summary.vestedValue, 400);
  assert.equal(o.body.companies[0].exercise.cost, 100);
  assert.ok(o.body.companies[0].exercise.tax > 0);
  assert.equal(o.body.companies[0].exercise.incomeUsed, 120000);
  assert.deepEqual(o.body.netWorth, { total: 0, accounts: [] });

  const patch = handler(router, 'patch', '/v1/equity/grants/:id');
  const ok = await call(patch, { session: { userId: 7 }, params: { id: '11' }, body: { show_in_net_worth: true } });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls.find((c) => c[0] === 'updateGrant'), ['updateGrant', 7, '11', { show_in_net_worth: true }]);
  assert.equal((await call(patch, { session: { userId: 7 }, params: { id: '11' }, body: { user_id: 3 } })).status, 400);
  assert.equal((await call(patch, { session: { userId: 7 }, params: { id: '99' }, body: { show_in_net_worth: true } })).status, 404);
  assert.equal((await call(patch, { session: { userId: 7 }, params: { id: '1;drop' }, body: {} })).status, 404);
  assert.ok(calls.every((c) => c[1] === 7));
});
