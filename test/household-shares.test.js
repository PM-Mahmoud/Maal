'use strict';
// What people in a household see of each other's accounts, and the total (HEL-406).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { householdWealth, normalizeShare, isShareable } = require('../lib/household-shares');
const { familyAccess } = require('../lib/membership');

const share = (id, user_id, account_table, account, same_as = null) => ({ id, user_id, name: `P${user_id}`, account_table, same_as, account: { source: 'manual', ...account } });

test('the total adds live accounts once, with mortgages and debts taken off', () => {
  const r = householdWealth([
    share('1', '1', 'cash_accounts', { label: 'Everyday', balance: '1000' }),
    share('2', '2', 'super_accounts', { label: 'Super', fund_name: 'Fund', balance: 50000 }),
    share('3', '1', 'properties', { label: 'House', value: '800000', mortgage_balance: '300000' }),
    share('4', '2', 'debts', { label: 'Car', balance: 9000 }),
    share('5', '2', 'investments', { name: 'Shares', value: 7000 }),
    share('6', '2', 'other_assets', { label: 'Gold', value: 500 }),
  ], '1');
  assert.deepEqual(r.totals, { assets: 858500, debts: 309000, netWorth: 549500 });
  assert.equal(r.accounts.reduce((sum, a) => sum + a.balance, 0), r.totals.netWorth, 'the rows add up to the total');
});

test('a joint account both people added counts once, under both names', () => {
  const rows = [share('1', '1', 'cash_accounts', { label: 'Joint', balance: 1000 }), share('2', '2', 'cash_accounts', { label: 'Our joint', balance: 1000 }, '1')];
  const r = householdWealth(rows, '2');
  assert.equal(r.totals.netWorth, 1000);
  assert.deepEqual(r.accounts.map((a) => a.people.map((p) => [p.userId, p.you])), [[['1', false], ['2', true]]]);
  rows[0].account.include_in_net_worth = false;
  assert.deepEqual(householdWealth(rows, '2').accounts.map((a) => a.name), ['Our joint'], 'the other copy counts when the first is hidden');
});

test('hidden and bank-connected accounts show nowhere, even if a share is left over', () => {
  const r = householdWealth([
    share('1', '1', 'cash_accounts', { label: 'Hidden', balance: 5, include_in_net_worth: false }),
    share('2', '1', 'cash_accounts', { label: 'Bank', balance: 5, source: 'connected' }),
    share('3', '1', 'investments', { name: 'Broker', value: 5, account_reference: 'snaptrade:abc' }),
  ], '2');
  assert.deepEqual(r, { accounts: [], totals: { assets: 0, debts: 0, netWorth: 0 } });
  assert.equal(isShareable({ source: 'something_new' }), false, 'an unknown source is not shared');
  assert.equal(isShareable({ source: null }), true);
});

test('other people get only the named fields', () => {
  const [account] = householdWealth([share('1', '1', 'properties', {
    label: 'House', value: 10, mortgage_balance: 4, address: '1 Secret St', rental_income: 99, user_id: 1, notes: 'private',
  })], '2').accounts;
  assert.deepEqual(Object.keys(account).sort(), ['balance', 'institution', 'kind', 'mortgage', 'name', 'people', 'shareId', 'value']);
});

test('sharing choices are checked', () => {
  assert.deepEqual(normalizeShare('debts', '7', { level: 'balance', sameAs: 3 }), { table: 'debts', accountId: '7', level: 'balance', sameAs: '3' });
  assert.equal(normalizeShare('debts', '7', { level: 'private', sameAs: 3 }).sameAs, null);
  for (const [table, id, input] of [
    ['users', '7', { level: 'balance' }], ['__proto__', '7', { level: 'balance' }], ['debts', '7; DROP', { level: 'balance' }],
    ['debts', '0', { level: 'balance' }], ['debts', '7', {}], ['debts', '7', { level: 'transactions' }], ['debts', '7', { level: 'balance', sameAs: 'x' }],
  ]) assert.throws(() => normalizeShare(table, id, input), /^Error: Invalid/);
});

test('the first person’s membership covers the people they invited', () => {
  const now = new Date('2027-01-02T00:00:00Z');
  const live = { ends_at: '2027-01-10T00:00:00Z' }, ended = { ends_at: '2026-12-01T00:00:00Z' };
  const paid = familyAccess([{ id: '1', plan: 'member', trial: ended }], '', now);
  assert.deepEqual([paid.plan, paid.paid, paid.paywalled, paid.coveredByFamily, paid.usageUserId], ['member', true, false, true, '1']);
  const trial = familyAccess([{ id: '1', plan: 'free', trial: live }], '', now);
  assert.deepEqual([trial.plan, trial.paid, trial.trial.active], ['member', false, true]);
  assert.equal(familyAccess([{ id: '1', plan: 'free', trial: ended }], '', now), null);
  assert.equal(familyAccess([{ id: '1', plan: 'free', trial: null }], '', now), null);
  assert.equal(familyAccess([], '', now), null);
  assert.equal(familyAccess(null, '', now), null);
  assert.equal(familyAccess([{ id: '1', plan: 'free', trial: live }, { id: '2', plan: 'member' }], '', now).usageUserId, '2', 'a paying household first');
  assert.equal(familyAccess([{ id: '3', plan: 'free', email: 'a@example.com', trial: ended }], 'a@example.com', now).paid, true);
});
