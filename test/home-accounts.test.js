'use strict';

// test/home-accounts.test.js
// Deterministic tests for shared/home-accounts.mjs — the Home dashboard's
// account filter, headline total, filtered net-worth series, range change and
// monthly spending calendar. Per CLAUDE.md, financial calculations are tested.
// No DB, no network.

const assert = require('assert');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
}

(async () => {
  const m = await import('../shared/home-accounts.mjs');
  console.log('\nhome-accounts');

  // BIGINT columns arrive as strings — the fixture mirrors that.
  const rows = {
    cash: [
      { id: 1, label: 'Everyday', institution: 'CommBank', balance: '2000', account_reference: '062000123456', account_ending: '7001' },
      { id: 2, label: 'Saver', institution: 'ING', balance: '8000' },
    ],
    investments: [{ id: 3, name: 'VDHG', value: '5000' }],
    super: [{ id: 4, label: 'Super', fund_name: 'AustralianSuper', balance: '40000' }],
    properties: [{ id: 5, label: 'Home', value: '600000', mortgage_balance: '450000' }],
    debts: [{ id: 6, label: 'HECS', balance: '20000' }],
    other: [{ id: 7, label: 'Car', value: '15000' }],
  };
  const accounts = m.buildHomeAccounts(rows);

  await test('buildHomeAccounts coerces BIGINT strings and signs debts', () => {
    assert.strictEqual(accounts.length, 7);
    const byId = Object.fromEntries(accounts.map((a) => [a.id, a]));
    assert.strictEqual(byId['cash:1'].balance, 2000);
    assert.strictEqual(byId['cash:1'].reference, '7001');
    assert.strictEqual(byId['cash:1'].institution, 'CommBank');
    assert.strictEqual(byId['super:4'].name, 'AustralianSuper');
    assert.strictEqual(byId['property:5'].balance, 150000);
    assert.strictEqual(byId['debt:6'].balance, -20000);
  });

  await test('a renamed super account shows its new name, a stock name shows the fund', () => {
    const name = (label, fund_name) => m.buildHomeAccounts({ super: [{ id: 1, label, fund_name, balance: '1' }] })[0].name;
    assert.strictEqual(name('My retirement', 'AustralianSuper'), 'My retirement');
    for (const stock of ['Super', 'super fund', 'Super account', 'Superannuation', '', null]) assert.strictEqual(name(stock, 'AustralianSuper'), 'AustralianSuper');
    assert.strictEqual(name('Super fund', null), 'Super fund');
    assert.strictEqual(name(null, null), 'Super account');
  });

  await test('excluded rows never enter the Home net-worth selection or totals', () => {
    const accounts = m.buildHomeAccounts({
      cash: [{ id: 1, balance: '500', include_in_net_worth: false }],
      properties: [{ id: 2, value: '1000', mortgage_balance: '400', include_in_net_worth: false }],
      investments: [{ id: 3, value: '250', include_in_net_worth: null }],
    });
    assert.deepStrictEqual(accounts.map((a) => a.id), ['investment:3']);
    assert.strictEqual(m.filteredTotals(accounts).netWorth, 250);
  });

  await test('filteredTotals with no filter sums every account', () => {
    const t = m.filteredTotals(accounts, null);
    assert.strictEqual(t.cash, 10000);
    assert.strictEqual(t.investments, 5000);
    assert.strictEqual(t.super, 40000);
    assert.strictEqual(t.other, 615000);
    assert.strictEqual(t.debts, 470000);
    assert.strictEqual(t.netWorth, 10000 + 5000 + 40000 + 615000 - 470000);
  });

  await test('filteredTotals honours the selection', () => {
    const t = m.filteredTotals(accounts, ['cash:1', 'debt:6']);
    assert.strictEqual(t.netWorth, 2000 - 20000);
    assert.strictEqual(m.filteredTotals(accounts, []).netWorth, 0);
  });

  await test('isPartialSelection', () => {
    assert.strictEqual(m.isPartialSelection(accounts, null), false);
    assert.strictEqual(m.isPartialSelection(accounts, accounts.map((a) => a.id)), false);
    assert.strictEqual(m.isPartialSelection(accounts, ['cash:1']), true);
  });

  const snapshots = [
    { date: '2026-11-01', netWorth: 180000, assets: 650000, cash: 8000, investments: 4000, super: 38000, debts: 470000 },
    { date: '2026-11-15', netWorth: 200000, assets: 670000, cash: 10000, investments: 5000, super: 40000, debts: 470000 },
  ];

  await test('filteredSeries with all accounts equals recorded net worth exactly', () => {
    const s = m.filteredSeries(snapshots, accounts, null);
    assert.deepStrictEqual(s.map((p) => p.value), [180000, 200000]);
    const s2 = m.filteredSeries(snapshots, accounts, accounts.map((a) => a.id));
    assert.deepStrictEqual(s2.map((p) => p.value), [180000, 200000]);
  });

  await test('persisted account history drives partial filters and starts at the first capture', () => {
    const selected = ['cash:1', 'debt:6'];
    assert.deepStrictEqual(m.filteredSeries(snapshots, accounts, selected), []);
    assert.deepStrictEqual(m.filteredSeries(snapshots, accounts, selected, [
      { date: '2026-11-20', value: '-17800' },
      { date: '2026-11-21', value: '-17975.5' },
    ]), [{ date: '2026-11-20', value: -17800 }, { date: '2026-11-21', value: -17975.5 }]);
  });

  await test('account snapshots preserve signed cents and connected IDs across syncs', () => {
    const captured = (cashId) => m.accountSnapshotValues(m.buildHomeAccounts({
      cash: [{ id: cashId, account_reference: 'bank:demo-saver', balance: '500.25' }],
      properties: [{ id: 2, value: '1000.02', mortgage_balance: '1100.05' }],
      debts: [{ id: 3, balance: '15.50' }],
    }));
    assert.deepStrictEqual(captured(1), [
      { account_key: 'bank:demo-saver', net_worth: 500.25 },
      { account_key: 'property:2', net_worth: -100.03 },
      { account_key: 'debt:3', net_worth: -15.50 },
    ]);
    assert.deepStrictEqual(captured(5), captured(1));
    const duplicate = [{ historyKey: 'cash:1', balance: 0.1 }, { historyKey: 'cash:1', balance: 0.2 }];
    assert.deepStrictEqual(m.accountSnapshotValues(duplicate), [{ account_key: 'cash:1', net_worth: 0.3 }]);
  });

  await test('rangeStart / sliceSeries', () => {
    const now = new Date(2026, 10, 15);
    assert.strictEqual(m.rangeStart('1W', now), '2026-11-08');
    assert.strictEqual(m.rangeStart('1M', now), '2026-10-15');
    assert.strictEqual(m.rangeStart('3M', now), '2026-08-15');
    assert.strictEqual(m.rangeStart('YTD', now), '2026-01-01');
    assert.strictEqual(m.rangeStart('1Y', now), '2025-11-15');
    assert.deepStrictEqual(m.RANGES, ['1W', '1M', '3M', 'YTD', '1Y', 'ALL']);
    assert.strictEqual(m.rangeStart('ALL', now), null);
    const series = [{ date: '2026-01-01', value: 1 }, { date: '2026-11-10', value: 2 }, { date: '2026-11-15', value: 3 }];
    assert.deepStrictEqual(m.sliceSeries(series, '1W', now).map((p) => p.value), [2, 3]);
    assert.strictEqual(m.sliceSeries(series, 'ALL', now).length, 3);
  });

  await test('a change names the day it counts from when history is shorter than the range', () => {
    const now = new Date(2026, 11, 30);
    const from = (date, range, at = now) => m.rangePhrase(range, [{ date }, { date: '2026-12-30' }], at);
    assert.strictEqual(from('2026-12-25', 'YTD'), 'since 25 Dec');
    assert.strictEqual(from('2026-12-25', '3M'), 'since 25 Dec');
    assert.strictEqual(from('2026-12-25', '1W'), 'this week');
    assert.strictEqual(from('2026-12-26', '1W'), 'since 26 Dec');
    assert.strictEqual(from('2026-01-02', 'YTD'), 'this year');
    assert.strictEqual(from('2026-12-25', '3M', new Date(2027, 0, 5)), 'since 25 Dec 2026');
    assert.strictEqual(from('2026-12-25', 'ALL'), 'all time');
    assert.strictEqual(m.rangePhrase('1M'), 'this month');
    assert.strictEqual(from('not a date', '1M'), 'this month');
  });

  await test('seriesChange: amount and percent, null pct when not comparable', () => {
    assert.deepStrictEqual(m.seriesChange([{ value: 1000 }, { value: 2074.51 }]), { change: 1074.51, pct: 107.45 });
    assert.deepStrictEqual(m.seriesChange([{ value: -1000 }, { value: -500 }]), { change: 500, pct: 50 });
    assert.deepStrictEqual(m.seriesChange([{ value: 0 }, { value: 50 }]), { change: 50, pct: null });
    assert.deepStrictEqual(m.seriesChange([{ value: 5 }]), { change: 0, pct: null });
    assert.deepStrictEqual(m.seriesChange([]), { change: 0, pct: null });
  });

  await test('monthSpending: sums money out per day, skips income/transfers/other months', () => {
    const txns = [
      { post_date: '2026-11-02', amount: '-100' },
      { post_date: '2026-11-02T10:00:00Z', amount: -20.5 },
      { post_date: '2026-11-03', amount: '2500' },                      // income
      { post_date: '2026-11-04', amount: -300, category: 'Transfers' },  // transfer
      { post_date: '2026-11-05', amount: -40, category_group: 'Transfers' }, // transfer group
      { post_date: '2026-11-06', amount: -60, relationship_type: 'internal_transfer' },
      { post_date: '2026-10-31', amount: -999 },                         // last month
      { amount: -5 },                                                    // no date
    ];
    const r = m.monthSpending(txns, 2026, 10, new Date(2026, 10, 15));
    assert.strictEqual(r.total, 120.5);
    assert.strictEqual(r.byDay.length, 30);
    assert.strictEqual(r.byDay[1], 120.5);
    assert.strictEqual(r.byDay[0], 0);
    assert.strictEqual(r.byDay[14], 0);   // today
    assert.strictEqual(r.byDay[15], null); // future day
  });

  await test('monthSpending follows the Spending pages: hidden, split, excluded and future rows', () => {
    const txns = [
      { post_date: '2026-11-02', amount: -100, category_group: 'Shopping' },
      { post_date: '2026-11-03', amount: -50, hidden: true },
      { post_date: '2026-11-04', amount: -80, splits: [{ amount: 60, category_group: 'Shopping' }, { amount: 20, hidden: true }] },
      { post_date: '2026-11-05', amount: -500, category_group: 'Taxes' },
      { post_date: '2026-11-20', amount: -7, category_group: 'Shopping' }, // after today
    ];
    const now = new Date(2026, 10, 15);
    assert.strictEqual(m.monthSpending(txns, 2026, 10, now, ['Taxes']).total, 160);
    assert.strictEqual(m.monthSpending(txns, 2026, 10, now, []).total, 660);
    assert.strictEqual(m.monthToDateComparison([...txns, { post_date: '2026-10-05', amount: -200, category_group: 'Taxes' }], now, ['Taxes']).difference, 160);
  });

  await test('monthSpending: past month has no future days', () => {
    const r = m.monthSpending([], 2026, 1, new Date(2026, 10, 15));
    assert.strictEqual(r.byDay.length, 28);
    assert.ok(r.byDay.every((v) => v === 0));
  });

  await test('holdingReturn: gain and pct of cost; null without cost basis', () => {
    assert.deepStrictEqual(m.holdingReturn('5000', '4000'), { gain: 1000, pct: 25 });
    assert.deepStrictEqual(m.holdingReturn(900, 1000), { gain: -100, pct: -10 });
    assert.deepStrictEqual(m.holdingReturn(900, 0), { gain: null, pct: null });
    assert.deepStrictEqual(m.holdingReturn(900, null), { gain: null, pct: null });
  });

  await test('rangeStart 1Y on 29 Feb rolls to 1 Mar the year before', () => {
    assert.strictEqual(m.rangeStart('1Y', new Date(2028, 1, 29)), '2027-03-01');
  });

  await test('changeTone: up is good by default (net worth, assets)', () => {
    assert.strictEqual(m.changeTone(1074.51), 'good');
    assert.strictEqual(m.changeTone(-20), 'bad');
    assert.strictEqual(m.changeTone(0), 'flat');
    assert.strictEqual(m.changeTone(5, { favourable: 'up' }), 'good');
  });

  await test('changeTone: down is good for a liability balance', () => {
    assert.strictEqual(m.changeTone(-1500, { favourable: 'down' }), 'good');
    assert.strictEqual(m.changeTone(250, { favourable: 'down' }), 'bad');
    assert.strictEqual(m.changeTone(0, { favourable: 'down' }), 'flat');
  });

  await test('changeTone: BIGINT strings coerce; junk reads flat', () => {
    assert.strictEqual(m.changeTone('-300', { favourable: 'down' }), 'good');
    assert.strictEqual(m.changeTone('120'), 'good');
    assert.strictEqual(m.changeTone(NaN), 'flat');
    assert.strictEqual(m.changeTone(undefined), 'flat');
  });


  // ── Home rebuild (Stage 3): calendar heat, month-to-date, groups, goals ──
  await test('spendingHeat follows the DESIGN.md thresholds', () => {
    assert.deepStrictEqual([0, -5, 12, 49.99, 50, 149.99, 150, 499.99, 500, '910'].map(m.spendingHeat),
      [0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });

  await test('monthToDateComparison compares the same days of last month', () => {
    const txns = [
      { post_date: '2026-12-01', amount: '-184' },
      { post_date: '2026-12-03', amount: -910 },
      { post_date: '2026-12-04', amount: 3840 },             // income ignored
      { post_date: '2026-11-02', amount: -500 },
      { post_date: '2026-11-05', amount: -300 },
      { post_date: '2026-11-06', amount: -999 },             // after "today" (5th): excluded
      { post_date: '2026-11-03', amount: -50, category: 'Transfer' },
    ];
    const r = m.monthToDateComparison(txns, new Date(2026, 11, 5));
    assert.strictEqual(r.current, 1094);
    assert.strictEqual(r.previous, 800);
    assert.strictEqual(r.difference, 294);
    assert.strictEqual(r.previousMonth, 10);
    assert.strictEqual(r.hasPrevious, true);
  });

  await test('monthToDateComparison wraps January to December and caps short months', () => {
    const jan = m.monthToDateComparison([{ post_date: '2025-12-31', amount: -40 }], new Date(2026, 0, 31));
    assert.strictEqual(jan.previous, 40);
    assert.strictEqual(jan.previousYear, 2025);
    // 31 March vs February (28 days): all of February counts.
    const mar = m.monthToDateComparison([{ post_date: '2026-02-28', amount: -10 }], new Date(2026, 2, 31));
    assert.strictEqual(mar.previous, 10);
    const none = m.monthToDateComparison([], new Date(2026, 2, 3));
    assert.strictEqual(none.hasPrevious, false);
    assert.strictEqual(none.difference, 0);
  });

  await test('groupAccounts puts banks by institution, the rest by type', () => {
    const groups = m.groupAccounts(accounts, 'institution');
    assert.deepStrictEqual(groups.map((g) => g.name), ['ING', 'CommBank', 'Investments', 'Super', 'Property', 'Other assets', 'Debts']);
    assert.strictEqual(groups.find((g) => g.name === 'Property').total, 150000);
    assert.strictEqual(groups.find((g) => g.name === 'Debts').total, -20000);
    const byType = m.groupAccounts(accounts, 'type');
    assert.strictEqual(byType[0].name, 'Cash');
    assert.strictEqual(byType[0].total, 10000);
  });

  await test('buildHomeAccounts { hidden } returns only accounts left out of net worth', () => {
    const r = { cash: [{ id: 9, label: 'Joint', institution: 'ING', balance: '1250', include_in_net_worth: false }, { id: 10, label: 'Main', balance: '5' }] };
    assert.deepStrictEqual(m.buildHomeAccounts(r).map((a) => a.id), ['cash:10']);
    const hidden = m.buildHomeAccounts(r, { hidden: true });
    assert.deepStrictEqual(hidden.map((a) => a.id), ['cash:9']);
    assert.strictEqual(hidden[0].balance, 1250);
  });

  await test('whereItSits splits assets by category and debts by account', () => {
    const sample = m.buildHomeAccounts({
      cash: [{ id: 1, balance: '43210' }], investments: [{ id: 2, value: '80082' }],
      super: [{ id: 3, balance: '79228' }], debts: [{ id: 4, label: 'HECS-HELP', balance: '18200' }],
    });
    const w = m.whereItSits(sample);
    assert.strictEqual(w.assetsTotal, 202520);
    assert.deepStrictEqual(w.assets.map((a) => [a.key, a.value, a.pct]), [['super', 79228, 39], ['investments', 80082, 40], ['cash', 43210, 21]]);
    assert.strictEqual(w.debtsTotal, 18200);
    assert.deepStrictEqual(w.debts.map((d) => [d.label, d.pct]), [['HECS-HELP', 100]]);
    const prop = m.whereItSits(accounts);
    assert.ok(prop.debts.some((d) => d.label === 'Home loan' && d.value === 450000));
  });

  await test('whereItSits lists overdrawn cash as money owed, so shares never pass 100%', () => {
    const w = m.whereItSits(m.buildHomeAccounts({ cash: [{ id: 1, balance: '-250' }], super: [{ id: 2, balance: '1000' }] }));
    assert.strictEqual(w.assetsTotal, 1000);
    assert.deepStrictEqual(w.assets.map((a) => [a.key, a.pct]), [['super', 100]]);
    assert.deepStrictEqual(w.debts.map((d) => [d.label, d.value, d.pct]), [['Overdrawn cash', 250, 100]]);
    assert.strictEqual(w.assetsTotal - w.debtsTotal, 750);
  });

  await test('whose money: "me" leaves out only the partner\'s own accounts', () => {
    const list = m.buildHomeAccounts({
      cash: [{ id: 1, balance: 100, owner: 'me' }, { id: 2, balance: 200, owner: 'partner' }, { id: 3, balance: 400, owner: 'shared' }, { id: 4, balance: 800 }],
      debts: [{ id: 5, balance: 50, owner: 'partner' }],
    });
    assert.strictEqual(m.hasPartnerAccounts(list), true);
    assert.strictEqual(m.filteredTotals(m.accountsFor(list, 'both')).netWorth, 1450);
    assert.strictEqual(m.filteredTotals(m.accountsFor(list, 'me')).netWorth, 1300); // shared counts in full
    assert.strictEqual(m.hasPartnerAccounts(m.accountsFor(list, 'me')), false);
    assert.strictEqual(m.hasPartnerAccounts(null), false);
  });

  console.log(`\n  ${passed} passed, ${failed} failed\n`);
  if (failed) process.exit(1);
})();
