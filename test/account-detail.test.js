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
  await t.test('HEL-313: closed accounts are matched by table and row id', () => {
    assert.equal(m.closureAccountId({ table: 'cash_accounts', id: '7', closed_on: '2026-12-18' }), 'cash:7');
    assert.equal(m.closureAccountId({ table: 'debts', id: 31 }), 'debt:31');
    assert.equal(m.closureAccountId({ table: 'users', id: '1' }), null);
    assert.equal(m.closureAccountId({ table: 'cash_accounts', id: '7; drop' }), null);
    assert.equal(m.closureAccountId(null), null);

    const closures = [
      { account_key: 'cash:7', table: 'cash_accounts', id: '7', closed_on: '2026-11-02' },
      { account_key: 'bank:card-9', table: 'debts', id: '31', closed_on: '2026-12-18' },
    ];
    const hidden = [
      { id: 'cash:7', name: 'Old saver' },
      { id: 'cash:8', name: 'Hidden only' },
      { id: 'debt:31', name: 'Old card', historyKey: 'bank:card-9' },
      { id: 'equity:2', name: 'Grant' },
    ];
    const { closed, hidden: rest } = m.splitClosedAccounts(hidden, closures);
    assert.deepEqual(closed.map((c) => [c.account.id, c.closedOn]), [['debt:31', '2026-12-18'], ['cash:7', '2026-11-02']]);
    assert.deepEqual(rest.map((a) => a.id), ['cash:8', 'equity:2']);
    assert.equal(m.closureFor({ id: 'cash:8' }, closures), null);
    assert.equal(m.closureFor({ id: 'cash:7' }, closures).closed_on, '2026-11-02');
    // No closures (or the list failed to load): nothing is closed.
    assert.deepEqual(m.splitClosedAccounts(hidden, null).closed, []);
    assert.equal(m.splitClosedAccounts(hidden, []).hidden.length, 4);
  });

  await t.test('HEL-313: close date label is the calendar date', () => {
    assert.equal(m.closedOnLabel('2026-12-18'), '18 Dec 2026');
    assert.equal(m.closedOnLabel('2026-01-01'), '1 Jan 2026');
    assert.equal(m.closedOnLabel('2026-13-01'), '');
    assert.equal(m.closedOnLabel(''), '');
  });
});
