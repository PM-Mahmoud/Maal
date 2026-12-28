'use strict';
// Opt-in PostgreSQL contract test for db/goals.js categoryTotals: a goal that
// follows a spending category counts split transactions by their parts. Writes
// two throwaway members and removes them. CI runs it after the migrations.
const assert = require('assert');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('↷ Goals PostgreSQL contract skipped: set DATABASE_URL to a migrated local *_test database');
    return;
  }
  const url = new URL(process.env.DATABASE_URL);
  if (!new Set(['localhost', '127.0.0.1', '::1']).has(url.hostname) || !url.pathname.endsWith('_test')) {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }
  const pool = require('../db/pool');
  const { categoryTotals } = require('../db/goals');
  const users = [];
  const addUser = async (n) => {
    const { rows } = await pool.query(`INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id`, [`goals-db-${n}@example.test`]);
    users.push(rows[0].id);
    return rows[0].id;
  };
  const addTxn = async (userId, amount, group, parts = []) => {
    const { rows } = await pool.query(
      `INSERT INTO transactions (user_id, post_date, description, amount) VALUES ($1, '2026-12-01', 'Test', $2) RETURNING id`, [userId, amount]);
    const id = rows[0].id;
    if (group) await pool.query('INSERT INTO transaction_categories (transaction_id, user_id, category_group) VALUES ($1, $2, $3)', [id, userId, group]);
    for (const [i, [name, part]] of parts.entries()) {
      await pool.query('INSERT INTO transaction_splits (transaction_id, user_id, position, amount, category_group) VALUES ($1, $2, $3, $4, $5)', [id, userId, i, part, name]);
    }
  };
  try {
    const me = await addUser(1);
    const other = await addUser(2);
    await addTxn(me, -100, 'Travel');
    await addTxn(me, -90, 'Travel', [['Travel', 30.1], ['Groceries', 59.9]]); // only 30.10 is Travel
    await addTxn(me, -50, 'Groceries', [['Travel', 20], ['Groceries', 30]]); // a part of another category
    await addTxn(me, 25, 'Travel', [['Travel', 10], ['Groceries', 15]]); // a split refund comes back down
    await addTxn(me, -40, null, [['Travel', 5], ['Groceries', 35]]); // split without its own category
    await addTxn(other, -999, 'Travel');
    assert.deepStrictEqual(await categoryTotals(me, ['Travel']), { Travel: 145.1 });
    assert.deepStrictEqual(await categoryTotals(me, ['Travel', 'Groceries']), { Travel: 145.1, Groceries: 109.9 });
    assert.deepStrictEqual(await categoryTotals(other, ['Travel']), { Travel: 999 });
    console.log('✓ Goals that follow a category count split transactions by their parts');
  } finally {
    await pool.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [users]).catch((e) => console.error('clean-up failed:', e.message));
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
