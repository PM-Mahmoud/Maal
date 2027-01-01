'use strict';
// PostgreSQL contract for household sharing (HEL-406), on the real migrations:
//   DATABASE_URL=postgres://localhost:5432/maal_test npm run test:household-shares-db
// Needs a migrated local *_test database. It adds its own people and removes them.
const assert = require('node:assert/strict');
const { test } = require('node:test');

const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
if (url && (!['localhost', '127.0.0.1', '::1'].includes(url.hostname) || !url.pathname.endsWith('_test'))) {
  throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
}

test('people in a household see what was shared, and nothing else', { skip: !url }, async () => {
  const pool = require('../db/pool');
  const collaboration = require('../db/collaboration');
  const shares = require('../db/household-shares');
  const access = require('../services/access');
  const { householdWealth } = require('../lib/household-shares');
  const { usersWithDigestOptIn } = require('../db/users');
  const people = [];
  const person = async (name, plan = 'free') => {
    const { id } = (await pool.query(
      `INSERT INTO users(email, name, plan, notification_prefs) VALUES ($1, $2, $3, '{"daily_digest": true}') RETURNING id`,
      [`${name}-${process.pid}@shares.example.com`, name, plan])).rows[0];
    people.push(id);
    await pool.query("INSERT INTO user_trials(user_id, started_at, ends_at) VALUES ($1, NOW() - INTERVAL '30 days', NOW() - INTERVAL '16 days')", [id]);
    return id;
  };
  const cash = async (userId, label, balance, source = 'manual') => (await pool.query(
    'INSERT INTO cash_accounts(user_id, label, balance, source) VALUES ($1, $2, $3, $4) RETURNING id', [userId, label, balance, source])).rows[0].id;
  const email = (name) => `${name}-${process.pid}@shares.example.com`;
  const share = (household, userId, accountId, sameAs = null, level = 'balance') =>
    shares.setShare(household, userId, { table: 'cash_accounts', accountId, level, sameAs });
  const seen = async (household, userId) => householdWealth(await shares.listShared(household, userId), userId);
  const covered = async (id) => access.forUser((await pool.query('SELECT id, email, plan FROM users WHERE id = $1', [id])).rows[0]);

  try {
    const a = await person('a', 'member');
    const b = await person('b');
    const c = await person('c');
    const home = (await collaboration.createHousehold(a, 'Home')).id;
    assert.equal((await covered(b)).paywalled, true, 'not covered before joining');

    const invite = await collaboration.inviteMember(home, a, email('b'));
    await assert.rejects(() => collaboration.inviteMember(home, a, email('c')), (e) => e.statusCode === 409, 'one partner for now');
    assert.ok(await collaboration.inviteMember(home, a, email('b')), 'the same invite can be sent again');
    assert.equal((await covered(b)).paywalled, true, 'an invite alone covers nobody');
    await collaboration.acceptHouseholdInvite(invite.id, b);

    // The first person pays, and the allowance is theirs.
    const bAccess = await covered(b);
    assert.deepEqual([bAccess.plan, bAccess.paywalled, bAccess.coveredByFamily, String(access.usageOwner(bAccess, b))], ['member', false, true, String(a)]);
    assert.equal(access.usageOwner(await covered(a), a), a);
    const digest = (await usersWithDigestOptIn()).find((u) => u.id === b);
    assert.equal(require('../services/digest').hasAccess(digest), true);

    // Private until shared.
    const everyday = await cash(a, 'Everyday', 1000);
    const secret = await cash(a, 'Secret', 777);
    const bank = await cash(a, 'Bank', 50, 'connected');
    assert.deepEqual((await seen(home, b)).accounts, []);
    assert.equal(await share(home, a, everyday), 'saved');
    assert.equal(await share(home, a, bank), 'connected');
    assert.equal(await share(home, b, secret), 'not_found', 'nobody shares another person’s account');
    assert.equal(await share(home, c, everyday), 'not_found');
    for (const viewer of [a, b]) {
      const r = await seen(home, viewer);
      assert.equal(r.totals.netWorth, 1000, 'both see the same total');
      assert.ok(!JSON.stringify(r).includes('Secret'));
    }
    assert.equal(await shares.listShared(home, c), null, 'a stranger sees nothing');
    assert.equal(await shares.listOwnShares(home, c), null);

    // A balance change shows at once, and a joint account counts once.
    await pool.query('UPDATE cash_accounts SET balance = 1200 WHERE id = $1', [everyday]);
    const theirs = await cash(b, 'Everyday too', 1200);
    const everydayShare = (await shares.listOwnShares(home, a))[0].id;
    assert.equal(await share(home, b, theirs, everydayShare), 'saved');
    assert.equal((await seen(home, a)).totals.netWorth, 1200);
    const theirShare = (await shares.listOwnShares(home, b))[0].id;
    assert.equal(await share(home, a, everyday, theirShare), 'bad_joint', 'pairs never point at each other');
    assert.equal(await share(home, a, secret, everydayShare), 'bad_joint', 'not your own account');

    const extra = await cash(b, 'Extra', 300);
    assert.equal(await share(home, b, extra, everydayShare), 'bad_joint', 'one match each, or the second would vanish');
    assert.equal(await share(home, b, theirs, everydayShare), 'saved', 'saving the same match again is fine');

    // Stop sharing: the other copy counts on its own.
    assert.equal(await share(home, a, everyday, null, 'private'), 'private');
    assert.deepEqual((await seen(home, a)).accounts.map((x) => x.name), ['Everyday too']);
    assert.equal((await shares.listOwnShares(home, b))[0].same_as, null, 'nothing says it still exists');
    await share(home, a, everyday);
    assert.equal((await seen(home, a)).totals.netWorth, 1200, 'sharing again still counts the pair once');

    // The first person deletes their login: the household and the other person's things stay.
    await collaboration.leaveAllHouseholds(a);
    await pool.query('DELETE FROM users WHERE id = $1', [a]);
    const left = await collaboration.getHousehold(home, b);
    assert.deepEqual([left.role, left.members.length], ['owner', 1]);
    assert.deepEqual((await seen(home, b)).accounts.map((x) => x.name), ['Everyday too']);
    assert.equal((await covered(b)).paywalled, true, 'the membership left with the person who paid');

    // Two people accept the last place at once: one gets it.
    const d = await person('d');
    const second = (await collaboration.createHousehold(b, 'Second')).id;
    await pool.query('INSERT INTO household_invites(household_id, invitee_email, invited_by) VALUES ($1,$2,$5),($3,$4,$5)',
      [home, email('c'), second, email('d'), b]);
    const results = await Promise.allSettled([[home, c], [second, d]].map(async ([, who]) =>
      collaboration.acceptHouseholdInvite((await collaboration.listHouseholdInvites(who))[0].id, who)));
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    const joined = results[0].status === 'fulfilled' ? [home, c] : [second, d];

    // Leaving takes back what was shared.
    const own = await cash(joined[1], 'Mine', 10);
    await share(joined[0], joined[1], own);
    await collaboration.leaveHousehold(...joined);
    assert.ok(!(await seen(joined[0], b)).accounts.some((x) => x.name === 'Mine'));
    assert.equal((await pool.query('SELECT 1 FROM household_account_shares WHERE user_id = $1', [joined[1]])).rows.length, 0);
    assert.equal((await pool.query('SELECT 1 FROM cash_accounts WHERE id = $1', [own])).rows.length, 1, 'their account stays theirs');
  } finally {
    await pool.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [people]);
    await pool.end();
  }
});
