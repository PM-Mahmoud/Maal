'use strict';
// The stored transaction facts against working everything out again, on a real
// database: after an import, edits, deletes and account changes, and for what
// the pages show. Uses the migrated schema; run by npm run test:goals-db.
const assert = require('node:assert/strict');
const test = require('node:test');
const pool = require('../db/pool');
const facts = require('../db/transaction-facts');
const transactions = require('../db/transactions');
const memberReads = require('../services/member-reads');
const { detectTransactionRelationships } = require('../services/transaction-relationships');
const { normaliseMerchantIdentity, computeLearnedSuggestions, detectRecurringTransactions } = require('../services/transaction-rules');
const { autoCategorize } = require('../lib/transaction-categories');

// The same "random" numbers on every run.
function numbers(seed) {
  let state = seed;
  return (below) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor((state / 2147483648) * below); };
}

const WORDS = ['WOOLWORTHS 1234', 'TRANSFER TO SAVINGS', 'TRANSFER FROM EVERYDAY', 'UBER EATS REFUND', 'UBER EATS', 'NETFLIX.COM',
  'CREDIT CARD', 'PAYMENT THANK YOU', 'HOTEL HOLD', 'HOTEL HOLD REVERSAL', 'OSKO FROM SAM', 'SALARY ACME', 'CORNER MARKET', null, '  '];
const ACCOUNTS = ['feed:everyday', 'feed:saver', 'feed:card', 'feed:loan', null];
const day = (daysAgo) => new Date(Date.UTC(2026, 11, 31) - daysAgo * 86400000).toISOString().slice(0, 10);

