// Opt-in PostgreSQL contract test. It deliberately refuses non-local or
// non-test databases because it recreates the public schema.
const assert = require('assert');
const { Pool } = require('pg');
const baseSnapshotsMigration = require('../migrations/1749600000000_snapshots_plan_basiq');
const snapshotCashMigration = require('../migrations/1749770000000_snapshot_cash');
const assetTablesMigration = require('../migrations/1750800000000_asset_tables');
const transactionRulesMigration = require('../migrations/1752600000000_transaction_rules');
const migration = require('../migrations/1753900000000_financial_integrity');
const runsMigration = require('../migrations/1754000000000_data_quality_runs');
const reconciliationMigration = require('../migrations/1754100000000_account_reconciliation');
const lineageMigration = require('../migrations/1754200000000_calculation_lineage');
const jobsMigration = require('../migrations/1754300000000_background_jobs');
const importRunsMigration = require('../migrations/1754400000000_import_runs');
const providerConnectionsMigration = require('../migrations/1755400000000_provider_connections');
const connectionHealthMigration = require('../migrations/1754500000000_connection_health');
const resilienceMigration = require('../migrations/1754600000000_operational_resilience');
const incrementalTransactionsMigration = require('../migrations/1754700000000_incremental_transactions');
const categoryLearningMigration = require('../migrations/1754800000000_category_learning');
const reconciliationAdjustmentsMigration = require('../migrations/1754900000000_reconciliation_adjustments');
const reliableSnapshotsMigration = require('../migrations/1755000000000_reliable_daily_snapshots');
const scoreSnapshotsMigration = require('../migrations/1753000000000_maal_score_snapshots');
const monthlyCloseMigration = require('../migrations/1755100000000_monthly_financial_closes');
const canonicalWealthMigration = require('../migrations/1755500000000_canonical_wealth');
const wealthImportsMigration = require('../migrations/1755700000000_wealth_imports_and_links');
const collaborationMigration = require('../migrations/1756000000000_collaboration_extensibility');
const householdOwnershipMigration = require('../migrations/1757430000074_household_ownership');
const ruleConditionsMigration = require('../migrations/1756800000000_transaction_rule_conditions');
const transactionDetailMigration = require('../migrations/1757000000000_transaction_detail');
const manualNetWorthMigration = require('../migrations/1757400000000_manual_account_net_worth');
const accountPreferencesMigration = require('../migrations/1757500000042_account_preferences');
const manualAccountsMigration = require('../migrations/1757400000114_transaction_manual_accounts');
const transactionFactsMigration = require('../migrations/1768400000000_transaction_facts');
const transactionLedgerMigration = require('../migrations/1768500000000_transaction_ledger');

async function expectPgError(fn, expectedCode) {
  let error;
  try {
    await fn();
  } catch (caught) {
    error = caught;
  }
  assert(error, `Expected PostgreSQL error ${expectedCode}`);
  assert.equal(error.code, expectedCode);
}

// HEL-355: bank import transactions are saved with multi-row statements.
async function checkBankfeedTransactionImport(pool) {
  const [member, otherMember] = (await pool.query(
    'INSERT INTO users SELECT FROM generate_series(1, 2) RETURNING id'
  )).rows.map((row) => row.id);
  const connections = new Map((await pool.query(
    `INSERT INTO provider_connections (user_id, provider, access_token_encrypted) VALUES ($1, 'bankfeed-a', 'x'), ($2, 'bankfeed-a', 'x') RETURNING id, user_id`,
    [member, otherMember]
  )).rows.map((row) => [row.user_id, row.id]));
  const base = require('../db/bankfeed-import').createStore('bankfeed-a');
  const store = { upsertTransactions: (userId, rows, options) => base.upsertTransactions(userId, rows, { ...options, connectionId: connections.get(userId) }) };
  const transaction = (id, fields = {}) => ({
    provider_id: `bankfeed-a:${id}`, account_reference: 'bankfeed-a:acc-1',
    description: `Row ${id}`, amount: -1.25, status: 'posted', post_date: '2026-07-10', ...fields,
  });
  const savedRows = async (userId) => (await pool.query(
    `SELECT t.basiq_id AS id, t.description, t.amount::text, t.status, t.post_date::text, d.account_reference AS account
       FROM transactions t LEFT JOIN transaction_provider_details d ON d.transaction_id = t.id AND d.user_id = t.user_id
      WHERE t.user_id = $1 ORDER BY t.id`,
    [userId]
  )).rows;
  const ids = (rows) => rows.map((row) => row.id.replace('bankfeed-a:', ''));

  // A large first import takes a handful of statements, not two per row. The
  // repeated id sits in the first and last chunk, and its last version wins.
  const large = Array.from({ length: 2500 }, (_, index) => transaction(index));
  large.push(transaction(0, {
    description: 'Café "A", {B} \\ NULL', amount: 1234.56, post_date: null, account_reference: 'bankfeed-a:acc-2',
  }));
  const statements = [];
  const connect = pool.connect;
  pool.connect = async () => {
    const client = await connect.call(pool);
    return {
      query: (sql, params) => { statements.push(sql); return client.query(sql, params); },
      release: () => client.release(),
    };
  };
  try {
    assert.deepEqual(await store.upsertTransactions(member, large), { saved: 2501, stale_removed: 0 });
  } finally {
    pool.connect = connect;
  }
  // Eight of them keep what is stored about each one in step (db/transaction-facts.js):
  // three of those only run when a member grows by more than 200 (the database counts afresh).
  assert(statements.length <= 18, `2,501 rows took ${statements.length} statements`);
  const firstImport = await savedRows(member);
  assert.deepEqual(ids(firstImport), Array.from({ length: 2500 }, (_, index) => String(index)));
  assert.deepEqual(firstImport[0], {
    id: 'bankfeed-a:0', description: 'Café "A", {B} \\ NULL', amount: '1234.56',
    status: 'posted', post_date: null, account: 'bankfeed-a:acc-2',
  });
  assert.deepEqual(firstImport[2499], {
    id: 'bankfeed-a:2499', description: 'Row 2499', amount: '-1.25',
    status: 'posted', post_date: '2026-07-10', account: 'bankfeed-a:acc-1',
  });
  await pool.query('DELETE FROM transactions WHERE user_id = $1', [member]);

  // Pending rows the provider no longer sends go; a re-sent id is updated in place.
  await store.upsertTransactions(otherMember, [transaction('keep'), transaction('hold', { status: 'pending' })]);
  await store.upsertTransactions(member, [
    transaction('keep'), transaction('hold', { status: 'pending' }),
    transaction('old', { post_date: '2026-06-01' }), transaction('gone'),
    transaction('elsewhere', { account_reference: 'bankfeed-a:acc-2' }),
  ]);
  await pool.query(
    `INSERT INTO transactions (user_id, basiq_id, status, post_date) VALUES ($1, 'other-feed:hold', 'pending', '2026-07-10')`,
    [member]
  );
  const keepId = async () => (await pool.query(
    `SELECT id FROM transactions WHERE user_id = $1 AND basiq_id = 'bankfeed-a:keep'`, [member]
  )).rows[0].id;
  const keepIdBefore = await keepId();
  assert.deepEqual(
    await store.upsertTransactions(member, [transaction('keep', { amount: -2 })]),
    { saved: 1, stale_removed: 0 }
  );
  assert.equal(await keepId(), keepIdBefore);
  assert.deepEqual(ids(await savedRows(member)), ['keep', 'old', 'gone', 'elsewhere', 'other-feed:hold']);

  // Stale cleanup removes only posted rows inside the window, for the accounts read in full.
  const window = { windowStart: '2026-07-01', accountReferences: ['bankfeed-a:acc-1'] };
  // An account's own later start protects the rows before it ('gone' is dated 10 July).
  assert.deepEqual(
    await store.upsertTransactions(member, [transaction('keep')], { ...window, accountWindowStarts: { 'bankfeed-a:acc-1': '2026-07-11' } }),
    { saved: 1, stale_removed: 0 }
  );
  assert.deepEqual(
    await store.upsertTransactions(member, [transaction('keep', { amount: -3 })], window),
    { saved: 1, stale_removed: 1 }
  );
  const afterStale = await savedRows(member);
  assert.deepEqual(ids(afterStale), ['keep', 'old', 'elsewhere', 'other-feed:hold']);
  assert.equal(afterStale[0].amount, '-3');
  // An import with no transactions still cleans up.
  assert.deepEqual(await store.upsertTransactions(member, [], window), { saved: 0, stale_removed: 1 });
  assert.deepEqual(ids(await savedRows(member)), ['old', 'elsewhere', 'other-feed:hold']);

  // The other member holds the same provider ids and is untouched throughout.
  const others = await savedRows(otherMember);
  assert.deepEqual(ids(others), ['keep', 'hold']);
  assert.equal(others[0].amount, '-1.25');

  await pool.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [[member, otherMember]]);
}

