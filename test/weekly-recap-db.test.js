'use strict';
// Opt-in PostgreSQL contract test for db/weekly-recap-wording.js (HEL-413).
// Writes throwaway members and runs and removes them. CI runs it after the migrations.
const assert = require('assert');
const { randomUUID } = require('crypto');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('↷ Weekly recap PostgreSQL contract skipped: set DATABASE_URL to a migrated local *_test database');
    return;
  }
  const url = new URL(process.env.DATABASE_URL);
  if (!new Set(['localhost', '127.0.0.1', '::1']).has(url.hostname) || !url.pathname.endsWith('_test')) {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }
  const pool = require('../db/pool');
  const db = require('../db/weekly-recap-wording');
  const { hasAccess } = require('../services/digest');
  const DAY = '2001-01-02';
  const WEEK = '2000-12-25';
  const users = [];
  const households = [];
  const age = (id, minutes) => pool.query(`UPDATE weekly_recap_runs SET updated_at = NOW() - $2 * INTERVAL '1 minute' WHERE id = $1`, [id, minutes]);
  try {
    for (const n of [1, 2]) {
      const { rows } = await pool.query(`INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id`, [`recap-db-${n}@example.test`]);
      users.push(Number(rows[0].id));
    }
    const [me, other] = users;
    const page = await db.membersAfter(me - 1, 2);
    assert.deepStrictEqual(page.map((u) => Number(u.id)), users);

    // A member invited into a household has access through the person who pays,
    // even after their own trial.
    const [home] = (await pool.query("INSERT INTO households (name, created_by) VALUES ('Recap test', $1) RETURNING id", [other])).rows;
    households.push(home.id);
    await pool.query(
      `INSERT INTO household_members (household_id, user_id, role, ownership, status)
       VALUES ($1, $2, 'owner', 100, 'active'), ($1, $3, 'member', 50, 'active')`,
      [home.id, other, me]
    );
    await pool.query("UPDATE users SET plan = 'member' WHERE id = $1", [other]);
    const [invited] = await db.membersAfter(me - 1, 1);
    assert.ok(hasAccess({ ...invited, trial_ends_at: '2001-01-01' }));
    assert.ok(!hasAccess({ ...invited, trial_ends_at: '2001-01-01', payers: null }));

    // Two servers asking at once get one page between them.
    const first = (await Promise.all([db.claimRun(DAY), db.claimRun(DAY)])).filter(Boolean);
    assert.strictEqual(first.length, 1);
    const run = first[0];
    assert.strictEqual(run.afterUserId, 0);
    assert.strictEqual(await db.claimRun(DAY), null); // the page has no end yet, so nothing follows it
    await db.setPageEnd(run.id, me);
    const second = await db.claimRun(DAY);
    assert.strictEqual(second.afterUserId, me);
    await db.setRun(second.id, 'done');
    assert.strictEqual(await db.claimRun(DAY), null); // the last page of the night

    // A member's request: one at a time, saved only for the facts it was written for.
    const ask = (requestId, factsHash, userId = me) => db.startRequest({ userId, weekStart: WEEK, runId: run.id, requestId, factsHash });
    const [r1, r2] = [randomUUID(), randomUUID()];
    assert.strictEqual(await ask(r1, 'h1'), true);
    assert.strictEqual(await ask(r2, 'h1'), false);
    const open = await db.openRequest(r1);
    assert.deepStrictEqual([Number(open.user_id), open.week_start, open.request_hash], [me, WEEK, 'h1']);
    await db.finishRequest(r1, { spending: { title: 'T', body: '{spent}' } });
    assert.deepStrictEqual(await db.getWording(me, WEEK, 'h1'), { spending: { title: 'T', body: '{spent}' } });
    assert.strictEqual(await db.getWording(me, WEEK, 'h2'), null);
    assert.strictEqual(await db.getWording(other, WEEK, 'h1'), null);
    assert.strictEqual(await ask(randomUUID(), 'h1'), false); // already written
    const r3 = randomUUID();
    assert.strictEqual(await ask(r3, 'h2'), true);
    await db.finishRequest(r3, null); // a failed answer keeps the old words
    assert.ok(await db.getWording(me, WEEK, 'h1'));
    const r4 = randomUUID();
    assert.strictEqual(await ask(r4, 'h2'), true);
    await db.finishRequest(r4, null);
    assert.strictEqual(await ask(randomUUID(), 'h3'), false); // three tries a week

    // A page that failed is given again, freed of its requests, three times at most.
    const r5 = randomUUID();
    assert.strictEqual(await ask(r5, 'h1', other), true);
    await db.setRun(run.id, 'failed');
    assert.strictEqual(await db.claimRun(DAY), null);
    await age(run.id, 11);
    const retry = await db.claimRun(DAY);
    assert.deepStrictEqual([retry.id, retry.lastTry], [run.id, false]);
    assert.strictEqual(await db.openRequest(r5), null);
    await age(run.id, 31);
    assert.strictEqual((await db.claimRun(DAY)).lastTry, true);
    await age(run.id, 31);
    assert.strictEqual(await db.claimRun(DAY), null);

    // A page of an earlier night that was never sent frees its members.
    const r6 = randomUUID();
    assert.strictEqual(await ask(r6, 'h1', other), true);
    await db.releaseUnsent(DAY);
    assert.ok(await db.openRequest(r6)); // tonight's page is left alone
    await db.releaseUnsent('2001-01-03');
    assert.strictEqual(await db.openRequest(r6), null);

    // A batch is looked at every ten minutes until it is deleted.
    await db.setRun(run.id, 'sent', 'msgbatch_1');
    assert.strictEqual(await db.claimBatch(), null);
    await age(run.id, 11);
    const claims = (await Promise.all([db.claimBatch(), db.claimBatch()])).filter(Boolean);
    assert.deepStrictEqual(claims, [{ id: run.id, status: 'sent', batchId: 'msgbatch_1' }]);
    await db.setRun(run.id, 'collected');
    await age(run.id, 11);
    assert.deepStrictEqual(await db.claimBatch(), { id: run.id, status: 'collected', batchId: 'msgbatch_1' });
    await db.setRun(run.id, 'done');
    await age(run.id, 11);
    assert.strictEqual(await db.claimBatch(), null);

    // Deleting the account takes the words with it; old weeks go too.
    await pool.query('DELETE FROM users WHERE id = $1', [me]);
    assert.strictEqual((await pool.query('SELECT 1 FROM weekly_recap_wording WHERE user_id = $1', [me])).rowCount, 0);
    await db.removeOld('2001-03-05');
    assert.strictEqual((await pool.query('SELECT 1 FROM weekly_recap_wording WHERE user_id = $1', [other])).rowCount, 0);
    assert.strictEqual((await pool.query('SELECT 1 FROM weekly_recap_runs WHERE run_day = $1', [DAY])).rowCount, 0);
    console.log('✓ Weekly recap wording: one page per server, one request per member, saved only for its facts');
  } finally {
    await pool.query('DELETE FROM weekly_recap_runs WHERE run_day = $1', [DAY]).catch((e) => console.error('clean-up failed:', e.message));
    await pool.query('DELETE FROM households WHERE id = ANY($1)', [households]).catch((e) => console.error('clean-up failed:', e.message));
    await pool.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [users]).catch((e) => console.error('clean-up failed:', e.message));
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
