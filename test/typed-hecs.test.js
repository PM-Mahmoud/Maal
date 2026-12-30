'use strict';
// A HECS-HELP balance typed in Financial health counts as a debt in net worth,
// once, everywhere: Home, the daily history, the wealth summary, the forecast
// and the score. A HECS-HELP account, once added, answers instead.
const test = require('node:test');
const assert = require('node:assert/strict');

const pool = require('../db/pool');
const assets = require('../db/assets');
const canonical = require('../db/canonical-wealth');
const { snapshotValuesFromProfile } = require('../db/snapshots');
const { accountDetail, profileFacts } = require('../lib/score-inputs');
const { netWorthOf } = require('../lib/score-formula');
const { balancesFromRecords, liabilityList } = require('../lib/forecast-scenario');

const CASH = [{ id: 1, label: 'Everyday', balance: '50000' }];
const account = (extra) => ({ id: 9, label: 'HECS-HELP', kind: 'hecs', balance: '180000', ...extra });

/** Every net worth figure for one member, from the same records. */
async function everywhere(t, { debts = [], typed = null } = {}) {
  t.mock.method(canonical, 'getCanonicalSnapshot', async () => { throw Object.assign(new Error('missing'), { code: '42P01' }); });
  t.mock.method(pool, 'query', async (sql, params) => {
    assert.equal(params[0], 42, 'every query is for the signed-in member');
    if (/FROM equity_/.test(sql)) return { rows: [] };
    if (/FROM user_profiles/.test(sql)) return { rows: typed === null ? [] : [{ hecs_balance: typed }] };
    return { rows: [{ key: 'cashAccounts', accounts: CASH }, { key: 'debts', accounts: debts }] };
  });
  const summary = await assets.getAssetSummary(42);
  const merged = assets.mergeAssetSummaryIntoProfile({ hecs_balance: typed }, summary);
  const { buildHomeAccounts, filteredTotals } = await import('../shared/home-accounts.mjs');
  const list = buildHomeAccounts({ cash: CASH, debts, profileHecs: typed });
  const typedHecs = summary.typedHecsTotal;
  const forecast = balancesFromRecords({ summary, debts: typedHecs > 0 ? [...debts, { id: 'typed-hecs', kind: 'hecs', balance: typedHecs }] : debts });
  return {
    list, forecast, merged, summary,
    figures: {
      home: filteredTotals(list).netWorth,
      history: snapshotValuesFromProfile(merged).netWorth,
      summary: assets.wealthTotalsFromSummary(summary).netWorth,
      score: netWorthOf(profileFacts(merged)),
      forecast: forecast.cash - forecast.hecs - forecast.otherDebts,
    },
  };
}
const all = (n) => ({ home: n, history: n, summary: n, score: n, forecast: n });

test('typed HECS-HELP with no account is a debt on Home and everywhere else', async (t) => {
  const r = await everywhere(t, { typed: '200000' });
  assert.deepEqual(r.figures, all(-150000));
  const debt = r.list.find((a) => a.kind === 'debt');
  assert.equal(debt.id, 'profile:hecs');
  assert.equal(debt.name, 'HECS-HELP');
  assert.equal(debt.categories.debts, 200000);
  assert.equal(r.forecast.hecs, 200000);
  const { whereItSits } = await import('../shared/home-accounts.mjs');
  assert.deepEqual(whereItSits(r.list).debts, [{ key: 'profile:hecs', label: 'HECS-HELP', value: 200000, pct: 100 }]);
});

test('a HECS-HELP account beats the typed balance, so it counts once', async (t) => {
  const r = await everywhere(t, { typed: '200000', debts: [account()] });
  assert.deepEqual(r.figures, all(-130000));
  assert.deepEqual(r.list.map((a) => a.id), ['cash:1', 'debt:9']);
  // Tax and HelloMaal AI read the account too.
  assert.equal(r.merged.hecs_balance, 180000);
});

test('an account named HECS under "Other" is recognised too', async (t) => {
  const r = await everywhere(t, { typed: '200000', debts: [account({ kind: 'other', label: 'My HECS debt' })] });
  assert.equal(r.figures.home, -130000);
  assert.equal(r.figures.history, -130000);
  assert.equal(r.figures.summary, -130000);
  assert.equal(r.figures.score, -130000);
});

test('hiding or paying off the HECS-HELP account does not bring the typed balance back', async (t) => {
  assert.deepEqual((await everywhere(t, { typed: '200000', debts: [account({ include_in_net_worth: false })] })).figures, all(50000));
  assert.deepEqual((await everywhere(t, { typed: '200000', debts: [account({ balance: '0' })] })).figures, all(50000));
});

test('other debts are kept beside the typed balance', async (t) => {
  const car = { id: 3, label: 'Car loan', kind: 'car', balance: '12000' };
  const r = await everywhere(t, { typed: '200000', debts: [car] });
  assert.equal(r.figures.home, -162000);
  assert.equal(r.figures.history, -162000);
  assert.equal(r.figures.summary, -162000);
  assert.equal(r.forecast.loans, 12000);
  assert.equal(r.forecast.hecs, 200000);
  assert.equal(r.forecast.otherDebts, 0);
});

test('a card in credit counts the same in the daily history as on Home', async (t) => {
  const { figures } = await everywhere(t, { debts: [{ id: 5, kind: 'credit_card', balance: '-300' }, { id: 6, kind: 'car', balance: '5000' }] });
  assert.deepEqual([figures.home, figures.summary, figures.history], [45300, 45300, 45300]);
});

test('no typed balance, or $0, adds nothing', async (t) => {
  for (const typed of [null, 0, '0', '']) {
    const r = await everywhere(t, { typed });
    assert.equal(r.figures.home, 50000);
    assert.deepEqual(r.list.map((a) => a.id), ['cash:1']);
  }
});

