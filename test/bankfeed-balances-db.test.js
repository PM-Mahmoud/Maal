'use strict';
// Opt-in PostgreSQL contract test for db/bankfeed-import.js: bank balances reach
// the tables net worth and the score read, a member's own choices survive an
// import, and disconnecting removes it all. Writes two throwaway members and
// removes them. CI runs it after the migrations.
const assert = require('assert');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('↷ Bank balances PostgreSQL contract skipped: set DATABASE_URL to a migrated local *_test database');
    return;
  }
  const url = new URL(process.env.DATABASE_URL);
  if (!new Set(['localhost', '127.0.0.1', '::1']).has(url.hostname) || !url.pathname.endsWith('_test')) {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }
  const pool = require('../db/pool');
  const base = require('../db/bankfeed-import').createStore('bankfeed-a');
  const connectionOf = new Map();
  // Writes the way an import does: with the connection it started from.
  const store = {
    ...base,
    replaceAccounts: (userId, accounts, connectionId = connectionOf.get(userId)) => base.replaceAccounts(userId, accounts, { connectionId }),
    upsertTransactions: (userId, rows, connectionId = connectionOf.get(userId)) => base.upsertTransactions(userId, rows, { connectionId }),
  };
  const connect = async (userId) => {
    const { rows } = await pool.query(`INSERT INTO provider_connections (user_id, provider, access_token_encrypted) VALUES ($1, 'bankfeed-a', 'x') RETURNING id`, [userId]);
    connectionOf.set(userId, rows[0].id);
  };
  const jobs = require('../db/background-jobs');
  const health = require('../db/connection-health');
  const { setAccountPreference } = require('../db/account-preferences');
  const { getAssetSummary } = require('../db/assets');
  const users = [];
  const addUser = async (n) => {
    const { rows } = await pool.query(`INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id`, [`bank-db-${n}@example.test`]);
    users.push(Number(rows[0].id));
    await connect(Number(rows[0].id));
    return Number(rows[0].id);
  };
  const account = (id, account_type, account_kind, balance, extra = {}) => ({
    account_reference: `bankfeed-a:${id}`, institution_name: 'NAB', institution_type: 'bank', account_type, account_kind,
    label: `Bank ${id}`, balance, currency: 'AUD', status: 'active', ...extra,
  });
  const rowsOf = async (table, userId) => (await pool.query(`SELECT * FROM ${table} WHERE user_id = $1 ORDER BY 1`, [userId])).rows;
  try {
    const me = await addUser(1);
    const other = await addUser(2);
    await pool.query(`INSERT INTO cash_accounts (user_id, label, balance, source) VALUES ($1, 'Typed in', 100, 'manual')`, [me]);
    const everyday = account('every-day_1', 'cash', 'transaction', 1200.6);
    const loan = account('loan', 'liability', 'mortgage', -500000);
    const usd = account('usd', 'cash', 'transaction', 999, { currency: 'USD' });
    await store.replaceAccounts(other, [account('theirs', 'cash', 'savings', 77)]);
    await store.replaceAccounts(me, [everyday, loan, usd, account('super', 'super', null, 40000), account('shares', 'brokerage', null, 3000)]);

    // The same reader net worth and the score use. The US dollar account waits for the member.
    const totals = await getAssetSummary(me);
    const typed = JSON.stringify(totals);
    const [cash] = (await rowsOf('cash_accounts', me)).filter((row) => row.account_reference === everyday.account_reference);
    assert.equal(Number(cash.balance), 1201);
    assert.equal(cash.source, 'connected');
    const [debt] = await rowsOf('debts', me);
    assert.deepEqual([Number(debt.balance), debt.kind], [500000, 'mortgage']);
    assert.equal(Number((await rowsOf('super_accounts', me))[0].balance), 40000);
    assert.equal(Number((await rowsOf('investments', me))[0].value), 3000);
    assert.match(typed, /1301/, `cash of 100 + 1,201 is in the summary: ${typed}`);
    assert.match(typed, /500000/);
    assert.doesNotMatch(typed, /2300/, 'US dollars are not added to Australian ones');

    // The member renames it, hides it and fills in the loan's rate. The next import keeps all of that.
    await setAccountPreference(me, 'cash_accounts', cash.id, { displayName: 'Bills', include: false });
    await pool.query('UPDATE debts SET interest_rate = 6.1, min_payment = 3000 WHERE id = $1', [debt.id]);
    await store.replaceAccounts(me, [{ ...everyday, balance: 50, label: 'New bank name', account_ending: '1041' }, { ...loan, balance: -499000 }]);
    const [after] = (await rowsOf('cash_accounts', me)).filter((row) => row.account_reference);
    assert.deepEqual([after.id, after.label, Number(after.balance), after.include_in_net_worth, after.account_ending], [cash.id, 'Bills', 50, false, '1041']);
    const [loanAfter] = await rowsOf('debts', me);
    assert.deepEqual([loanAfter.id, Number(loanAfter.balance), Number(loanAfter.interest_rate), Number(loanAfter.min_payment)], [debt.id, 499000, 6.1, 3000]);
    // Accounts no longer shared go. The typed-in one and the other member's stay.
    assert.deepEqual((await rowsOf('cash_accounts', me)).map((row) => row.label), ['Typed in', 'Bills']);
    assert.equal((await rowsOf('super_accounts', me)).length + (await rowsOf('investments', me)).length, 0);
    assert.equal(Number((await rowsOf('cash_accounts', other))[0].balance), 77);

    // Payments set up at the bank: each import replaces a list, and one that couldn't be read stays.
    const { listPaymentPlans } = require('../db/bank-payment-plans');
    const plan = (name, extra = {}) => ({ account_reference: everyday.account_reference, name, amount: 12.34, currency: 'AUD', next_date: '2027-01-05', last_date: null, final_date: null, frequency: 'monthly', skip_next: false, ...extra });
    const savePlans = (userId, plans, accountReferences = [everyday.account_reference, 'bankfeed-a:theirs'], connectionId = connectionOf.get(userId)) => base.replacePaymentPlans(userId, plans, { connectionId, accountReferences });
    await savePlans(me, { scheduled: [plan('Old rent')], direct_debit: [plan('AGL', { amount: null, next_date: null })] });
    await savePlans(me, { scheduled: [plan('Rent')], direct_debit: null });
    await savePlans(other, { scheduled: [plan('Theirs', { account_reference: 'bankfeed-a:theirs' })], direct_debit: [] });
    assert.deepEqual((await listPaymentPlans(me)).map((row) => [row.kind, row.name, row.amount, row.next_date, row.account_label]).sort(),
      [['direct_debit', 'AGL', null, null, 'Bills'], ['scheduled', 'Rent', '12.34', '2027-01-05', 'Bills']]);
    // An account that is no longer shared loses its rows even when neither list could be read.
    await savePlans(me, { scheduled: null, direct_debit: null }, []);
    assert.equal((await rowsOf('bank_payment_plans', me)).length, 0);
    await savePlans(me, { scheduled: [plan('Rent'), plan('Not shared', { account_reference: 'bankfeed-a:gone' })], direct_debit: [] });
    assert.equal((await rowsOf('bank_payment_plans', me)).length, 1);

    // Net worth history starts on the first day with a figure, for each member alone.
    const { getSnapshots } = require('../db/snapshots');
    const { getSnapshotsFrom } = require('../db/briefs');
    const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const snap = (userId, n, assets, debts) => pool.query('INSERT INTO net_worth_snapshots (user_id, snap_date, net_worth, assets_total, debts_total) VALUES ($1, $2, $3, $4, $5)', [userId, daysAgo(n), assets - debts, assets, debts]);
    await snap(other, 9, 7, 0);
    for (const n of [8, 7]) await snap(me, n, 0, 0);
    assert.deepEqual([await getSnapshots(me, 30), await getSnapshotsFrom(me, daysAgo(30))], [[], []], 'nothing added yet');
    await snap(me, 6, 500, 500);
    await snap(me, 5, 0, 0);
    await snap(me, 4, 77000, 522000);
    const worth = (rows) => rows.map((row) => Number(row.net_worth));
    assert.deepEqual(worth(await getSnapshots(me, 30)), [0, 0, -445000], 'a $0 day after that is real');
    assert.deepEqual(worth(await getSnapshotsFrom(me, daysAgo(30))), [0, 0, -445000]);

    // Another member's reference is refused, and nothing is half saved.
    await assert.rejects(() => store.replaceAccounts(me, [everyday, account('theirs', 'cash', 'savings', 1)]), /another member/);
    assert.equal(Number((await rowsOf('cash_accounts', other))[0].balance), 77);
    assert.equal(Number((await rowsOf('cash_accounts', me))[1].balance), 50);

    // The renewal reminder finds a connected member whose permission ends soon.
    const until = new Date(Date.now() + 14 * 86400000);
    await health.upsertHealth(me, 'bankfeed-a', { status: 'healthy', consentExpiresAt: new Date(Date.now() + 86400000), details: { banks: [{ name: 'NAB' }] } });
    await health.upsertHealth(other, 'bankfeed-a', { status: 'healthy', consentExpiresAt: new Date(Date.now() + 90 * 86400000) });
    await health.mergeDetails(me, 'bankfeed-a', { reminded: { nab: 'x' } });
    const due = (await health.listExpiringConsents('bankfeed-a', until)).filter((row) => users.includes(row.user_id));
    assert.deepEqual(due.map((row) => [row.user_id, row.details]), [[me, { banks: [{ name: 'NAB' }], reminded: { nab: 'x' } }]]);

    // The runner sleeps until the next job in its queues.
    const queue = `bank-db-${me}`;
    assert.equal(await jobs.nextDueAt([queue]), null);
    const runAt = new Date(Date.now() + 60000);
    await jobs.enqueueJob({ userId: me, queue, jobType: 't', runAt });
    assert.equal(new Date(await jobs.nextDueAt([queue])).getTime(), runAt.getTime());

    // Disconnecting removes the connection and all it brought in, for this member only.
    const transaction = (id) => ({ provider_id: `bankfeed-a:${id}`, account_reference: everyday.account_reference, description: 'Shop', amount: -5, status: 'posted', post_date: '2026-12-01' });
    await store.upsertTransactions(me, [transaction('t1')]);
    await store.upsertTransactions(other, [transaction('t2')]);
    const [mine] = await rowsOf('transactions', me);
    const { getDetail } = require('../db/transaction-detail');
    assert.equal((await getDetail(me, mine.id)).account_label, 'Bills', 'a transaction shows its account by name');
    assert.equal((await getDetail(me, mine.id)).account_ending, '1041');
    assert.equal(await getDetail(other, mine.id), null);
    // Money onto the loan is a repayment. The same move onto a card isn't one.
    const txns = require('../db/transactions');
    await store.upsertTransactions(me, [transaction('t1'), { ...transaction('out'), description: 'Transfer to loan', amount: -4000 },
      { ...transaction('in'), description: 'Transfer from offset', amount: 4000, account_reference: loan.account_reference }]);
    const repayments = async () => (await txns.withRelationships(me, await txns.getTransactionsWithCategory(me))).filter((row) => row.loan_repayment).map((row) => Number(row.amount));
    assert.deepEqual(await repayments(), [-4000]);
    await pool.query("UPDATE debts SET kind = 'credit_card', label = 'Platinum' WHERE user_id = $1", [me]);
    assert.deepEqual(await repayments(), []);
    assert.ok((await txns.getPaymentsOut(me)).every((row) => row.account_reference === everyday.account_reference));
    await pool.query(`INSERT INTO transactions (user_id, description, amount, post_date) VALUES ($1, 'Typed in', -9, '2026-12-01')`, [me]);
    await pool.query(`INSERT INTO account_net_worth_snapshots (user_id, account_key, snap_date, net_worth) VALUES ($1, $2, '2026-12-01', 5), ($1, 'cash:1', '2026-12-01', 5)`, [me, everyday.account_reference]);
    assert.deepEqual(await store.listBanks(me), [{ name: 'NAB', accounts: 2 }]);
    await store.removeConnection(me);
    assert.deepEqual((await rowsOf('cash_accounts', me)).map((row) => row.label), ['Typed in']);
    assert.deepEqual((await rowsOf('transactions', me)).map((row) => row.description), ['Typed in']);
    for (const table of ['bank_payment_plans', 'debts', 'linked_accounts', 'account_preferences', 'provider_connections']) {
      assert.equal((await rowsOf(table, me)).length, 0, table);
    }
    const history = await pool.query('SELECT account_key FROM account_net_worth_snapshots WHERE user_id = $1', [me]);
    assert.deepEqual(history.rows.map((row) => row.account_key), ['cash:1']);
    assert.equal((await rowsOf('transactions', other)).length, 1);
    assert.equal((await rowsOf('cash_accounts', other)).length, 1);
    assert.equal((await rowsOf('bank_payment_plans', other)).length, 1);
    // An import that was still running cannot bring anything back.
    await assert.rejects(() => savePlans(me, { scheduled: [plan('Rent')], direct_debit: [] }), /provider connection/);
    await assert.rejects(() => store.replaceAccounts(me, [everyday]), /provider connection/);
    await assert.rejects(() => store.upsertTransactions(me, [transaction('t3')]), /provider connection/);
    assert.equal((await rowsOf('linked_accounts', me)).length, 0);
    // Not even after they connect again: that is a new connection, and the old import isn't part of it.
    const old = connectionOf.get(me);
    await connect(me);
    await assert.rejects(() => store.replaceAccounts(me, [everyday], old), /provider connection/);
    await assert.rejects(() => store.upsertTransactions(me, [transaction('t3')], old), /provider connection/);
    await store.replaceAccounts(me, [loan]);
    assert.equal((await rowsOf('debts', me)).length, 1);

    // A repayment that arrives on the loan is marked, so no page counts it as income.
    await store.upsertTransactions(me, [
      { ...transaction('repaid'), amount: 30, account_reference: loan.account_reference },
      { ...transaction('pay'), amount: 40, account_reference: everyday.account_reference },
    ]);
    const { getTransactionsWithCategory, getCashFlowTransactions } = require('../db/transactions');
    const day = transaction('repaid').post_date;
    const credits = (rows) => rows.filter((row) => [30, 40].includes(Number(row.amount))).map((row) => [Number(row.amount), row.on_debt]).sort();
    const marked = [[30, true], [40, false]];
    assert.deepStrictEqual(credits(await getTransactionsWithCategory(me)), marked);
    assert.deepStrictEqual(credits((await require('../db/reports').getTransactionsInRange(me, day, day)).rows), marked);
    const between = await require('../db/briefs').getTransactionsBetween(me, day, day);
    assert.deepStrictEqual(between.map((row) => Number(row.amount)).filter((amount) => amount > 0), [40], 'nor does the weekly recap');
    assert.ok(Array.isArray(await getCashFlowTransactions(me)));
    assert.deepStrictEqual(credits((await require('../db/data-export').loadDataExport(me)).transactions), marked, 'the download knows them too');
    // A move to an account left out of spending, arriving after the days asked for, is still the member's own money.
    const spare = usd.account_reference;
    await store.upsertTransactions(me, [
      { ...transaction('moved'), description: 'Transfer out', amount: -77 },
      { ...transaction('arrived'), description: 'Transfer in', amount: 77, account_reference: spare, post_date: '2026-12-03' },
      { ...transaction('rent'), description: 'Transfer Monthly Rent', amount: -640 },
    ]);
    await pool.query('INSERT INTO account_spending_exclusions (user_id, account_key) VALUES ($1, $2)', [me, spare]);
    const { withRelationships } = require('../db/transactions');
    const recap = require('../lib/weekly-recap').summariseFlows(await require('../db/briefs').getTransactionsBetween(me, day, day), day, day);
    assert.deepStrictEqual(recap.categories.find((c) => c.group === 'Housing')?.amount, 640);
    assert.ok(!recap.categories.some((c) => c.amount === 77), 'the move is not spending');
    const listed = await withRelationships(me, await getTransactionsWithCategory(me, 500, { spendingOnly: true }), { from: day, to: day });
    assert.deepStrictEqual(listed.filter((row) => row.relationship_type === 'internal_transfer').map((row) => Number(row.amount)), [-77]);
    const { rows: [moved] } = await pool.query('SELECT id FROM transactions WHERE user_id = $1 AND amount = -77', [me]);
    assert.deepStrictEqual(await withRelationships(other, [{ id: moved.id }]), [{ id: moved.id }], 'nor is it looked up for anyone else');
    await pool.query('DELETE FROM transactions WHERE user_id = $1 AND description LIKE $2', [me, 'Transfer%']);

    // The forecast reads what could be regular: monthly pay, but not what is paid onto the loan.
    const monthly = (name, amount, reference) => [20, 50, 80].map((daysAgo, n) => ({ ...transaction(`${name}${n}`), description: `${name} payment`, amount,
      account_reference: reference, post_date: new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10) }));
    await store.upsertTransactions(me, [...monthly('acme', 40, everyday.account_reference), ...monthly('lender', 90, loan.account_reference)]);
    const forecast = await require('../db/cashflow-forecast').loadForecastInputs(me);
    assert.deepStrictEqual(forecast.transactions.map((row) => Number(row.amount)).filter((amount) => amount > 0), [40, 40, 40], 'nor does the forecast');

    // A new consent isn't folded into an import that has already read the bank.
    const runs = require('../db/import-runs');
    const queue2 = (requestKey, startAfterNow) => runs.enqueueImportRun(me, { provider: 'bankfeed-a', requestKey, startAfterNow });
    const first = (await queue2('one', true)).run;
    assert.equal((await queue2('two', true)).run.id, first.id, 'one still waiting will read the new data');
    await pool.query(`UPDATE import_runs SET status = 'running' WHERE id = $1`, [first.id]);
    assert.equal((await queue2('three', false)).run.id, first.id);
    const second = (await queue2('four', true)).run;
    assert.notEqual(second.id, first.id);
    assert.equal((await store.getLastImport(me)).status, 'queued');

    // Once the newer import starts, on another server say, the older one may not write over it.
    const startRun = async (run) => {
      const { rows: [job] } = await pool.query(`UPDATE background_jobs SET status = 'running', locked_by = 'w' || id, attempts = 1,
        lease_expires_at = now() + interval '1 minute' WHERE id = $1 RETURNING *`, [run.background_job_id]);
      const attempt = { token: `t${job.id}`, jobId: job.id, workerId: job.locked_by, attempts: 1 };
      await runs.startImportRun(run.id, me, attempt);
      return attempt;
    };
    await pool.query(`UPDATE import_runs SET status = 'queued' WHERE id = $1`, [first.id]);
    const older = await startRun(first);
    assert.equal(await runs.withImportFence(first.id, me, older, async () => 'ok'), 'ok');
    const newer = await startRun(second);
    await assert.rejects(() => runs.withImportFence(first.id, me, older, async () => 'ok'), { code: 'IMPORT_SUPERSEDED' });
    assert.equal(await runs.withImportFence(second.id, me, newer, async () => 'ok'), 'ok');
    await runs.completeImportRun(first.id, me, older, { superseded: true });
    // The server stopped during the last attempt: the run is over, not running.
    await pool.query(`UPDATE import_runs SET status = 'running' WHERE id = $1`, [second.id]);
    await pool.query(`UPDATE background_jobs SET status = 'dead' WHERE id = $1`, [second.background_job_id]);
    assert.equal((await store.getLastImport(me)).status, 'dead');
    // The next sweep tries again when the newest import failed, even if one before
    // it worked. After a good one it waits for the next day.
    const { listDueForRefresh } = require('../db/provider-connections');
    await pool.query(`UPDATE provider_connections SET provider_user_id = 'eu_' || user_id WHERE user_id = $1`, [me]);
    const toRetry = async () => (await listDueForRefresh('bankfeed-a', ['bank-db-1@example.test'])).map((row) => row.user_id);
    assert.deepStrictEqual(await toRetry(), [me], 'the first import worked, the second did not');
    await pool.query(`UPDATE background_jobs SET status = 'succeeded' WHERE id = $1`, [second.background_job_id]);
    await pool.query(`UPDATE import_runs SET status = 'succeeded' WHERE id = $1`, [second.id]);
    assert.deepStrictEqual(await toRetry(), []);
    await pool.query(`UPDATE import_runs SET created_at = now() - interval '21 hours' WHERE user_id = $1`, [me]);
    assert.deepStrictEqual(await toRetry(), [me]);
    console.log('✓ bank balances reach net worth, keep the member\'s choices, and go on disconnect');
  } finally {
    await pool.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [users]);
    await pool.end();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
