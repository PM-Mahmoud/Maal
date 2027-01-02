'use strict';
// The small answers the website draws from, against the full rows they replace:
// the same figures to the cent, on a real database. Run by npm run test:goals-db.
const assert = require('node:assert/strict');
const test = require('node:test');
const pool = require('../db/pool');
const facts = require('../db/transaction-facts');
const memberReads = require('../services/member-reads');
const { spendingTotals } = require('../db/spending-totals');
const { transactionRows } = require('../db/transaction-rows');
const { getTransactionsInRange } = require('../db/reports');
const { loadHome, loadHomePage } = require('../services/home');

// The same "random" numbers on every run.
function numbers(seed) {
  let state = seed;
  return (below) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor((state / 2147483648) * below); };
}
const WORDS = ['WOOLWORTHS 1234', 'TRANSFER TO SAVINGS', 'TRANSFER FROM EVERYDAY', 'UBER EATS', 'NETFLIX.COM', 'CREDIT CARD', 'PAYMENT THANK YOU',
  'SALARY ACME', 'CORNER MARKET', 'Line\nbreak "quoted" \\ café', 'RENT', null];
const GROUPS = [['Shopping', 'General retail'], ['Food & Dining', 'Groceries'], ['Food & Dining', null], ['Travel', 'Flights'], ['Income', 'Salary']];
const TODAY = new Date(2026, 11, 31);
const FROM = '2024-01-01';
const day = (ago) => new Date(Date.UTC(2026, 11, 31) - ago * 86400000).toISOString().slice(0, 10);

