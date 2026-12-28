/**
 * DB module — owns: referral_codes, referrals, referral_rewards queries.
 * Does NOT own: reward rules (lib/referrals.js), Stripe (services/referrals.js).
 * Every per-user read filters by user id in the SQL (ownership check).
 */
const pool = require('./pool');
const { createUser } = require('./users');
const rules = require('../lib/referrals');
const { generateCode } = rules;

// Run fn(client) in a transaction holding a Postgres advisory lock on
// (namespace, id). Concurrent callers for the same id queue up, so the
// count-then-insert checks below are atomic. Released on COMMIT/ROLLBACK.
async function withLock(namespace, id, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [namespace, Number(id)]);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* connection already gone */ }
    throw e;
  } finally {
    client.release();
  }
}
const LOCK_CODE_SIGNUPS = 7201; // keyed by the code owner's user id
const LOCK_REFERRER_REWARDS = 7202; // keyed by the referrer's user id

/** The member's code, creating one on first use (retries on the rare clash). */
async function getOrCreateCode(userId) {
  const existing = await pool.query('SELECT code FROM referral_codes WHERE user_id = $1', [userId]);
  if (existing.rows[0]) return existing.rows[0].code;
  for (let attempt = 0; attempt < 5; attempt++) {
    const { rows } = await pool.query(
      `INSERT INTO referral_codes (user_id, code) VALUES ($1, $2)
       ON CONFLICT DO NOTHING RETURNING code`,
      [userId, generateCode()]
    );
    if (rows[0]) return rows[0].code;
    // Either this user got a code concurrently, or the random code clashed.
    const again = await pool.query('SELECT code FROM referral_codes WHERE user_id = $1', [userId]);
    if (again.rows[0]) return again.rows[0].code;
  }
  throw new Error('could not allocate a referral code');
}

/** Code row + how many sign-ups it has brought in, or null if unknown. */
async function findCode(code, db = pool) {
  const { rows } = await db.query(
    `SELECT c.user_id, c.code, u.email AS referrer_email,
            (SELECT COUNT(*)::int FROM referrals r WHERE r.code = c.code) AS signups
       FROM referral_codes c JOIN users u ON u.id = c.user_id
      WHERE c.code = $1`,
    [code]
  );
  return rows[0] || null;
}

/**
 * When the referral is the invite, the account and its use of the code must
 * commit together. Recheck after locking so the count sees the previous signup.
 */
async function createReferredUser(invite, account) {
  return withLock(LOCK_CODE_SIGNUPS, invite.user_id, async (client) => {
    const row = await findCode(invite.code, client);
    if (!row || row.user_id !== invite.user_id || !rules.inviteAllowed(row, row.signups) ||
        rules.isSelfReferral(row.referrer_email, account.email)) return null;

    const user = await createUser(account, client);
    await client.query(
      `INSERT INTO referrals (referrer_user_id, referred_user_id, code) VALUES ($1, $2, $3)`,
      [row.user_id, user.id, row.code]
    );
    return user;
  });
}

/**
 * Link a new account to its referrer. No-op if already referred. Enforces the
 * per-code invite cap atomically (lock on the code owner, then count + insert),
 * so concurrent sign-ups can't all slip under the cap. Returns true if linked.
 */
async function recordSignup(referrerUserId, referredUserId, code) {
  return withLock(LOCK_CODE_SIGNUPS, referrerUserId, async (client) => {
    const { rows } = await client.query(
      'SELECT COUNT(*)::int AS n FROM referrals WHERE code = $1', [code]
    );
    if (!rules.inviteAllowed({ code }, rows[0].n)) return false;
    const r = await client.query(
      `INSERT INTO referrals (referrer_user_id, referred_user_id, code)
       VALUES ($1, $2, $3) ON CONFLICT (referred_user_id) DO NOTHING`,
      [referrerUserId, referredUserId, code]
    );
    return r.rowCount === 1;
  });
}

/** First payment by a referred user → 'paid'. Returns the referrer id if this call changed it. */
async function markPaid(referredUserId) {
  const { rows } = await pool.query(
    `UPDATE referrals SET status = 'paid', paid_at = NOW()
      WHERE referred_user_id = $1 AND status = 'signed_up'
      RETURNING referrer_user_id`,
    [referredUserId]
  );
  return rows[0] ? rows[0].referrer_user_id : null;
}

/** A refunded first payment no longer counts toward a reward. Returns the referrer id if this call changed it. */
async function markRefunded(referredUserId) {
  const { rows } = await pool.query(
    `UPDATE referrals SET status = 'refunded' WHERE referred_user_id = $1 AND status = 'paid'
      RETURNING referrer_user_id`,
    [referredUserId]
  );
  return rows[0] ? rows[0].referrer_user_id : null;
}