const users = [];
async function member() {
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO users (email, name, password_hash) VALUES ($1, 'Facts test', 'x') RETURNING id`,
    [`facts-${process.pid}-${users.length}@example.test`]);
  users.push(id);
  for (const [reference, kind] of [['feed:card', 'credit_card'], ['feed:loan', 'mortgage']]) {
    await pool.query(`INSERT INTO debts (user_id, label, kind, source, account_reference) VALUES ($1, $2, $3, 'connected', $4)`,
      [id, `My ${kind}`, kind, `${id}-${reference}`]);
  }
  return id;
}

/** Writes rows the way an import does, without the refresh. */
async function add(client, userId, random, count, days) {
  const rows = Array.from({ length: count }, () => ({
    description: WORDS[random(WORDS.length)], amount: [10, 25.5, 100][random(3)] * (random(2) ? 1 : -1),
    post_date: random(60) ? day(random(days)) : null, account: ACCOUNTS[random(ACCOUNTS.length)],
  }));
  const { rows: saved } = await client.query(
    `INSERT INTO transactions (user_id, description, amount, post_date, status)
     SELECT $1, *, 'posted' FROM UNNEST($2::text[], $3::numeric[], $4::date[]) RETURNING id`,
    [userId, rows.map((r) => r.description), rows.map((r) => r.amount), rows.map((r) => r.post_date)]);
  await client.query(
    `INSERT INTO transaction_provider_details (transaction_id, user_id, account_reference)
     SELECT id, $1, reference FROM UNNEST($2::bigint[], $3::text[]) AS d(id, reference) WHERE reference IS NOT NULL`,
    [userId, saved.map((r) => r.id), rows.map((r) => r.account && `${userId}-${r.account}`)]);
}

// What every read worked out for itself before the facts were stored.
async function workedOut(userId) {
  const { rows } = await pool.query(
    `SELECT t.id, t.description, t.amount, t.post_date, t.status, pd.account_reference, d.id IS NOT NULL AS on_debt,
            coalesce(d.kind = 'mortgage', FALSE) AS on_loan, c.category_group, c.category, c.source AS category_source
       FROM transactions t
       LEFT JOIN transaction_provider_details pd ON pd.transaction_id = t.id
       LEFT JOIN debts d ON d.user_id = $1 AND d.account_reference = pd.account_reference
       LEFT JOIN transaction_categories c ON c.transaction_id = t.id
      WHERE t.user_id = $1 ORDER BY t.post_date DESC NULLS LAST, t.id DESC`, [userId]);
  const related = new Map();
  for (const found of detectTransactionRelationships(rows)) for (const id of found.transaction_ids) related.set(id, found);
  return rows.map((row) => {
    const found = related.get(row.id);
    const auto = autoCategorize(row.description, row.amount, found?.type);
    return { ...row, merchant_key: normaliseMerchantIdentity(row.description), relationship: found?.type ?? null,
      confidence: found?.confidence ?? null, pair_id: found?.transaction_ids.find((id) => id !== row.id) ?? null,
      loan_payment: found?.loan_payment_id === row.id, auto_group: auto?.group ?? null, auto_category: auto?.category ?? null };
  });
}

const FACTS = ['transaction_id', 'merchant_key', 'relationship', 'confidence', 'pair_id', 'loan_payment', 'auto_group', 'auto_category'];
async function assertStored(userId, when) {
  const { rows } = await pool.query(`SELECT ${FACTS.join(', ')} FROM transaction_facts WHERE user_id = $1 ORDER BY transaction_id`, [userId]);
  const expected = (await workedOut(userId)).map(({ id, ...row }) => ({ ...row, transaction_id: id }))
    .sort((a, b) => Number(a.transaction_id) - Number(b.transaction_id)).map((row) => Object.fromEntries(FACTS.map((name) => [name, row[name]])));
  assert.deepEqual(rows, expected, when);
}

test.after(async () => {
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [users]);
  await pool.end();
});

test('a refresh after any change equals working every transaction out again', async () => {
  const random = numbers(7);
  const userId = await member();
  await facts.writeWithFacts(userId, (client) => add(client, userId, random, 400, 300));
  await assertStored(userId, 'after the first import');
  const pick = `(SELECT id FROM transactions WHERE user_id = $1 ORDER BY md5(id::text || $2) LIMIT 1)`;
  const changes = {
    'an import': (client) => add(client, userId, random, 1 + random(6), 300),
    'a delete': (client, salt) => client.query(`DELETE FROM transactions WHERE id = ${pick}`, [userId, salt]),
    'a new amount': (client, salt) => client.query(`UPDATE transactions SET amount = -amount WHERE id = ${pick}`, [userId, salt]),
    'a new date': (client, salt) => client.query(`UPDATE transactions SET post_date = $3 WHERE id = ${pick}`, [userId, salt, day(random(300))]),
    'a new description': (client, salt) => client.query(`UPDATE transactions SET description = $3 WHERE id = ${pick}`, [userId, salt, WORDS[random(WORDS.length)]]),
  };
  const names = Object.keys(changes);
  for (let i = 0; i < 120; i += 1) {
    const name = names[random(names.length)];
    await facts.writeWithFacts(userId, (client) => changes[name](client, `${i}`));
    await assertStored(userId, `change ${i}: ${name}`);
  }
});

test('a change to a debt, or rows written without a refresh, are noticed by the next read', async () => {
  const random = numbers(11);
  const userId = await member();
  await add(pool, userId, random, 200, 200);
  await transactions.getRelationships(userId);
  await assertStored(userId, 'rows from a script');
  await pool.query(`UPDATE debts SET kind = 'mortgage' WHERE user_id = $1`, [userId]);
  await transactions.getRelationships(userId);
  const { rows: [{ card }] } = await pool.query(
    `SELECT bool_or(f.loan_payment) AS card FROM transaction_facts f
       JOIN transaction_provider_details pd ON pd.transaction_id = f.pair_id WHERE f.user_id = $1 AND pd.account_reference LIKE '%card'`, [userId]);
  assert.equal(card, true, 'what is paid onto a loan is a loan repayment');
  await pool.query(`DELETE FROM debts WHERE user_id = $1`, [userId]);
  await transactions.getRelationships(userId);
  await assertStored(userId, 'after the debts went');
});

test('a write that fails leaves the facts as they were', async () => {
  const random = numbers(13);
  const userId = await member();
  await facts.writeWithFacts(userId, (client) => add(client, userId, random, 50, 60));
  await assert.rejects(facts.writeWithFacts(userId, async (client) => {
    await client.query('DELETE FROM transactions WHERE user_id = $1', [userId]);
    await facts.refreshFacts(client, userId);
    throw new Error('stop');
  }), /stop/);
  await assertStored(userId, 'after the rollback');
});

test('one member’s facts are never read or written for another', async () => {
  const random = numbers(17);
  const [me, other] = [await member(), await member()];
  await facts.writeWithFacts(me, (client) => add(client, me, random, 60, 30));
  await facts.writeWithFacts(other, (client) => add(client, other, random, 60, 30));
  const theirs = (await pool.query('SELECT transaction_id FROM transaction_facts WHERE user_id = $1', [other])).rows;
  const mine = await transactions.getRelationships(me);
  assert.ok(mine.size && theirs.every((row) => !mine.has(row.transaction_id)));
  assert.deepEqual(await transactions.withRelationships(me, [{ id: theirs[0].transaction_id }]), [{ id: theirs[0].transaction_id }]);
});

test('money in and out leaves out accounts taken out of spending, and still sees their side of a move', async () => {
  const userId = await member();
  const { sydneyDate } = require('../lib/market-brief');
  const today = new Date(`${sydneyDate()}T00:00:00Z`);
  const ago = (days) => new Date(today - days * 86400000).toISOString().slice(0, 10);
  await facts.writeWithFacts(userId, async (client) => {
    for (const [amount, description, account, daysAgo] of [
      [-100, 'Groceries', 'feed:everyday', 1], [-9000, 'TFR SAVER', 'feed:everyday', 29], [9000, 'TFR SAVER', 'feed:saver', 31], [-5, 'Old', 'feed:everyday', 30]]) {
      const { rows: [{ id }] } = await client.query(
        `INSERT INTO transactions (user_id, amount, description, post_date) VALUES ($1, $2, $3, $4) RETURNING id`, [userId, amount, description, ago(daysAgo)]);
      await client.query(`INSERT INTO transaction_provider_details (transaction_id, user_id, account_reference) VALUES ($1, $2, $3)`, [id, userId, `${userId}-${account}`]);
    }
  });
  await pool.query('INSERT INTO account_spending_exclusions (user_id, account_key) VALUES ($1, $2)', [userId, `${userId}-feed:saver`]);
  const rows = await transactions.getCashFlowTransactions(userId, 30);
  assert.deepEqual(rows.map((row) => [Number(row.amount), row.relationship_type ?? null]), [[-9000, 'internal_transfer'], [-100, null]]);
});

test('the bills found among the candidates are the bills found among every payment', async () => {
  const { loadForecastInputs } = require('../db/cashflow-forecast');
  const { getEffectivePayments } = require('../db/transaction-detail');
  const shape = (items) => items.map((item) => ({ ...item, lastDate: String(item.lastDate) }));
  let found = 0;
  for (let seed = 1; seed <= 12; seed += 1) {
    const random = numbers(seed * 101);
    const userId = await member();
    const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
    const rows = [];
    for (let merchant = 0; merchant < 40; merchant += 1) {
      const gap = [7, 14, 30, 365, 3, 5, 9][random(7)];
      const base = (random(2) ? -1 : 1) * (5 + random(200));
      const spread = [0, 0.05, 0.17, 0.3, 1][random(5)];
      const accounts = [['everyday'], ['everyday', 'saver'], ['everyday', null]][random(3)];
      const name = `${String.fromCharCode(97 + (merchant % 26)).repeat(4)}${'xyz'[random(3)].repeat(3)} shop`;
      for (let at = random(gap), n = 0; n < 2 + random(14) && at < 900; n += 1, at += Math.max(1, gap + random(5) - 2)) {
        // Now and then two on one day, under other names: the newest entry names the bill.
        for (let twice = random(4) ? 1 : 2; twice; twice -= 1) rows.push({ description: `${name} ${['', 'pty ltd', '1234', 'SHOP'][random(4)]}`.trim(), amount: (base * (1 + (spread * random(100)) / 100)).toFixed(2), status: random(25) ? 'posted' : 'pending',
          post_date: new Date(today - at * 86400000).toISOString().slice(0, 10), account: accounts[random(accounts.length)] });
      }
    }
    const { rows: saved } = await pool.query(
      `INSERT INTO transactions (user_id, description, amount, status, post_date)
       SELECT $1, * FROM UNNEST($2::text[], $3::numeric[], $4::text[], $5::date[]) RETURNING id, amount`,
      [userId, ...['description', 'amount', 'status', 'post_date'].map((name) => rows.map((row) => row[name]))]);
    await pool.query(
      `INSERT INTO transaction_provider_details (transaction_id, user_id, account_reference)
       SELECT id, $1, account FROM UNNEST($2::bigint[], $3::text[]) AS d(id, account) WHERE account IS NOT NULL`,
      [userId, saved.map((row) => row.id), rows.map((row) => row.account && `${userId}-feed:${row.account}`)]);
    for (const row of saved) {
      if (!random(15)) await pool.query('INSERT INTO transaction_meta (transaction_id, user_id, hidden) VALUES ($1, $2, TRUE)', [row.id, userId]);
      if (!random(15) && Math.abs(row.amount) > 2) {
        await pool.query(`INSERT INTO transaction_splits (transaction_id, user_id, position, amount, category_group, hidden)
          VALUES ($1, $2, 0, $3, 'Other', TRUE), ($1, $2, 1, abs($4::numeric) - $3, 'Other', FALSE)`, [row.id, userId, 1 + random(2) / 2, row.amount]);
      }
    }
    await facts.refreshFactsNow(userId);

    const { rows: every } = await pool.query(
      `SELECT t.id, t.description, t.amount, t.status, t.post_date, pd.account_reference, f.relationship AS relationship_type, f.loan_payment AS loan_repayment,
              coalesce(m.hidden, FALSE) AS hidden, (SELECT json_agg(s ORDER BY s.position) FROM transaction_splits s WHERE s.transaction_id = t.id) AS splits
         FROM transactions t JOIN transaction_facts f ON f.transaction_id = t.id
         LEFT JOIN transaction_provider_details pd ON pd.transaction_id = t.id
         LEFT JOIN transaction_meta m ON m.transaction_id = t.id
        WHERE t.user_id = $1 ORDER BY t.post_date DESC, t.id DESC`, [userId]);
    const now = new Date();
    const expected = detectRecurringTransactions(await getEffectivePayments(every), { now });
    const candidates = await transactions.getRecurringCandidates(userId);
    assert.deepEqual(shape(detectRecurringTransactions(await getEffectivePayments(candidates), { now })), shape(expected));
    assert.ok(candidates.length < every.length);
    found += expected.length;

    const lately = [...every].reverse().filter((row) => today - new Date(row.post_date) <= 400 * 86400000).map(({ relationship_type: _, loan_repayment: __, ...row }) => row);
    const inputs = await loadForecastInputs(userId);
    assert.deepEqual(shape(detectRecurringTransactions(inputs.transactions, { now })), shape(detectRecurringTransactions(lately, { now })));
  }
  assert.ok(found > 30, `only ${found} bills in the fixture`);
});

const touched = (plan) => (plan['Actual Rows'] + (plan['Rows Removed by Filter'] || 0) + (plan['Rows Removed by Join Filter'] || 0)) * plan['Actual Loops']
  + (plan.Plans || []).reduce((sum, part) => sum + touched(part), 0);

test('a large first import costs the next change no more than reading it once', async () => {
  const userId = await member();
  await facts.writeWithFacts(userId, (client) => add(client, userId, numbers(23), 4000, 900));
  const client = await pool.connect();
  const plans = [];
  const query = client.query;
  try {
    await client.query('BEGIN');
    await facts.lockFacts(client, userId);
    await add(client, userId, numbers(29), 1, 5);
    client.query = async (text, values) => {
      if (/^\s*(WITH|SELECT)[^]*FROM transactions t\b/.test(text)) {
        const { rows } = await query.call(client, `EXPLAIN (ANALYZE, FORMAT JSON) ${text}`, values);
        plans.push(rows[0]['QUERY PLAN'][0].Plan);
      }
      return query.call(client, text, values);
    };
    await facts.refreshFacts(client, userId);
  } finally {
    client.query = query;
    await query.call(client, 'ROLLBACK');
    client.release();
  }
  assert.equal(plans.length, 2);
  for (const plan of plans) assert.ok(touched(plan) < 200000, `${touched(plan)} rows touched`);
});

test('a large first import is read at full speed straight away', async () => {
  const { spendingTotals } = require('../db/spending-totals');
  const userId = await member();
  const tables = 'transactions, transaction_provider_details, transaction_facts';
  // What the database knew before: nothing of this member.
  await pool.query(`ANALYZE ${tables}`);
  await facts.writeWithFacts(userId, (client) => add(client, userId, numbers(31), 4000, 900));
  const plans = [];
  const query = pool.query;
  pool.query = async (text, values) => {
    if (/^\s*(WITH|SELECT \()/.test(text)) plans.push((await query.call(pool, `EXPLAIN (ANALYZE, FORMAT JSON) ${text}`, values)).rows[0]['QUERY PLAN'][0].Plan);
    return query.call(pool, text, values);
  };
  try { await spendingTotals(userId, { from: '2020-01-01' }); } finally { pool.query = query; }
  assert.equal(plans.length, 2);
  for (const plan of plans) assert.ok(touched(plan) < 200000, `${touched(plan)} rows touched`);
  const { rows: [state] } = await pool.query('SELECT transactions FROM transaction_fact_state WHERE user_id = $1', [userId]);
  assert.equal(state.transactions, 4000);
});

test('the database counts again after every large import, and not otherwise', async () => {
  const userId = await member();
  let counts = 0;
  const change = (write) => facts.writeWithFacts(userId, async (client) => {
    delete client.query; // the last run's count, on the same pooled connection
    const query = client.query;
    client.query = function counting(text, ...rest) {
      if (/hellomaal_count_transactions/.test(text)) counts += 1;
      return query.call(client, text, ...rest);
    };
    await write(client);
  });
  const during = async (write) => { counts = 0; await change(write); return counts; };
  assert.equal(await during((client) => add(client, userId, numbers(31), 100, 300)), 0, 'a few rows');
  assert.equal(await during((client) => add(client, userId, numbers(37), 1000, 300)), 2, 'a first import: before and after its facts');
  assert.equal(await during(async () => {}), 0, 'no change');
  assert.equal(await during((client) => client.query('DELETE FROM transactions WHERE user_id = $1', [userId])), 0, 'a bank removed');
  assert.equal(await during((client) => add(client, userId, numbers(41), 1000, 300)), 2, 'the same bank connected again');
});

// The sample member's two sizes: as seeded, and after years of use.
for (const count of [86, 5160]) {
  test(`what the pages show is the same to the cent with ${count} transactions`, async () => {
    const random = numbers(count);
    const userId = await member();
    await facts.writeWithFacts(userId, (client) => add(client, userId, random, count, Math.round(count / 4)));
    await pool.query(
      `INSERT INTO transaction_categories (transaction_id, user_id, category_group, category, source)
       SELECT id, $1, 'Shopping', 'General retail', 'manual' FROM transactions WHERE user_id = $1 AND id % 9 = 0`, [userId]);
    await pool.query(
      `INSERT INTO transaction_category_feedback (transaction_id, user_id, merchant_key, amount_direction, category_group, category)
       SELECT id, $1, 'corner market', CASE WHEN amount < 0 THEN 'debit' ELSE 'credit' END, 'Food & Dining', 'Groceries'
         FROM transactions WHERE user_id = $1 AND description = 'CORNER MARKET' ORDER BY id LIMIT 3`, [userId]);
    const all = await workedOut(userId);
    const learned = new Map(computeLearnedSuggestions(await transactions.getLearnedCategoryPreferences(userId),
      all.filter((row) => !row.category_group).map(({ merchant_key: _, ...row }) => row)).map((s) => [s.transaction_id, s]));
    const before = all.map((row) => {
      const s = learned.get(row.id);
      const [group, source] = row.category_group ? [row.category_group, row.category_source]
        : s ? [s.category_group, 'learned'] : row.auto_group ? [row.auto_group, 'auto'] : [null, null];
      return [row.id, Number(row.amount), group, source, row.relationship];
    });
    const shown = await memberReads.transactions(userId, { from: '2000-01-01' });
    assert.deepEqual(shown.map((row) => [row.id, Number(row.amount), row.category_group, row.category_source, row.relationship_type ?? null]),
      before.filter(([id]) => all.find((row) => row.id === id).post_date));

    const now = new Date();
    const bills = detectRecurringTransactions(all.slice(0, 2000).map(({ merchant_key: _, ...row }) => ({
      ...row, relationship_type: row.relationship, loan_repayment: row.loan_payment })), { now });
    const { recurring } = await memberReads.recurring(userId);
    assert.deepEqual(recurring.map((r) => [r.merchant_key, r.averageAmount, r.nextEstimate]),
      bills.map((r) => [r.merchant_key, r.averageAmount, r.nextEstimate]));
  });
}
