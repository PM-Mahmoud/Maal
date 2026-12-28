'use strict';
// Rule application must never overwrite a manual category, even when the user
// edits a row between the rules read and the bulk write (concurrent apply).
const test = require('node:test');
const assert = require('node:assert/strict');

const calls = [];
global.__maalPool = { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [], rowCount: 1 }; } };
const txnDb = require('../db/transactions');

test('applyCategoryAssignments upsert is conditional on source not being manual', async () => {
  calls.length = 0;
  const n = await txnDb.applyCategoryAssignments(7, [{ transaction_id: '1', category_group: 'Food & Dining', category: 'Groceries' }]);
  assert.equal(n, 1);
  const { sql, params } = calls[0];
  assert.match(sql, /ON CONFLICT \(transaction_id\)\s+DO UPDATE SET[\s\S]*WHERE transaction_categories\.source IS DISTINCT FROM 'manual'/);
  assert.match(sql, /t\.user_id = \$1/);
  assert.equal(params[0], 7);
});

test('a row already in the rule’s category is not rewritten or counted', async () => {
  calls.length = 0;
  await txnDb.applyCategoryAssignments(7, [{ transaction_id: '1', category_group: 'Food & Dining', category: 'Groceries' }]);
  assert.match(calls[0].sql, /IS DISTINCT FROM \(EXCLUDED\.category_group, EXCLUDED\.category, EXCLUDED\.source\)/);
});

test('empty assignment list does not query', async () => {
  calls.length = 0;
  assert.equal(await txnDb.applyCategoryAssignments(7, []), 0);
  assert.equal(calls.length, 0);
});