async function main() {
  const url = new URL(process.env.DATABASE_URL || '');
  const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
  if (!localHosts.has(url.hostname) || !url.pathname.endsWith('_test')) {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }

  const pool = new Pool({ connectionString: url.toString() });
  try {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await pool.query('CREATE TABLE users (id BIGSERIAL PRIMARY KEY)');
    await pool.query(`
      CREATE TABLE linked_accounts (
        id BIGSERIAL PRIMARY KEY, user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
        institution_name TEXT, institution_type TEXT, account_reference TEXT, balance NUMERIC,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE cash_accounts (
        id BIGSERIAL PRIMARY KEY, user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
        label TEXT, institution TEXT, balance BIGINT, source TEXT, account_reference TEXT,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE investments (
        id BIGSERIAL PRIMARY KEY, user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
        name TEXT, kind TEXT, value BIGINT, source TEXT, account_reference TEXT,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE debts (
        id BIGSERIAL PRIMARY KEY, user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
        label TEXT, kind TEXT, balance BIGINT, source TEXT, account_reference TEXT,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE properties (
        id BIGSERIAL PRIMARY KEY, user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
        label TEXT, value BIGINT DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE super_accounts (
        id BIGSERIAL PRIMARY KEY, user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
        label TEXT, fund_name TEXT, balance BIGINT, source TEXT, account_reference TEXT,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE transactions (
        id BIGSERIAL PRIMARY KEY, user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
        basiq_id TEXT UNIQUE, description TEXT, amount NUMERIC, status TEXT,
        post_date DATE, created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await baseSnapshotsMigration.up(pool);
    await snapshotCashMigration.up(pool);
    await assetTablesMigration.up(pool);
    await transactionRulesMigration.up(pool);
    await migration.up(pool);
    await runsMigration.up(pool);
    await reconciliationMigration.up(pool);
    await lineageMigration.up(pool);
    await jobsMigration.up(pool);
    await importRunsMigration.up(pool);
    await connectionHealthMigration.up(pool);
    await providerConnectionsMigration.up(pool);
    await resilienceMigration.up(pool);
    await incrementalTransactionsMigration.up(pool);
    await categoryLearningMigration.up(pool);
    await reconciliationAdjustmentsMigration.up(pool);
    await reliableSnapshotsMigration.up(pool);
    await monthlyCloseMigration.up(pool);
    await scoreSnapshotsMigration.up(pool);
    await canonicalWealthMigration.up(pool);
    await wealthImportsMigration.up(pool);
    await ruleConditionsMigration.up(pool);
    await collaborationMigration.up(pool);
    await householdOwnershipMigration.up(pool);
    await manualNetWorthMigration.up(pool);
    await accountPreferencesMigration.up(pool);
    await manualAccountsMigration.up(pool);
    await transactionDetailMigration.up(pool);
    await transactionFactsMigration.up(pool);
    await transactionLedgerMigration.up(pool);

    const firstUser = (await pool.query('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;
    const secondUser = (await pool.query('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;
    const closeId = (await pool.query(`INSERT INTO monthly_financial_closes(user_id,close_month,payload,payload_hash) VALUES($1,'2026-07-01','{}',$2) RETURNING id`, [firstUser, 'a'.repeat(64)])).rows[0].id;
    await expectPgError(() => pool.query(`UPDATE monthly_financial_closes SET payload='{"changed":true}' WHERE id=$1`, [closeId]), 'P0001');
    const preciseSnapshot = (await pool.query(
      `INSERT INTO net_worth_snapshots
         (user_id, snap_date, net_worth, assets_total, super_balance, invest_balance, debts_total, cash_balance)
       VALUES ($1, '2026-08-07', 1.23, 2.34, 0.11, 1.22, 1.11, 1.01)
       RETURNING net_worth, cash_balance`, [firstUser]
    )).rows[0];
    assert.equal(preciseSnapshot.net_worth, '1.23');
    assert.equal(preciseSnapshot.cash_balance, '1.01');
    await pool.query(`INSERT INTO net_worth_snapshots(user_id,snap_date,net_worth,assets_total,invest_balance) VALUES($1,'2026-07-01',100,100,50),($1,'2026-07-31',110,110,55)`, [firstUser]);
    const closeInputs = await require('../db/monthly-close').loadMonthlyCloseInputs(firstUser, '2026-07');
    assert.equal(closeInputs.snapshots.length, 2);
    await pool.query(
      `INSERT INTO investments (user_id, name, kind, value, source, account_reference)
       VALUES ($1, 'Broker', 'brokerage', 1000, 'connected', 'bank:broker')`, [firstUser]
    );
    const performanceTransactions = (await pool.query(
      `INSERT INTO transactions (user_id, basiq_id, description, amount, status, post_date)
       VALUES ($1, 'perf-in', 'Broker funding', 1000, 'posted', CURRENT_DATE),
              ($1, 'perf-out', 'Transfer to broker', -1000, 'posted', CURRENT_DATE)
       RETURNING id, basiq_id`, [firstUser]
    )).rows;
    await pool.query(
      `INSERT INTO transaction_provider_details
         (transaction_id, user_id, account_reference)
       VALUES ($1, $3, 'bank:broker'), ($2, $3, 'bank:cash')`,
      [performanceTransactions[0].id, performanceTransactions[1].id, firstUser]
    );
    const performanceInputs = await require('../db/investment-performance')
      .loadPerformanceInputs(firstUser, 30);
    assert.equal(performanceInputs.cashFlows.length, 1);
    assert.equal(Number(performanceInputs.cashFlows[0].amount), 1000);
    delete require.cache[require.resolve('../db/transactions')];
    const incrementalTransactionsDb = require('../db/transactions');
    await pool.query(
      `INSERT INTO transactions (user_id, description, amount, status, post_date)
       VALUES ($1, 'Manual pending item', 5, 'pending', '2026-07-01')`,
      [firstUser]
    );
    const feedbackTransactions = (await pool.query(
      `INSERT INTO transactions (user_id, description, amount, status, post_date)
       VALUES ($1, 'EFTPOS CORNER MARKET 1001', -10, 'posted', '2026-07-05'),
              ($1, 'VISA CORNER MARKET 1002', -20, 'posted', '2026-07-06'),
              ($1, 'CORNER MARKET 1003', -30, 'posted', '2026-07-07'),
              ($2, 'CORNER MARKET 2001', -40, 'posted', '2026-07-07')
       RETURNING id, user_id`,
      [firstUser, secondUser]
    )).rows;
    for (const row of feedbackTransactions.slice(0, 3)) {
      assert.equal(await incrementalTransactionsDb.setTransactionCategory(
        firstUser, row.id, 'Food & Dining', 'Groceries', 'manual'
      ), true);
    }
    await incrementalTransactionsDb.setTransactionCategory(
      secondUser, feedbackTransactions[3].id, 'Other', 'Uncategorised', 'manual'
    );
    await incrementalTransactionsDb.setTransactionCategory(
      firstUser, feedbackTransactions[2].id, 'Shopping', 'General retail', 'manual'
    );
    assert.deepStrictEqual(
      (await incrementalTransactionsDb.getLearnedCategoryPreferences(firstUser))
        .map((row) => [row.category_group, row.confirmations, row.total]),
      [['Food & Dining', 2, 3], ['Shopping', 1, 3]],
      'manual corrections must replace prior feedback and remain tenant-scoped'
    );
    await incrementalTransactionsDb.createRule(firstUser, {
      name: 'Credits first', match_type: 'contains', match_text: 'refund',
      category_group: 'Income', category: 'Refunds', priority: 10,
      amount_direction: 'credit',
    });
    const learnedRules = await incrementalTransactionsDb.listRules(firstUser);
    assert.equal(learnedRules[0].priority, 10);
    assert.equal(learnedRules[0].amount_direction, 'credit');
    const roundedRuleId = await incrementalTransactionsDb.createRule(firstUser, {
      match_type: 'contains', match_text: 'fractional', category_group: 'Other',
      category: 'Uncategorised', priority: 1.5, amount_direction: 'any',
    });
    assert.equal(
      (await incrementalTransactionsDb.listRules(firstUser))
        .find((rule) => rule.id === roundedRuleId).priority,
      2,
      'fractional rule priorities must be normalised before PostgreSQL insertion'
    );
    global.__maalPool = pool;
    delete require.cache[require.resolve('../db/background-jobs')];
    const jobsDb = require('../db/background-jobs');
    const firstJob = await jobsDb.enqueueJob({
      userId: firstUser,
      queue: 'financial',
      jobType: 'sync',
      payload: { account: 'a1' },
      idempotencyKey: 'same-key',
      maxAttempts: 2,
    });
    const duplicateJob = await jobsDb.enqueueJob({
      userId: firstUser,
      queue: 'financial',
      jobType: 'sync',
      payload: { account: 'changed-payload-is-not-applied' },
      idempotencyKey: 'same-key',
      maxAttempts: 2,
    });
    assert.equal(duplicateJob.id, firstJob.id, 'idempotent enqueue must return the existing job');
    const concurrentEnqueues = await Promise.all(
      Array.from({ length: 4 }, () => jobsDb.enqueueJob({
        userId: firstUser,
        queue: 'financial',
        jobType: 'concurrent',
        idempotencyKey: 'concurrent-key',
      }))
    );
    assert.equal(
      new Set(concurrentEnqueues.map((job) => job.id)).size,
      1,
      'concurrent idempotent enqueues must converge on one durable job'
    );
    const otherUserJob = await jobsDb.enqueueJob({
      userId: secondUser,
      queue: 'financial',
      jobType: 'sync',
      idempotencyKey: 'same-key',
    });
    assert.notEqual(otherUserJob.id, firstJob.id, 'idempotency keys are tenant-scoped');
    const secondJob = await jobsDb.enqueueJob({
      userId: firstUser,
      queue: 'financial',
      jobType: 'snapshot',
      priority: 10,
    });
    const [claimA, claimB] = await Promise.all([
      jobsDb.claimNextJob({ workerId: 'worker-a', queues: ['financial'], leaseSeconds: 30 }),
      jobsDb.claimNextJob({ workerId: 'worker-b', queues: ['financial'], leaseSeconds: 30 }),
    ]);
    assert.notEqual(claimA.id, claimB.id, 'concurrent workers must not claim the same job');
    assert.equal(
      new Set([claimA.id, claimB.id]).has(secondJob.id),
      true,
      'priority jobs must be claimable before lower-priority work'
    );
    await assert.rejects(
      () => jobsDb.completeJob(claimA.id, 'not-the-owner', {}),
      /lease is no longer owned/
    );
    await jobsDb.heartbeatJob(claimA.id, claimA.locked_by, 30);
    await jobsDb.completeJob(claimA.id, claimA.locked_by, { ok: true });
    const retry = await jobsDb.failJob(claimB.id, claimB.locked_by, new Error('temporary'));
    assert.equal(retry.status, retry.attempts >= retry.max_attempts ? 'dead' : 'queued');
    const ownJobs = await jobsDb.listJobsForUser(firstUser);
    assert.equal(ownJobs.some((job) => job.id === otherUserJob.id), false);
    assert.equal(ownJobs.length >= 2, true);
    const leasedJob = await jobsDb.enqueueJob({
      userId: firstUser,
      queue: 'lease-test',
      jobType: 'recoverable',
      maxAttempts: 2,
    });
    const firstLease = await jobsDb.claimNextJob({
      workerId: 'worker-expired',
      queues: ['lease-test'],
      leaseSeconds: 30,
    });
    await pool.query(
      `UPDATE background_jobs SET lease_expires_at = NOW() - INTERVAL '1 second'
        WHERE id = $1`,
      [leasedJob.id]
    );
    const recoveredLease = await jobsDb.claimNextJob({
      workerId: 'worker-recovery',
      queues: ['lease-test'],
      leaseSeconds: 30,
    });
    assert.equal(recoveredLease.id, firstLease.id);
    assert.equal(recoveredLease.attempts, 2);
    const deadJob = await jobsDb.failJob(
      recoveredLease.id,
      'worker-recovery',
      new Error('final failure')
    );
    assert.equal(deadJob.status, 'dead');
    delete require.cache[require.resolve('../db/import-runs')];
    const importRunsDb = require('../db/import-runs');
    const connectionHealthDb = require('../db/connection-health');
    const resilienceDb = require('../db/operational-resilience');
    const deduplicatedAlert = await resilienceDb.openAlert({
      fingerprint: 'contract:dead-jobs',
      severity: 'critical',
      category: 'background_jobs',
      summary: 'One dead job',
      details: { count: 1 },
    });
    await resilienceDb.openAlert({
      fingerprint: 'contract:dead-jobs',
      severity: 'critical',
      category: 'background_jobs',
      summary: 'Two dead jobs',
      details: { count: 2 },
    });
    assert.equal(
      (await resilienceDb.listOpenAlerts()).filter(
        (alert) => alert.fingerprint === 'contract:dead-jobs'
      ).length,
      1,
      'operational alerts must deduplicate while open'
    );
    const deliveryClaims = await Promise.all([
      resilienceDb.claimAlertDelivery(deduplicatedAlert.id, 'contract-delivery-a'),
      resilienceDb.claimAlertDelivery(deduplicatedAlert.id, 'contract-delivery-b'),
    ]);
    assert.equal(
      deliveryClaims.filter(Boolean).length, 1,
      'concurrent alert delivery attempts must produce one durable claim'
    );
    const deliveryToken = deliveryClaims[0]
      ? 'contract-delivery-a'
      : 'contract-delivery-b';
    await resilienceDb.recordAlertDelivery(
      deduplicatedAlert.id, deliveryToken
    );
    assert.equal(
      (await resilienceDb.listOpenAlerts()).find(
        (alert) => alert.fingerprint === 'contract:dead-jobs'
      ).delivery_attempts,
      1,
      'alert delivery attempts must be retained'
    );
    await resilienceDb.resolveAlert('contract:dead-jobs');
    const backupRun = await resilienceDb.startBackupVerification('restore-contract');
    await resilienceDb.finishBackupVerification(
      backupRun.id, 'succeeded', { required_tables: { ok: true } }
    );
    const baselineBefore = await resilienceDb.primaryBackupBaseline();
    const advancedMarker = await resilienceDb.touchBackupSourceMarker();
    assert.equal(
      Number(advancedMarker.generation),
      Number(baselineBefore.generation) + 1,
      'backup source markers must advance monotonically'
    );
    await connectionHealthDb.upsertHealth(firstUser, 'fake-bank', {
      status: 'expiring',
      providerStatus: 'active',
      consentExpiresAt: '2026-08-03T00:00:00Z',
      consecutiveFailures: 0,
    });
    assert.equal(
      (await connectionHealthDb.getHealth(firstUser, 'fake-bank')).status,
      'expiring'
    );
    assert.equal(
      await connectionHealthDb.getHealth(secondUser, 'fake-bank'),
      null,
      'connection health must remain tenant-scoped'
    );
    await connectionHealthDb.upsertHealth(firstUser, 'fake-bank', {
      status: 'healthy',
      consentExpiresAt: null,
      replaceConsent: true,
      consecutiveFailures: 0,
    });
    assert.equal(
      (await connectionHealthDb.getHealth(firstUser, 'fake-bank')).consent_expires_at,
      null,
      'an authoritative provider check must clear stale consent expiry'
    );
    const queuedImport = await importRunsDb.enqueueImportRun(firstUser, {
      provider: 'fake-bank',
      requestKey: 'manual-sync-1',
    });
    const duplicateImport = await importRunsDb.enqueueImportRun(firstUser, {
      provider: 'fake-bank',
      requestKey: 'manual-sync-1',
    });
    assert.equal(duplicateImport.run.id, queuedImport.run.id);
    assert.equal(duplicateImport.job.id, queuedImport.job.id);
    const otherImport = await importRunsDb.enqueueImportRun(secondUser, {
      provider: 'fake-bank',
      requestKey: 'manual-sync-1',
    });
    assert.notEqual(otherImport.run.id, queuedImport.run.id);
    await pool.query(
      'UPDATE background_jobs SET priority = 10 WHERE id = $1',
      [queuedImport.job.id]
    );
    const importJobAttempt1 = await jobsDb.claimNextJob({
      workerId: 'import-worker-1', queues: ['imports'], leaseSeconds: 30,
    });
    const importAttempt1 = {
      token: 'attempt-1', jobId: importJobAttempt1.id,
      workerId: 'import-worker-1', attempts: importJobAttempt1.attempts,
    };
    await importRunsDb.startImportRun(queuedImport.run.id, firstUser, importAttempt1);
    await importRunsDb.updateImportProgress(
      queuedImport.run.id, firstUser, importAttempt1, 'accounts',
      { imported: 2 }, { account_count: 2 }
    );
    await importRunsDb.failImportRun(
      queuedImport.run.id, firstUser, importAttempt1,
      new Error('temporary provider error'), true
    );
    await jobsDb.failJob(
      importJobAttempt1.id, 'import-worker-1', new Error('temporary provider error')
    );
    await pool.query(
      'UPDATE background_jobs SET run_at = NOW() WHERE id = $1',
      [importJobAttempt1.id]
    );
    const importJobAttempt2 = await jobsDb.claimNextJob({
      workerId: 'import-worker-2', queues: ['imports'], leaseSeconds: 30,
    });
    const importAttempt2 = {
      token: 'attempt-2', jobId: importJobAttempt2.id,
      workerId: 'import-worker-2', attempts: importJobAttempt2.attempts,
    };
    const resumedImport = await importRunsDb.startImportRun(
      queuedImport.run.id, firstUser, importAttempt2
    );
    assert.equal(resumedImport.attempt_count, 2);
    assert.deepStrictEqual(resumedImport.progress.accounts, { imported: 2 });
    assert.deepStrictEqual(resumedImport.checkpoints.accounts, { account_count: 2 });
    await assert.rejects(
      () => importRunsDb.updateImportProgress(
        queuedImport.run.id, firstUser, importAttempt1, 'transactions', {}, {}
      ),
      (error) => error.code === 'JOB_LEASE_LOST'
    );
    await importRunsDb.completeImportRun(
      queuedImport.run.id, firstUser, importAttempt2,
      { accounts: 2, transactions: 4 }
    );
    const crashImport = await importRunsDb.enqueueImportRun(firstUser, {
      provider: 'fake-bank',
      requestKey: 'crash-recovery',
    });
    await pool.query(
      'UPDATE background_jobs SET priority = 20 WHERE id = $1',
      [crashImport.job.id]
    );
    const crashedJob = await jobsDb.claimNextJob({
      workerId: 'crashed-worker', queues: ['imports'], leaseSeconds: 30,
    });
    const crashedAttempt = {
      token: 'crashed-attempt', jobId: crashedJob.id,
      workerId: 'crashed-worker', attempts: crashedJob.attempts,
    };
    await importRunsDb.startImportRun(crashImport.run.id, firstUser, crashedAttempt);
    await pool.query(
      `UPDATE background_jobs SET lease_expires_at = NOW() - INTERVAL '1 second'
        WHERE id = $1`,
      [crashedJob.id]
    );
    const recoveryJob = await jobsDb.claimNextJob({
      workerId: 'recovery-worker', queues: ['imports'], leaseSeconds: 30,
    });
    const recoveryAttempt = {
      token: 'recovery-attempt', jobId: recoveryJob.id,
      workerId: 'recovery-worker', attempts: recoveryJob.attempts,
    };
    await importRunsDb.startImportRun(crashImport.run.id, firstUser, recoveryAttempt);
    await assert.rejects(
      () => importRunsDb.updateImportProgress(
        crashImport.run.id, firstUser, crashedAttempt, 'accounts', {}, {}
      ),
      (error) => error.code === 'JOB_LEASE_LOST'
    );
    // HEL-179: the fence must not lock the job row, or a mutation longer than the
    // lease stops the worker renewing it. It must still keep a later import out.
    const settlesWithin = (promise, ms) => Promise.race([
      promise.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), ms)),
    ]);
    const writeOrder = [];
    async function holdFence(runId, attempt, label) {
      let release;
      let acquired;
      const ready = new Promise((resolve) => { acquired = resolve; });
      const gate = new Promise((resolve) => { release = resolve; });
      const done = importRunsDb.withImportFence(runId, firstUser, attempt, async () => {
        acquired();
        await gate;
        writeOrder.push(label);
      });
      await Promise.race([ready, done]);
      return { release, done };
    }
    const expireLease = (jobId) => pool.query(
      `UPDATE background_jobs SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`,
      [jobId]
    );
    async function claimImport(workerId) {
      const job = await jobsDb.claimNextJob({ workerId, queues: ['imports'], leaseSeconds: 30 });
      return { token: workerId, jobId: job.id, workerId, attempts: job.attempts };
    }

    const slowImport = await holdFence(crashImport.run.id, recoveryAttempt, 'slow');
    const heartbeat = jobsDb.heartbeatJob(recoveryJob.id, 'recovery-worker', 30);
    const renewedDuringMutation = await settlesWithin(heartbeat, 1000);
    if (!renewedDuringMutation) {
      slowImport.release();
      await slowImport.done;
      await heartbeat;
    }
    assert.equal(
      renewedDuringMutation, true,
      'the job heartbeat must renew the lease while a fenced mutation is running'
    );

    // The worker stalls and a second one takes the job over: its writes wait.
    await expireLease(recoveryJob.id);
    const takeoverAttempt = await claimImport('takeover-worker');
    assert.equal(takeoverAttempt.jobId, recoveryJob.id);
    await importRunsDb.startImportRun(crashImport.run.id, firstUser, takeoverAttempt);
    const takeoverWrite = importRunsDb.withImportFence(
      crashImport.run.id, firstUser, takeoverAttempt, async () => { writeOrder.push('takeover'); }
    );
    assert.equal(
      await settlesWithin(takeoverWrite, 100), false,
      'a takeover must not write while the previous attempt is still writing'
    );
    slowImport.release();
    await Promise.all([slowImport.done, takeoverWrite]);
    assert.deepStrictEqual(writeOrder, ['slow', 'takeover']);
    await assert.rejects(
      () => importRunsDb.withImportFence(
        crashImport.run.id, firstUser, recoveryAttempt, async () => {
          throw new Error('stale mutation should never execute');
        }
      ),
      (error) => error.code === 'JOB_LEASE_LOST'
    );

    // The last attempt stalls and is marked dead, so a new run (a different
    // import_runs row) can start. Its writes must wait too.
    const lastAttempt = await holdFence(crashImport.run.id, takeoverAttempt, 'last');
    await expireLease(recoveryJob.id);
    await jobsDb.claimNextJob({ workerId: 'reaper', queues: ['unused'], leaseSeconds: 30 });
    const nextImport = await importRunsDb.enqueueImportRun(firstUser, {
      provider: 'fake-bank',
      requestKey: 'after-dead-run',
    });
    assert.notEqual(nextImport.run.id, crashImport.run.id);
    await pool.query('UPDATE background_jobs SET priority = 30 WHERE id = $1', [nextImport.job.id]);
    const nextAttempt = await claimImport('next-run-worker');
    assert.equal(nextAttempt.jobId, nextImport.job.id);
    await importRunsDb.startImportRun(nextImport.run.id, firstUser, nextAttempt);
    const nextWrite = importRunsDb.withImportFence(
      nextImport.run.id, firstUser, nextAttempt, async () => { writeOrder.push('next-run'); }
    );
    assert.equal(
      await settlesWithin(nextWrite, 100), false,
      'a new run must not write while a dead run is still writing'
    );
    // Another member's import of the same provider is not held up.
    await pool.query('UPDATE background_jobs SET priority = 30 WHERE id = $1', [otherImport.job.id]);
    const otherAttempt = await claimImport('other-user-worker');
    assert.equal(otherAttempt.jobId, otherImport.job.id);
    await importRunsDb.startImportRun(otherImport.run.id, secondUser, otherAttempt);
    assert.equal(
      await settlesWithin(importRunsDb.withImportFence(
        otherImport.run.id, secondUser, otherAttempt, async () => {}
      ), 1000),
      true,
      'the fence must be scoped to one member'
    );
    lastAttempt.release();
    await Promise.all([lastAttempt.done, nextWrite]);
    assert.deepStrictEqual(writeOrder, ['slow', 'takeover', 'last', 'next-run']);
    // A lease that runs out while its owner waits for the lock is not honoured.
    // It expires at NOW(), later than the waiter's own BEGIN.
    const holder = await holdFence(nextImport.run.id, nextAttempt, 'holder');
    const waiter = importRunsDb.withImportFence(
      nextImport.run.id, firstUser, nextAttempt, async () => { writeOrder.push('expired-waiter'); }
    );
    assert.equal(await settlesWithin(waiter, 100), false);
    await pool.query('UPDATE background_jobs SET lease_expires_at = NOW() WHERE id = $1', [nextImport.job.id]);
    holder.release();
    await holder.done;
    await assert.rejects(waiter, (error) => error.code === 'JOB_LEASE_LOST');
    assert.equal(writeOrder.includes('expired-waiter'), false);
    await pool.query(
      `UPDATE background_jobs SET lease_expires_at = NOW() + INTERVAL '30 seconds' WHERE id = $1`,
      [nextImport.job.id]
    );
    await importRunsDb.completeImportRun(
      nextImport.run.id, firstUser, nextAttempt, { accounts: 0, transactions: 0 }
    );
    assert.equal(
      await importRunsDb.getImportRunForUser(queuedImport.run.id, secondUser),
      null,
      'import-run visibility must remain tenant-scoped'
    );
    const ownedTransaction = (await pool.query(
      `INSERT INTO transactions (user_id, basiq_id, amount, post_date)
       VALUES ($1, 'owned', 1, '2026-07-01') RETURNING id`,
      [firstUser]
    )).rows[0].id;
    await expectPgError(
      () => pool.query(
        `INSERT INTO transaction_provider_details
           (transaction_id, user_id, account_reference, balance_after)
         VALUES ($1, $2, 'bank:a1', 10)`,
        [ownedTransaction, secondUser]
      ),
      'P0001'
    );
    await pool.query('DELETE FROM transactions WHERE id = $1', [ownedTransaction]);

    global.__maalPool = pool;
    delete require.cache[require.resolve('../db/pool')];
    delete require.cache[require.resolve('../db/bankfeed-import')];
    await checkBankfeedTransactionImport(pool);
    await pool.query(
      `INSERT INTO linked_accounts
         (user_id, institution_name, institution_type, account_reference, balance)
       VALUES ($1, 'Good', 'bank', 'bank:good', 100)`,
      [firstUser]
    );

    const reconciliationTxns = (await pool.query(
      `INSERT INTO transactions (user_id, basiq_id, amount, status, post_date)
       VALUES ($1, 'recon-1', 10, 'posted', '2026-07-01'),
              ($1, 'recon-2', 20, 'posted', '2026-07-02')
       RETURNING id, basiq_id`,
      [firstUser]
    )).rows;
    await pool.query(
      `INSERT INTO transaction_provider_details
         (transaction_id, user_id, account_reference, balance_after)
       VALUES ($1, $3, 'bank:good', 80),
              ($2, $3, 'bank:good', 100)`,
      [reconciliationTxns[0].id, reconciliationTxns[1].id, firstUser]
    );
    delete require.cache[require.resolve('../db/reconciliation')];
    delete require.cache[require.resolve('../services/reconciliation')];
    const reconciliationService = require('../services/reconciliation');
    const reconciliationRows = await reconciliationService.reconcileAccounts(firstUser);
    assert.equal(
      reconciliationRows.find((row) => row.account_reference === 'bank:good').status,
      'matched'
    );
    await pool.query(
      `UPDATE linked_accounts SET balance = 105
        WHERE user_id = $1 AND account_reference = 'bank:good'`, [firstUser]
    );
    await reconciliationService.reconcileAccounts(firstUser);
    const adjustment = await require('../db/reconciliation').createAdjustment(firstUser, {
      accountReference: 'bank:good', amount: 5,
      reason: 'Verified opening balance correction', effectiveAt: '2026-08-06',
    });
    const adjustedRow = (await pool.query(
      `SELECT status, adjustment_total, adjusted_balance FROM account_reconciliations
        WHERE user_id = $1 AND account_reference = 'bank:good'`, [firstUser]
    )).rows[0];
    assert.equal(adjustedRow.status, 'matched');
    assert.equal(Number(adjustedRow.adjustment_total), 5);
    assert.equal(Number(adjustedRow.adjusted_balance), 105);
    await expectPgError(
      () => pool.query(
        'UPDATE account_reconciliation_adjustments SET amount = 6 WHERE id = $1', [adjustment.id]
      ), 'P0001'
    );
    await expectPgError(
      () => pool.query(
        `INSERT INTO account_reconciliations
           (user_id, account_reference, status, latest_adjustment_id)
         VALUES ($1, 'bank:foreign-adjustment', 'mismatch', $2)`,
        [secondUser, adjustment.id]
      ), 'P0001'
    );
    await expectPgError(
      () => pool.query(
        `INSERT INTO account_reconciliations
           (user_id, account_reference, status, anchor_transaction_id)
         VALUES ($2, 'bank:foreign-anchor', 'matched', $1)`,
        [reconciliationTxns[0].id, secondUser]
      ),
      'P0001'
    );
    await pool.query('DELETE FROM transactions WHERE basiq_id IN ($1, $2)', ['recon-1', 'recon-2']);
    const clearedAnchor = await pool.query(
      `SELECT anchor_transaction_id FROM account_reconciliations
        WHERE user_id = $1 AND account_reference = 'bank:good'`,
      [firstUser]
    );
    assert.equal(clearedAnchor.rows[0].anchor_transaction_id, null);
    await pool.query(
      `INSERT INTO data_quality_runs
         (user_id, trigger, status, warning_count)
       VALUES ($1, 'provider_sync', 'attention', 1)`,
      [firstUser]
    );
    await pool.query(
      `INSERT INTO data_quality_runs
         (user_id, trigger, status, coverage)
       VALUES ($1, 'manual', 'healthy', '{"accounts":"complete","transactions":"complete"}'),
              ($2, 'provider_sync', 'failed', '{"accounts":"failed"}')`,
      [firstUser, secondUser]
    );
    await pool.query(
      `INSERT INTO data_quality_findings
         (user_id, check_code, entity_type, entity_key, severity, summary)
       VALUES ($1, 'account.stale', 'account', 'own', 'warning', 'Own finding'),
              ($2, 'account.stale', 'account', 'other', 'error', 'Other user finding')`,
      [firstUser, secondUser]
    );

    global.__authPool = pool;
    delete require.cache[require.resolve('../db/auth')];
    delete require.cache[require.resolve('../db/financial-integrity')];
    const health = await require('../db/financial-integrity').getDataHealth(firstUser);
    assert.equal(health.status, 'healthy', 'latest run wins for the scoped user');
    assert.deepStrictEqual(health.coverage, { accounts: 'complete', transactions: 'complete' });
    assert.equal(health.findings.length, 1);
    assert.equal(health.findings[0].entity_key, 'own', 'other users findings must never leak');

    const raw = (await pool.query(
      `INSERT INTO raw_financial_records
         (user_id, source, entity_type, source_record_id, payload, payload_hash)
       VALUES ($1, 'fake-bank', 'transaction', 'txn-1', '{"amount":10}', 'hash-1')
       RETURNING id`,
      [firstUser]
    )).rows[0].id;

    await expectPgError(
      () => pool.query('UPDATE raw_financial_records SET payload = $1 WHERE id = $2', ['{}', raw]),
      'P0001'
    );
    await expectPgError(
      () => pool.query('DELETE FROM raw_financial_records WHERE id = $1', [raw]),
      'P0001'
    );

    const audit = (await pool.query(
      `INSERT INTO calculation_audits
         (user_id, calculation_type, calculation_version, effective_at, inputs, result)
       VALUES ($1, 'net_worth', '1', NOW(), '{}', '{}') RETURNING id`,
      [secondUser]
    )).rows[0].id;
    await pool.query(
      `INSERT INTO calculation_audits
         (user_id, calculation_type, calculation_version, effective_at, inputs, assumptions, result)
       VALUES ($1, 'net_worth', '1', NOW(), '{"assets_total":100}', '{}', '{"net_worth":90}'),
              ($1, 'maal_score', '1', NOW(), '{"annual_income":100}', '{}', '{"score":70}'),
              ($1, 'cash_flow', '1', NOW(), '{"transaction_count":2}', '{}', '{"net_cash_flow":10}'),
              ($1, 'investment_metrics', '1', NOW(), '{"holding_count":1}', '{}', '{"current_value":20}')`,
      [firstUser]
    );
    const integrityDb = require('../db/financial-integrity');
    const firstCalculationId = await integrityDb.recordCalculation(firstUser, {
      type: 'net_worth',
      version: 'dedupe-test',
      effectiveAt: '2026-07-30T01:00:00Z',
      inputs: { assets_total: 100 },
      result: { net_worth: 90 },
    });
    const repeatedCalculationId = await integrityDb.recordCalculation(firstUser, {
      type: 'net_worth',
      version: 'dedupe-test',
      effectiveAt: '2026-07-30T20:00:00Z',
      inputs: { assets_total: 100 },
      result: { net_worth: 90 },
    });
    assert.equal(
      repeatedCalculationId,
      firstCalculationId,
      'identical calculations on the same effective date must be idempotent'
    );
    const changedCalculationId = await integrityDb.recordCalculation(firstUser, {
      type: 'net_worth',
      version: 'dedupe-test',
      effectiveAt: '2026-07-30T21:00:00Z',
      inputs: { assets_total: 101 },
      result: { net_worth: 91 },
    });
    assert.notEqual(
      changedCalculationId,
      firstCalculationId,
      'changed same-day inputs must create distinct lineage'
    );
    const racedIds = await Promise.all(Array.from({ length: 6 }, () => integrityDb.recordCalculation(firstUser, {
      type: 'net_worth', version: 'dedupe-test', effectiveAt: '2026-07-30T22:00:00Z', inputs: { assets_total: 102 }, result: { net_worth: 92 },
    })));
    assert.equal(new Set(racedIds).size, 1, 'identical calculations saved at once must share one row');

    // HEL-170: recording today's score with its history returns what the two
    // separate statements did, on the first write of the day and on a rewrite.
    const scores = require('../db/score-snapshots');
    const perthDay = "(NOW() AT TIME ZONE 'Australia/Perth')::date";
    await pool.query(
      `INSERT INTO maal_score_snapshots (user_id, snap_date, score, band, pillars)
       VALUES ($1, ${perthDay} - 1, 60, 'Fair', '[]'), ($1, ${perthDay} - 2, 59, 'Fair', '[]'),
              ($1, ${perthDay} - 3, 58, 'Fair', '[]'), ($2, ${perthDay} - 1, 11, 'Weak', '[]')`,
      [firstUser, secondUser]
    );
    for (const value of [61, 64]) {
      const recorded = await scores.recordAndGetScoreSnapshots(firstUser, { score: value, band: 'Strong', pillars: [{ key: 'savings', score: 80 }] }, 3);
      assert.deepEqual(recorded.map((row) => Number(row.score)), [59, 60, value]);
      assert.deepEqual(recorded, await scores.getScoreSnapshots(firstUser, 3));
    }
    // One row for the day, and it is the day in Perth whatever the database's clock says.
    const saved = await pool.query(
      `SELECT COUNT(*)::int AS days, MAX(snap_date) = ${perthDay} AS ends_today FROM maal_score_snapshots WHERE user_id = $1`, [firstUser]
    );
    assert.deepEqual(saved.rows[0], { days: 4, ends_today: true });

    const ownLineage = await integrityDb.listCalculationLineage(firstUser, { limit: 10 });
    assert.deepStrictEqual(
      new Set(ownLineage.map((row) => row.calculation_type)),
      new Set(['net_worth', 'maal_score', 'cash_flow', 'investment_metrics'])
    );
    assert.equal(
      ownLineage.some((row) => row.id === audit),
      false,
      'calculation lineage must never include another user'
    );
    const scoreOnly = await integrityDb.listCalculationLineage(firstUser, {
      type: 'maal_score',
      limit: 10,
    });
    assert.deepStrictEqual(scoreOnly.map((row) => row.calculation_type), ['maal_score']);
    await expectPgError(
      () => pool.query(
        `UPDATE calculation_audits SET result = '{}' WHERE id = $1`,
        [ownLineage[0].id]
      ),
      'P0001'
    );
    await expectPgError(
      () => pool.query('DELETE FROM calculation_audits WHERE id = $1', [ownLineage[0].id]),
      'P0001'
    );
    await expectPgError(
      () => pool.query(
        `INSERT INTO calculation_audit_sources
           (calculation_audit_id, raw_record_id, user_id) VALUES ($1, $2, $3)`,
        [audit, raw, secondUser]
      ),
      '23503'
    );

    await pool.query('DELETE FROM users WHERE id = $1', [firstUser]);
    assert.equal(
      Number((await pool.query('SELECT COUNT(*) AS count FROM raw_financial_records WHERE id = $1', [raw])).rows[0].count),
      0,
      'account erasure must cascade to raw evidence'
    );
    assert.equal(
      Number((await pool.query('SELECT COUNT(*) AS count FROM data_quality_runs WHERE user_id = $1', [firstUser])).rows[0].count),
      0,
      'account erasure must cascade to quality-run history'
    );

    // Erasure bypass (Reset all data / one-off cleanup): only a transaction
    // that called hellomaal_begin_erasure for this user (or NULL = all) may
    // delete protected rows. Setting the old GUC by hand no longer works.
    await require('../migrations/1766500000000_erasure_trigger_bypass').up(pool);
    await require('../migrations/1766600000000_erasure_dedicated_function').up(pool);
    const eraseUser = (await pool.query('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;
    const eraseClose = (await pool.query(`INSERT INTO monthly_financial_closes(user_id,close_month,payload,payload_hash) VALUES($1,'2026-09-01','{}',$2) RETURNING id`, [eraseUser, 'b'.repeat(64)])).rows[0].id;
    await expectPgError(() => pool.query('DELETE FROM monthly_financial_closes WHERE id=$1', [eraseClose]), 'P0001');
    const tx = await pool.connect();
    try {
      // The old hand-set switch is ignored.
      await tx.query('BEGIN');
      await tx.query(`SELECT set_config('hellomaal.erasure_user', '*', true)`);
      await expectPgError(() => tx.query('DELETE FROM monthly_financial_closes WHERE id=$1', [eraseClose]), 'P0001');
      await tx.query('ROLLBACK');
      // Naming another user does not unlock this one.
      await tx.query('BEGIN');
      await tx.query('SELECT hellomaal_begin_erasure($1)', [secondUser]);
      await expectPgError(() => tx.query('DELETE FROM monthly_financial_closes WHERE id=$1', [eraseClose]), 'P0001');
      await tx.query('ROLLBACK');
      // Rolled-back requests leave no log row behind.
      assert.equal(Number((await pool.query('SELECT COUNT(*) AS n FROM erasure_log')).rows[0].n), 0);
      await tx.query('BEGIN');
      await tx.query('SELECT hellomaal_begin_erasure($1)', [eraseUser]);
      assert.equal((await tx.query('DELETE FROM monthly_financial_closes WHERE id=$1', [eraseClose])).rowCount, 1);
      await tx.query('COMMIT');
    } finally {
      tx.release();
    }
    // The committed request is logged and cannot be edited or removed.
    const logged = (await pool.query('SELECT target_user FROM erasure_log')).rows;
    assert.deepEqual(logged.map((r) => Number(r.target_user)), [Number(eraseUser)]);
    await expectPgError(() => pool.query('DELETE FROM erasure_log'), 'P0001');
    // The request was bound to that transaction: protection is back.
    const keptClose = (await pool.query(`INSERT INTO monthly_financial_closes(user_id,close_month,payload,payload_hash) VALUES($1,'2026-10-01','{}',$2) RETURNING id`, [eraseUser, 'c'.repeat(64)])).rows[0].id;
    await expectPgError(() => pool.query('DELETE FROM monthly_financial_closes WHERE id=$1', [keptClose]), 'P0001');
    // NULL unlocks every user, for that transaction only.
    const all = await pool.connect();
    try {
      await all.query('BEGIN');
      await all.query('SELECT hellomaal_begin_erasure(NULL)');
      assert.equal((await all.query('DELETE FROM monthly_financial_closes WHERE id=$1', [keptClose])).rowCount, 1);
      await all.query('ROLLBACK');
    } finally {
      all.release();
    }
    await expectPgError(() => pool.query('DELETE FROM monthly_financial_closes WHERE id=$1', [keptClose]), 'P0001');

    await require('../migrations/1752300000000_usage_counters').up(pool);
    const usage = require('../db/usage');
    await Promise.all([
      usage.recordMarketBriefDelivery(secondUser, '2026-11-26'),
      usage.recordMarketBriefDelivery(secondUser, '2026-11-26'),
      usage.recordMarketBriefDelivery(secondUser, '2026-11-27'),
    ]);
    await usage.recordMarketBriefDelivery(secondUser, '2026-12-01');
    assert.equal((await usage.getCounts(secondUser, '2026-11')).market_briefs, 2);
    assert.equal((await usage.getCounts(secondUser, '2026-12')).market_briefs, 1);
    assert.equal((await usage.getCounts(firstUser, '2026-11')).market_briefs, undefined);

    // HEL-182: two sweeps at once, one sender; a released claim can be retaken,
    // and so can one left by a server that died before its email went out.
    // HEL-412: two answers at once can't both take the last of the month, one
    // member's use never touches another's, and a use can be given back.
    const take = (id) => usage.incrementIfUnder(id, 'second_looks', 2, '2026-12');
    assert.deepEqual((await Promise.all([1, 2, 3, 4].map(() => take(secondUser)))).filter(Boolean).sort(), [1, 2]);
    assert.equal(await take(eraseUser), 1);
    await usage.giveBack(secondUser, 'second_looks', '2026-12');
    assert.equal(await take(secondUser), 2);
    assert.equal(await take(secondUser), null);
    assert.equal(await take(eraseUser), 2);
    for (let i = 0; i < 3; i++) await usage.giveBack(eraseUser, 'second_looks', '2026-12');
    assert.equal(await take(eraseUser), 1);
    const digestClaims = await Promise.all([1, 2, 3].map(() => usage.claimDigest(secondUser, '2026-12-24')));
    assert.equal(digestClaims.filter(Boolean).length, 1);
    assert.equal(await usage.claimDigest(eraseUser, '2026-12-24'), true);
    assert.equal(await usage.claimDigest(secondUser, '2026-12-25'), true);
    await usage.releaseDigest(secondUser, '2026-12-24');
    assert.equal(await usage.claimDigest(eraseUser, '2026-12-24'), false);
    assert.equal(await usage.claimDigest(secondUser, '2026-12-24'), true);
    const age = (id) => pool.query(`UPDATE usage_counters SET updated_at = NOW() - INTERVAL '1 minute' WHERE user_id = $1 AND feature = 'daily_digest'`, [id]);
    await age(secondUser);
    assert.equal(await usage.claimDigest(secondUser, '2026-12-24'), true);
    assert.equal(await usage.claimDigest(secondUser, '2026-12-24'), false);
    await usage.markDigestSent(secondUser, '2026-12-24');
    await age(secondUser);
    assert.equal(await usage.claimDigest(secondUser, '2026-12-24'), false);

    // A sweep handed back by a stopping server is finished by the next one.
    const { createDailySweep } = require('../services/daily-sweep');
    const sweepRow = async () => (await pool.query(`SELECT status, attempts FROM background_jobs WHERE queue = 'daily-sweep'`)).rows;
    const done = [];
    let stopped;
    const oldServer = createDailySweep({ steps: [
      ['one', async () => { done.push('old one'); stopped = oldServer.stop(); }],
      ['two', async () => { done.push('old two'); }],
    ] });
    assert.deepEqual(await oldServer.request('2026-12-24'), { started: true });
    await oldServer.drain();
    await stopped;
    assert.deepEqual(await sweepRow(), [{ status: 'queued', attempts: 1 }]);
    const wait = await require('../db/background-jobs').nextDueAt(['daily-sweep']) - Date.now();
    assert.ok(wait > 20000 && wait <= 30000, `waits out the retry, got ${wait}`);
    await pool.query(`UPDATE background_jobs SET run_at = NOW() WHERE queue = 'daily-sweep'`);
    const newServer = createDailySweep({ steps: [['two', async ({ today }) => { done.push(`new two ${today}`); }]] });
    await newServer.drain();
    assert.deepEqual(done, ['old one', 'new two 2026-12-24']);
    assert.deepEqual(await sweepRow(), [{ status: 'succeeded', attempts: 2 }]);
    await newServer.stop();
    assert.equal(await require('../db/background-jobs').nextDueAt(['daily-sweep']), null);

    console.log('✓ financial-integrity PostgreSQL contract passed');
  } finally {
    const authPool = global.__authPool;
    const maalPool = global.__maalPool;
    delete global.__authPool;
    delete global.__maalPool;
    if (authPool && authPool !== pool) await authPool.end();
    if (maalPool && maalPool !== pool && maalPool !== authPool) await maalPool.end();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
