const assert = require('assert');
const { normalizeImportedTransaction, validateManualEdit } = require('../lib/transaction-import');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('✓', name);
}

test('normalizes the existing CSV request shape into database columns', () => {
  assert.deepStrictEqual(normalizeImportedTransaction({
    occurred_on: '2026-07-30',
    description: '  Groceries  ',
    amount: '-42.50',
    category: 'other',
  }), {
    description: 'Groceries',
    amount: -42.5,
    status: null,
    post_date: '2026-07-30',
  });
});

test('rejects invalid rows before any financial write', () => {
  assert.throws(
    () => normalizeImportedTransaction({ occurred_on: '2026-02-30', description: 'Bad', amount: 1 }),
    /valid YYYY-MM-DD/
  );
  assert.throws(
    () => normalizeImportedTransaction({ occurred_on: '2026-07-30', description: 'Bad', amount: '' }),
    /amount/
  );
  assert.throws(
    () => normalizeImportedTransaction({ occurred_on: '2026-07-30', description: ' ', amount: 1 }),
    /description/
  );
});

test('refuses future dates, but accepts today anywhere in Australia', () => {
  const now = new Date('2026-12-23T14:00:00Z'); // already 24 December in Sydney
  const row = (occurred_on) => normalizeImportedTransaction({ occurred_on, description: 'X', amount: 1 }, now);
  assert.strictEqual(row('2026-12-24').post_date, '2026-12-24');
  assert.throws(() => row('2026-12-25'), /future/);
});

test('validates a change to an own entry', () => {
  const now = new Date('2026-12-23T02:00:00Z');
  assert.deepStrictEqual(validateManualEdit({ amount: -12.346, post_date: '2026-12-01' }, now), { patch: { amount: -12.35, post_date: '2026-12-01' } });
  assert.deepStrictEqual(validateManualEdit({ amount: 5 }, now), { patch: { amount: 5 } });
  for (const bad of [{}, null, { amount: 0 }, { amount: '5' }, { amount: Infinity }, { amount: 10_000_001 }, { post_date: '2026-02-30' }, { post_date: '2027-01-01' }]) {
    assert.ok(validateManualEdit(bad, now).error, JSON.stringify(bad));
  }
});

console.log(`\n${passed} transaction-import tests passed`);