const users = [];
async function member(count) {
  const random = numbers(count);
  const { rows: [{ id: userId }] } = await pool.query(
    `INSERT INTO users (email, name, password_hash) VALUES ($1, 'Answers test', 'x') RETURNING id`, [`answers-${process.pid}-${users.length}@example.test`]);
  users.push(userId);
  const rows = Array.from({ length: count }, () => ({
    description: WORDS[random(WORDS.length)], amount: ((1 + random(30000)) / 100) * (random(3) ? -1 : 1), status: random(20) ? 'posted' : 'pending',
    post_date: random(80) ? day(random(1000)) : null, account: ['everyday', 'saver', 'hidden', null][random(4)],
  }));
  await facts.writeWithFacts(userId, async (client) => {
    const { rows: saved } = await client.query(
      `INSERT INTO transactions (user_id, description, amount, status, post_date)
       SELECT $1, * FROM UNNEST($2::text[], $3::numeric[], $4::text[], $5::date[]) RETURNING id, amount, description`,
      [userId, ...['description', 'amount', 'status', 'post_date'].map((name) => rows.map((row) => row[name]))]);
    await client.query(
      `INSERT INTO transaction_provider_details (transaction_id, user_id, account_reference)
       SELECT id, $1, account FROM UNNEST($2::bigint[], $3::text[]) AS d(id, account) WHERE account IS NOT NULL`,
      [userId, saved.map((row) => row.id), rows.map((row) => row.account && `${userId}-${row.account}`)]);
    for (const [i, row] of saved.entries()) {
      const pick = random(40);
      if (pick < 6) await client.query(`INSERT INTO transaction_categories (transaction_id, user_id, category_group, category, source) VALUES ($1, $2, $3, $4, $5)`,
        [row.id, userId, ...GROUPS[pick % 5], pick % 2 ? 'manual' : 'rule']);
      if (pick === 7 || pick === 8) await client.query(
        `INSERT INTO transaction_meta (transaction_id, user_id, hidden, note, merchant_name, description, reviewed_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [row.id, userId, pick === 7, i % 2 ? 'A note' : null, i % 3 ? 'My shop' : null, i % 5 ? null : 'Mine', i % 4 ? null : '2026-01-01']);
      if (pick > 36 && Math.abs(row.amount) > 2) await client.query(
        `INSERT INTO transaction_splits (transaction_id, user_id, position, amount, category_group, category, hidden)
         VALUES ($1, $2, 0, 1.25, 'Travel', NULL, $4), ($1, $2, 1, abs($3::numeric) - 1.25, 'Shopping', 'Books', FALSE)`, [row.id, userId, row.amount, pick === 37]);
    }
    await client.query(
      `INSERT INTO transaction_category_feedback (transaction_id, user_id, merchant_key, amount_direction, category_group, category)
       SELECT id, $1, 'corner market', CASE WHEN amount < 0 THEN 'debit' ELSE 'credit' END, 'Food & Dining', 'Groceries'
         FROM transactions WHERE user_id = $1 AND description = 'CORNER MARKET' ORDER BY id LIMIT 4`, [userId]);
  });
  await pool.query('INSERT INTO account_spending_exclusions (user_id, account_key) VALUES ($1, $2)', [userId, `${userId}-hidden`]);
  return userId;
}

test.after(async () => {
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [users]);
  await pool.end();
});

// What the pages read of a row; dates as the day, and nothing where it is empty.
const FIELDS = ['id', 'description', 'merchant', 'amount', 'status', 'account_reference', 'category_group', 'category', 'category_source', 'category_confidence',
  'relationship_type', 'relationship_confidence', 'account_excluded', 'hidden', 'reviewed', 'note', 'merchant_name', 'description_override', 'tags', 'splits'];
const plain = (row) => JSON.parse(JSON.stringify({
  ...Object.fromEntries(FIELDS.map((name) => [name, row[name] ?? undefined])),
  id: String(row.id), amount: Number(row.amount), account_excluded: !!row.account_excluded || undefined,
  category_confidence: row.category_confidence == null ? undefined : Number(row.category_confidence),
}));
const dayOf = (row) => (row.post_date instanceof Date
  ? `${row.post_date.getFullYear()}-${String(row.post_date.getMonth() + 1).padStart(2, '0')}-${String(row.post_date.getDate()).padStart(2, '0')}` : String(row.post_date).slice(0, 10));
const read = async (userId, options) => (await import('../shared/transaction-rows.mjs')).readRows(JSON.parse(await transactionRows(userId, options)));

for (const count of [86, 5160]) {
  test(`every figure from the totals equals the one from the rows, ${count} transactions`, async () => {
    const userId = await member(count);
    const overview = await import('../shared/spending-overview.mjs');
    const breakdown = await import('../shared/spending-breakdown.mjs');
    const { usualMonth } = await import('../shared/usual-month.mjs');
    const { effectiveTransactions } = await import('../shared/transaction-splits.mjs');
    const { totalRows } = await import('../shared/spending-totals.mjs');
    const raw = await memberReads.transactions(userId, { from: FROM });
    const before = effectiveTransactions(raw);
    const answer = await spendingTotals(userId, { from: FROM, daily: '2026-09-01' });
    const after = totalRows(answer);
    const byMonth = await spendingTotals(userId, { from: FROM });

    for (const excluded of [undefined, [], ['Travel', 'Income']]) {
      const figures = (rows) => ({
        flow: overview.monthlyCashFlow(rows, 2026, 11, 36, excluded),
        tables: [11, 10, 3].map((month) => breakdown.breakdownTable(rows, 2026, month, excluded)),
        inside: ['Food & Dining', 'Travel', 'Shopping'].map((group) => overview.subcategoryBreakdown(rows, 2026, 11, group, excluded)),
        history: breakdown.categoryHistory(rows, 'Food & Dining', 2026, 11, 24, excluded),
        first: breakdown.firstDataKey(rows),
        income: breakdown.averageMonthlyIncome(rows, TODAY, 3),
      });
      const daily = (rows) => ({
        months: [11, 10, 9, 8].map((month) => overview.monthCumulative(rows, 2026, month, excluded, TODAY)),
        usual: usualMonth(rows, TODAY, excluded),
      });
      assert.deepEqual(figures(after), figures(before));
      assert.deepEqual(daily(after), daily(before));
      assert.deepEqual(figures(totalRows(byMonth)), figures(before));
    }
    assert.equal(answer.any, raw.length > 0);
    assert.equal(answer.last, before.map(dayOf).sort().at(-1));
    assert.ok(JSON.stringify(byMonth).length < 20 * 1024);
  });

  test(`the listed rows are the ones sent before, ${count} transactions`, async () => {
    const userId = users.at(-1);
    const before = await memberReads.transactions(userId, { from: FROM });
    const { rows, truncated } = await read(userId, { from: FROM });
    assert.equal(truncated, false);
    assert.deepEqual(rows.map(plain), before.map(plain));
    assert.deepEqual(rows.map(dayOf), before.map(dayOf));

    const all = (await getTransactionsInRange(userId, FROM, '2026-06-30', { includeExcluded: true })).rows;
    const withExcluded = (await read(userId, { from: FROM, to: '2026-06-30', all: true })).rows;
    const marks = (list) => list.map((row) => `${row.id}:${row.account_excluded === true}:${row.own_entry}`).sort();
    assert.deepEqual(marks(withExcluded), marks(all));
    assert.ok(withExcluded.some((row) => row.account_excluded));

    const inCategory = (row) => row.category_group === 'Travel' || row.splits.some((part) => part.category_group === 'Travel');
    assert.deepEqual((await read(userId, { from: FROM, category: 'Travel' })).rows.map(plain), rows.filter(inCategory).map(plain));
    const latest = await read(userId, { from: FROM, latest: 5 });
    assert.deepEqual(latest.rows.map(plain), rows.slice(0, 5).map(plain));
    assert.equal(latest.truncated, true);
  });

  test(`Home says the same from its small answer, ${count} transactions`, async () => {
    const userId = users.at(-1);
    await pool.query(`INSERT INTO budgets (user_id, category_group, monthly_amount) VALUES ($1, NULL, 4000), ($1, 'Travel', 50)`, [userId]);
    await pool.query(`INSERT INTO net_worth_snapshots (user_id, snap_date, net_worth, assets_total, invest_balance, debts_total)
      SELECT $1, CURRENT_DATE - n, 1000.10 - n * 33.33, 2000.55 + n, 10.01, n * 0.07 FROM generate_series(0, 40, 2) n`, [userId]);
    const { homeSpending } = await import('../shared/home-spending.mjs');
    const { homeBudgetFrom } = await import('../shared/home-budget.mjs');
    const { unpackHistory } = await import('../shared/net-worth-history.mjs');
    const full = await loadHome(userId, { from: '2026-07-01' });
    const page = await loadHomePage(userId, { today: TODAY });
    assert.deepEqual(page.errors, []);
    const { any, ...spending } = page.spending;
    assert.equal(any, true);
    assert.deepEqual(spending, homeSpending(full.transactions, TODAY, full.settings.excluded_groups));
    assert.deepEqual(page.budget, homeBudgetFrom({ ...full, today: TODAY }).budget);
    assert.ok(page.budget.spent > 0);
    const money = (row) => [row.netWorth, row.assets, row.investments, row.debts].map(Number);
    assert.equal(unpackHistory(page.history).length, 21);
    assert.deepEqual(unpackHistory(page.history).map(money), full.snapshots.map(money));
  });
}

test('one member’s answers hold nothing of another’s', async () => {
  const [mine, theirs] = [await member(40), await member(60)];
  const ids = new Set((await pool.query('SELECT id FROM transactions WHERE user_id = $1', [mine])).rows.map((row) => String(row.id)));
  const { rows } = await read(mine, { from: '2000-01-01', all: true });
  assert.ok(rows.length && rows.every((row) => ids.has(row.id)));
  assert.notDeepEqual(await spendingTotals(mine, { from: FROM }), await spendingTotals(theirs, { from: FROM }));
});

test('a member with no transactions gets empty answers', async () => {
  const userId = await member(0);
  assert.deepEqual(await read(userId, { from: FROM }), { rows: [], truncated: false, firstDay: null });
  assert.deepEqual(await spendingTotals(userId, { from: FROM }), { from: FROM, any: false, last: null, totals: [] });
  const page = await loadHomePage(userId, { today: TODAY });
  assert.equal(page.spending.any, false);
  assert.equal(page.spending.total, 0);
});