async function stats(referrerUserId) {
  const { rows } = await pool.query(
    `SELECT
       (SELECT COUNT(*)::int FROM referrals WHERE referrer_user_id = $1) AS signed_up,
       (SELECT COUNT(*)::int FROM referrals WHERE referrer_user_id = $1 AND status = 'paid') AS paid,
       (SELECT COUNT(*)::int FROM referral_rewards WHERE referrer_user_id = $1) AS rewards,
       (SELECT status FROM referral_rewards WHERE referrer_user_id = $1 AND status IN ('pending','applied')
         ORDER BY granted_at DESC LIMIT 1) AS open_reward`,
    [referrerUserId]
  );
  return rows[0];
}

/**
 * Grant a reward if one is now due. The stats read and the insert happen under
 * a per-referrer lock, so two referred users paying at the same moment can't
 * both see "due" and issue duplicate rewards. Returns the reward id or null.
 */
async function grantRewardIfDue(referrerUserId) {
  return withLock(LOCK_REFERRER_REWARDS, referrerUserId, async (client) => {
    const { rows } = await client.query(
      `SELECT
         (SELECT COUNT(*)::int FROM referrals WHERE referrer_user_id = $1 AND status = 'paid') AS paid,
         (SELECT COUNT(*)::int FROM referral_rewards WHERE referrer_user_id = $1) AS rewards,
         EXISTS (SELECT 1 FROM referral_rewards WHERE referrer_user_id = $1 AND status IN ('pending','applied')) AS open_reward`,
      [referrerUserId]
    );
    const s = rows[0];
    if (!rules.shouldGrantReward(s.paid, s.rewards, s.open_reward)) return null;
    const ins = await client.query(
      `INSERT INTO referral_rewards (referrer_user_id) VALUES ($1) RETURNING id`, [referrerUserId]
    );
    return ins.rows[0].id;
  });
}

/**
 * After a refund: if the referrer now has fewer paid referrals than rewards
 * earned, withdraw the newest reward that hasn't been used yet. `beforeDelete`
 * (async, gets the reward row) runs under the lock, e.g. to remove an applied
 * Stripe discount; if it throws, nothing is deleted. A reward already 'used'
 * (the renewal was paid) is never clawed back. Returns the revoked row or null.
 */
async function revokeExcessReward(referrerUserId, beforeDelete) {
  return withLock(LOCK_REFERRER_REWARDS, referrerUserId, async (client) => {
    const { rows } = await client.query(
      `SELECT
         (SELECT COUNT(*)::int FROM referrals WHERE referrer_user_id = $1 AND status = 'paid') AS paid,
         (SELECT COUNT(*)::int FROM referral_rewards WHERE referrer_user_id = $1) AS rewards`,
      [referrerUserId]
    );
    const { paid, rewards } = rows[0];
    if (Math.floor(paid / rules.REQUIRED_PAID) >= rewards) return null;
    const open = await client.query(
      `SELECT id, status, stripe_subscription_id FROM referral_rewards
        WHERE referrer_user_id = $1 AND status IN ('pending','applied')
        ORDER BY granted_at DESC, id DESC LIMIT 1 FOR UPDATE`,
      [referrerUserId]
    );
    const reward = open.rows[0];
    if (!reward) return null;
    if (beforeDelete) await beforeDelete(reward);
    await client.query(
      `DELETE FROM referral_rewards WHERE id = $1 AND referrer_user_id = $2`, [reward.id, referrerUserId]
    );
    return reward;
  });
}

async function pendingReward(userId) {
  const { rows } = await pool.query(
    `SELECT id FROM referral_rewards WHERE referrer_user_id = $1 AND status = 'pending'
      ORDER BY granted_at ASC LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
}

async function markRewardApplied(rewardId, userId, subscriptionId) {
  await pool.query(
    `UPDATE referral_rewards SET status = 'applied', applied_at = NOW(), stripe_subscription_id = $3
      WHERE id = $1 AND referrer_user_id = $2 AND status = 'pending'`,
    [rewardId, userId, subscriptionId]
  );
}

/** The renewal the reward discounted has been paid. */
async function markAppliedRewardUsed(userId) {
  await pool.query(
    `UPDATE referral_rewards SET status = 'used', used_at = NOW()
      WHERE referrer_user_id = $1 AND status = 'applied'`,
    [userId]
  );
}

module.exports = {
  getOrCreateCode, findCode, createReferredUser, recordSignup, markPaid, markRefunded, stats,
  grantRewardIfDue, revokeExcessReward, pendingReward, markRewardApplied, markAppliedRewardUsed,
};