test('the forecast lists the typed balance with the other debts', async (t) => {
  t.mock.method(assets, 'getAssetSummary', async () => ({ debtsTotal: 0, typedHecsTotal: 200000 }));
  t.mock.method(pool, 'query', async () => ({ rows: [] }));
  const records = await require('../db/forecast').loadRecords(42);
  assert.deepEqual(liabilityList(records).map((l) => [l.key, l.kind, l.balance]), [['debt-typed-hecs', 'hecs', 200000]]);
});

test('the daily per-account history stores the typed balance', async () => {
  const saved = [];
  const client = { async query(sql, params) {
    assert.equal(params[0], 42);
    if (/INSERT/.test(sql)) saved.push(...JSON.parse(params[2]));
    if (/FROM user_profiles/.test(sql)) return { rows: [{ hecs_balance: '200000' }] };
    return { rows: /INSERT/.test(sql) ? [] : [{ kind: 'cash', account: CASH[0] }] };
  } };
  await require('../db/account-snapshots').captureAccountSnapshots(client, 42, '2026-12-23');
  assert.deepEqual(saved, [{ account_key: 'cash:1', net_worth: 50000 }, { account_key: 'profile:hecs', net_worth: -200000 }]);
});

test('accountDetail notes a HECS-HELP account even when it is hidden', () => {
  assert.equal(accountDetail({ debts: [account({ include_in_net_worth: false })] }).hecsRecorded, true);
  assert.equal(accountDetail({ debts: [] }).hecsRecorded, false);
});

test('the names members give a HECS-HELP debt are recognised, and lookalikes are not', async () => {
  const { debtKind, typedHecs } = await import('../shared/debt-kind.mjs');
  for (const label of ['HECS', 'HECS-HELP', 'Study loan', 'Student loan', 'Uni debt', 'FEE-HELP', 'HELP debt', 'HELP', 'SFSS loan']) {
    assert.equal(debtKind({ kind: 'other', label }), 'hecs', label);
    assert.equal(typedHecs([{ kind: 'other', label }], 200000), 0, label);
  }
  assert.equal(debtKind({ kind: 'personal', label: 'HECS debt' }), 'hecs');
  assert.equal(debtKind({ kind: 'other', label: 'Loan to help Mum' }), 'loans');
  assert.equal(debtKind({ kind: 'credit_card', label: 'Everyday' }), 'creditCards');
  assert.equal(debtKind({ kind: 'personal', label: 'Mortgage top-up' }), 'loans');
  assert.equal(typedHecs([{ kind: 'other', label: 'Loan to help Mum' }], 200000), 200000);
});

test('every typed amount counts once on every page, until an account answers', async (t) => {
  const { buildHomeAccounts, filteredTotals } = await import('../shared/home-accounts.mjs');
  const fp = { cash_estimate: 15000, housing: 'mortgage', home_value: 700000, home_loan: 400000, credit_card: true, debt_estimate: 5000 };
  const row = { super_balance: '60000', hecs_balance: '40000', onboarding_data: { financial_profile: fp } };
  const figures = async (accounts) => {
    t.mock.method(canonical, 'getCanonicalSnapshot', async () => { throw Object.assign(new Error('missing'), { code: '42P01' }); });
    t.mock.method(pool, 'query', async (sql, params) => {
      assert.equal(params[0], 42);
      if (/FROM equity_/.test(sql)) return { rows: [] };
      if (/FROM user_profiles/.test(sql)) return { rows: [row] };
      if (/'cashAccounts'/.test(sql)) return { rows: Object.entries(accounts).map(([key, list]) => ({ key, accounts: list })) };
      return { rows: [] };
    });
    const summary = await assets.getAssetSummary(42);
    const merged = assets.mergeAssetSummaryIntoProfile(row, summary);
    const list = buildHomeAccounts({ cash: accounts.cashAccounts, super: accounts.superAccounts, debts: accounts.debts, typed: summary.typed });
    const b = balancesFromRecords({
      summary, debts: [...(accounts.debts || []),
        ...['homeLoan', 'debt', 'hecs'].filter((k) => summary.typed[k] > 0).map((k) => ({ kind: { homeLoan: 'mortgage', debt: 'other', hecs: 'hecs' }[k], balance: summary.typed[k] }))],
    });
    return {
      home: filteredTotals(list).netWorth,
      history: snapshotValuesFromProfile(merged).netWorth,
      summary: assets.wealthTotalsFromSummary(summary).netWorth,
      score: netWorthOf(profileFacts(merged)),
      forecast: b.cash + b.super + b.property + b.investments - b.mortgage - b.hecs - b.loans - b.creditCards - b.otherDebts,
    };
  };
  assert.deepEqual(await figures({}), all(15000 + 60000 + 700000 - 400000 - 5000 - 40000));
  // Each account replaces what was typed for it, even at $0.
  assert.deepEqual(await figures({ cashAccounts: [{ id: 1, balance: '100' }], superAccounts: [{ id: 2, balance: '0' }] }), all(100 + 0 + 700000 - 400000 - 5000 - 40000));
  // An overdrawn account takes its balance off.
  const typedHome = 700000 - 400000 - 5000 - 40000;
  assert.deepEqual(await figures({ cashAccounts: [{ id: 1, balance: '-250' }], superAccounts: [{ id: 2, balance: '1000' }] }), all(750 + typedHome));
  assert.deepEqual(await figures({ debts: [{ id: 3, kind: 'hecs', balance: '38000' }] }), all(15000 + 60000 + 700000 - 400000 - 38000 - 5000));
});
