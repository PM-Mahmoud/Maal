'use strict';
// The row each choice in the Add account form is saved as.
const test = require('node:test');
const assert = require('node:assert/strict');

const input = (extra) => ({ kind: 'bank', name: 'Everyday', amount: '100', startDate: '', includeInNetWorth: true, ...extra });
const entry = async (extra, label) => (await import('../shared/manual-account.mjs')).manualEntry(input(extra), label);

test('an overdrawn bank account keeps its minus sign', async () => {
  const { table, body } = await entry({ amount: '-250', accountType: 'transaction' });
  assert.equal(table, 'cash_accounts');
  assert.equal(body.balance, -250);
});

test('nothing else can be a minus amount', async () => {
  for (const extra of [{ accountType: 'credit_card' }, { kind: 'debt' }, { kind: 'super' }, { kind: 'property' }, { kind: 'cash' }, { kind: 'shares' }]) {
    assert.match((await entry({ ...extra, amount: '-250' })).error, /can’t be a minus amount/);
  }
});

test('text that is not an amount is refused, never saved as $0', async () => {
  assert.match((await entry({ amount: 'abc' }, 'Current balance')).error, /^Current balance needs to be a number/);
  assert.match((await entry({ amount: '' }, 'Current balance')).error, /^Current balance is blank/);
  assert.equal((await entry({ amount: '10k' })).body.balance, 10000);
});

test('new shares and crypto have no cost, so no return is shown', async () => {
  const { buildHomeAccounts } = await import('../shared/home-accounts.mjs');
  for (const kind of ['shares', 'crypto']) {
    const { table, body } = await entry({ kind, name: 'Holding', amount: '5000' });
    assert.equal(table, 'investments');
    assert.equal('cost_basis' in body, false);
    // The column's default is 0.
    assert.equal(buildHomeAccounts({ investments: [{ id: 1, cost_basis: '0', ...body }] })[0].returnPct, null);
  }
});

test('a study loan added by hand is a study loan, by choice or by name', async () => {
  const { accountTypeLabel } = await import('../shared/account-detail.mjs');
  assert.equal((await entry({ kind: 'debt', name: 'Uni', debtType: 'hecs' })).body.kind, 'hecs');
  assert.equal((await entry({ kind: 'debt', name: 'HECS-HELP' })).body.kind, 'hecs');
  assert.equal((await entry({ kind: 'debt', name: 'Loan to help Mum' })).body.kind, 'other');
  assert.equal((await entry({ kind: 'debt', name: 'Car', debtType: 'car' })).body.kind, 'car');
  // Rows saved before the form asked for a type.
  assert.equal(accountTypeLabel({ kind: 'debt', subtype: 'other', name: 'HECS debt' }), 'Study loan');
  assert.equal(accountTypeLabel({ kind: 'debt', subtype: 'other', name: 'Tax bill' }), 'Debt');
});

test('an investment property says so', async () => {
  const { buildHomeAccounts } = await import('../shared/home-accounts.mjs');
  const { accountTypeLabel } = await import('../shared/account-detail.mjs');
  const { body } = await entry({ kind: 'property', name: 'Unit', propertyType: 'investment', amount: '600k' });
  assert.equal(accountTypeLabel(buildHomeAccounts({ properties: [{ id: 1, ...body }] })[0]), 'Investment property');
});

test('a property keeps its address and home loan, and its net worth is what is left', async () => {
  const { buildHomeAccounts } = await import('../shared/home-accounts.mjs');
  const { table, body } = await entry({ kind: 'property', name: 'Unit', amount: '$850,000', address: ' 1 Example St ', homeLoan: '420k' });
  assert.equal(table, 'properties');
  assert.equal(body.address, '1 Example St');
  assert.equal(body.value, 850000);
  assert.equal(body.mortgage_balance, 420000);
  // PostgreSQL returns BIGINT columns as text.
  const [account] = buildHomeAccounts({ properties: [{ id: 1, ...body, value: '850000', mortgage_balance: '420000' }] });
  assert.equal(account.balance, 430000);
});

test('a property without an address or loan saves neither, and a bad loan is refused', async () => {
  const { body } = await entry({ kind: 'property', name: 'Unit', amount: '600k' });
  assert.equal(body.address, null);
  assert.equal(body.mortgage_balance, 0);
  assert.match((await entry({ kind: 'property', homeLoan: 'lots' })).error, /^Home loan owing needs to be a number/);
  assert.match((await entry({ kind: 'property', homeLoan: '-5' })).error, /^Home loan owing can’t be a minus amount/);
});
