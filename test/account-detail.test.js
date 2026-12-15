'use strict';
// Accounts page helpers (shared/account-detail.mjs). Deterministic, no DB.
const assert = require('node:assert/strict');
const test = require('node:test');

test('account-detail helpers', async (t) => {
  const m = await import('../shared/account-detail.mjs');

  await t.test('URL params round-trip and reject junk', () => {
    assert.equal(m.accountParam('cash:12'), 'cash-12');
    assert.deepEqual(m.parseAccountParam('cash-12'), { kind: 'cash', table: 'cash_accounts', rowId: '12', id: 'cash:12' });
    assert.equal(m.parseAccountParam('debt-3').table, 'debts');
    assert.equal(m.parseAccountParam('users-1'), null);
    assert.equal(m.parseAccountParam('cash-1x'), null);
    assert.equal(m.parseAccountParam('equity-abc'), null);
  });

  await t.test('labels: type, owner and subtitle', () => {
    const acc = { kind: 'cash', name: 'Everyday account', institution: 'CommBank', subtype: 'transaction', owner: 'me' };
    assert.equal(m.accountTypeLabel(acc), 'Transaction');
    assert.equal(m.accountSubtitle(acc, { me: 'Alex', partner: 'Sam' }), 'CommBank · Transaction · Alex');
    assert.equal(m.accountSubtitle({ ...acc, owner: 'shared' }), 'CommBank · Transaction · Shared');
    assert.equal(m.accountSubtitle({ kind: 'super', name: 'Super fund', institution: 'Super fund' }), 'Super fund');
    assert.equal(m.accountTypeLabel({ kind: 'debt', subtype: 'hecs' }), 'Study loan');
    assert.equal(m.ownerLabel(null), null);
  });

  await t.test('spending key: provider reference, else cash id, else none', () => {
    assert.equal(m.spendingKey({ kind: 'cash', id: 'cash:4' }), 'cash:4');
    assert.equal(m.spendingKey({ kind: 'cash', id: 'cash:4', accountReference: 'bank:abc' }), 'bank:abc');
    assert.equal(m.spendingKey({ kind: 'debt', id: 'debt:1' }), null);
    assert.equal(m.spendingKey({ kind: 'debt', id: 'debt:1', accountReference: 'bank:card-1' }), 'bank:card-1');
    assert.equal(m.spendingKey({ kind: 'cash', id: 'cash:4', accountReference: 'cash:4' }), 'cash:4');
  });

  await t.test('balance change pins the last point to the live balance', () => {
    const now = new Date(2026, 11, 14);
    const series = [
      { date: '2026-09-01', value: '9000' },
      { date: '2026-11-20', value: '6130' },
      { date: '2026-12-13', value: '5000' },
    ];
    const r = m.balanceChange(series, '1M', 4210, now);
    assert.deepEqual(r.points.map((p) => p.value), [6130, 4210]);
    assert.equal(r.change, -1920);
    assert.equal(r.pct, -31.32);
    const six = m.balanceChange(series, '6M', 4210, now);
    assert.equal(six.points.length, 3);
    const all = m.balanceChange(series, 'ALL', 4210, now);
    assert.equal(all.change, -4790);
    const none = m.balanceChange([], '1M', 100, now);
    assert.deepEqual(none, { points: [], change: 0, pct: null });
  });
});
