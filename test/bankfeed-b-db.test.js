'use strict';
// Opt-in PostgreSQL contract test for db/bankfeed-b.js: one member never sees or
// takes over another's bank login, webhooks can repeat and arrive in any order,
// refreshes stay inside the plan, and scores follow the bank they came from.
// Writes two throwaway members and removes them. CI runs it after the migrations.
const assert = require('assert');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('↷ Bank feed B PostgreSQL contract skipped: set DATABASE_URL to a migrated local *_test database');
    return;
  }
  const url = new URL(process.env.DATABASE_URL);
  if (!new Set(['localhost', '127.0.0.1', '::1']).has(url.hostname) || !url.pathname.endsWith('_test')) {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }
  const pool = require('../db/pool');
  const store = require('../db/bankfeed-b');
  const users = [];
  const addUser = async (n) => {
    const { rows } = await pool.query(`INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id`, [`bank-b-${n}@example.test`]);
    users.push(Number(rows[0].id));
    return Number(rows[0].id);
  };
  const login = (seedId, reference, extra = {}) => ({ seedId, bankName: 'NAB', expiresAt: '2099-01-01T00:00:00Z', reference, ...extra });
  const seeds = async (userId) => (await store.listLiveConsents(userId)).map((row) => row.seed_id);
  const reports = async (userId) => (await store.listReadyReports(userId)).map((row) => [row.seed_id, row.application_id]);
  try {
    const me = await addUser(1);
    const other = await addUser(2);

    // The report can arrive before the login, and both can repeat.
    await store.saveReport(me, { reference: 'r1', applicationId: '9001' });
    assert.deepEqual(await reports(me), []);
    assert.equal(await store.needsScore(me, 'r1'), false);
    await store.saveConsent(me, login('501', 'r1'));
    await store.saveConsent(me, login('501', 'r1'));
    await store.saveReport(me, { reference: 'r1', applicationId: '9001' });
    assert.deepEqual(await reports(me), [['501', '9001']]);

    // Another member can't claim the login or the reference, or read either.
    await assert.rejects(() => store.saveConsent(other, login('501', 'r-other')), /another member/);
    await store.saveReport(other, { reference: 'r1', applicationId: '6666' });
    assert.deepEqual(await reports(me), [['501', '9001']]);
    assert.deepEqual([await seeds(other), await reports(other)], [[], []]);
    assert.equal(await store.needsScore(other, 'r1'), false);

    // Expired logins are not used.
    await store.saveConsent(me, login('400', 'r-old', { expiresAt: '2020-01-01T00:00:00Z' }));
    assert.deepEqual(await seeds(me), ['501']);

    // A refresh is booked once per gap, and never past the monthly number.
    const age = (hours) => pool.query(`UPDATE bankfeed_b_applications SET created_at = created_at - make_interval(hours => $2) WHERE user_id = $1`, [me, hours]);
    const reserve = (reference, extra = {}) => store.reserveRefresh(me, { seedId: '501', reference, limit: 2, gapHours: 44, ...extra });
    assert.equal(await reserve('f0'), false, 'the first link is recent enough');
    await age(45);
    assert.deepEqual((await Promise.all([reserve('f1'), reserve('f2')])).sort(), [false, true], 'two sweeps at once book one');
    const booked = (await pool.query(`SELECT reference FROM bankfeed_b_applications WHERE user_id = $1 AND is_refresh`, [me])).rows[0].reference;
    await store.cancelRefresh(other, booked);
    assert.equal(await reserve('f3', { gapHours: 0 }), true, 'one left');
    assert.equal(await reserve('f4', { gapHours: 0 }), false, 'the month is used up');
    await store.cancelRefresh(me, 'f3');
    assert.equal(await reserve('f5', { gapHours: 0 }), true, 'a refused one is given back');
    assert.deepEqual(await reports(me), [['501', '9001']], 'the last finished report is used until the refresh is ready');
    await store.saveReport(me, { reference: 'f5', applicationId: '9002' });
    assert.deepEqual(await reports(me), [['501', '9002']]);
    await store.saveReport(me, { reference: 'r1', applicationId: '9001' });
    assert.deepEqual(await reports(me), [['501', '9002']], 'a late repeat does not bring back the old report');

    // Scores: one per report, only while the bank is shared.
    const score = { score_id: '1', score: 742, grade: 7.5, override_code: null, factors: { income: 8 } };
    assert.equal(await store.needsScore(me, 'f5'), true);
    await store.saveScore(other, 'f5', score);
    assert.equal(await store.needsScore(me, 'f5'), true);
    await store.saveScore(me, 'f5', score);
    await store.saveScore(me, 'f5', { ...score, score: 1 });
    assert.equal(await store.needsScore(me, 'f5'), false);
    const [saved] = await store.listScores(me);
    assert.deepEqual([saved.score, saved.grade, saved.bank_name, saved.factors], [742, 7.5, 'NAB', { income: 8 }]);
    assert.deepEqual(await store.listScores(other), []);

    // Disconnecting stops everything, and a late webhook can't start it again.
    assert.ok(await store.endConsents(me) >= 1);
    await store.deleteScores(me);
    await store.saveConsent(me, login('501', 'r1'));
    await store.saveScore(me, 'r1', score);
    assert.deepEqual([await seeds(me), await reports(me), await store.listScores(me)], [[], [], []]);

    // Closing the account removes the rest.
    await pool.query('DELETE FROM users WHERE id = $1', [me]);
    for (const table of ['bankfeed_b_consents', 'bankfeed_b_applications', 'bankfeed_b_scores']) {
      assert.equal((await pool.query(`SELECT 1 FROM ${table} WHERE user_id = $1`, [me])).rowCount, 0, table);
    }
    console.log('✓ bank feed B logins, refreshes and scores stay with their member and inside the plan');
  } finally {
    await pool.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [users]);
    await pool.end();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
