// db/app-store.js: memberships bought inside the iPhone app.
// See migrations/1768100000000_app_store_memberships.js and services/app-store.js.
const crypto = require('crypto');
const pool = require('./pool');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toRow = (r) => ({
  userId: Number(r.user_id), originalTransactionId: r.original_transaction_id, transactionId: r.transaction_id,
  environment: r.environment, productId: r.product_id, priceCents: r.price_cents, currency: r.currency,
  startedAt: r.started_at, purchasedAt: r.purchased_at, expiresAt: r.expires_at, graceUntil: r.grace_until,
  revokedAt: r.revoked_at, autoRenews: r.auto_renews, renewsProductId: r.renews_product_id, signedAt: r.signed_at,
});

/** This member's id for Apple, made the first time it is asked for. */
async function accountToken(userId) {
  await pool.query(
    'INSERT INTO app_store_accounts (user_id, account_token) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING',
    [userId, crypto.randomUUID()]
  );
  const { rows } = await pool.query('SELECT account_token FROM app_store_accounts WHERE user_id = $1', [userId]);
  return rows[0].account_token;
}

/** Whose id this is, or null (never ours, or that account was deleted). */
async function userForToken(token) {
  if (!UUID_RE.test(String(token || ''))) return null;
  const { rows } = await pool.query('SELECT user_id FROM app_store_accounts WHERE account_token = $1', [token]);
  return rows.length ? Number(rows[0].user_id) : null;
}

/** The member an Apple subscription is already saved for, or null. */
async function ownerOf(originalTransactionId) {
  const { rows } = await pool.query('SELECT user_id FROM app_store_subscriptions WHERE original_transaction_id = $1', [originalTransactionId]);
  return rows.length ? Number(rows[0].user_id) : null;
}

async function listForUser(userId) {
  const { rows } = await pool.query('SELECT * FROM app_store_subscriptions WHERE user_id = $1', [userId]);
  return rows.map(toRow);
}

/**
 * Save what Apple last signed. Apple's messages can arrive late, twice or out
 * of order, and the app can send an old one again, so an older one changes
 * nothing. False when nothing was saved. Apple keeps one number for everything
 * bought with one Apple Account, so a newer purchase can belong to another
 * member than the last one; anything else never changes hands.
 */
async function save(userId, row) {
  const { rowCount } = await pool.query(
    `INSERT INTO app_store_subscriptions AS s
       (original_transaction_id, user_id, transaction_id, environment, product_id, price_cents, currency,
        started_at, purchased_at, expires_at, grace_until, revoked_at, auto_renews, renews_product_id, signed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     ON CONFLICT (original_transaction_id) DO UPDATE SET
       user_id = EXCLUDED.user_id,
       transaction_id = EXCLUDED.transaction_id,
       environment = EXCLUDED.environment,
       product_id = EXCLUDED.product_id,
       price_cents = EXCLUDED.price_cents,
       currency = EXCLUDED.currency,
       started_at = EXCLUDED.started_at,
       purchased_at = EXCLUDED.purchased_at,
       expires_at = EXCLUDED.expires_at,
       revoked_at = EXCLUDED.revoked_at,
       signed_at = EXCLUDED.signed_at,
       -- A purchase sent by the app has no renewal details: keep the ones we have for the same period.
       grace_until = CASE WHEN $16 OR s.transaction_id <> EXCLUDED.transaction_id THEN EXCLUDED.grace_until ELSE s.grace_until END,
       auto_renews = CASE WHEN $16 OR s.transaction_id <> EXCLUDED.transaction_id THEN EXCLUDED.auto_renews ELSE s.auto_renews END,
       renews_product_id = CASE WHEN $16 OR s.transaction_id <> EXCLUDED.transaction_id THEN EXCLUDED.renews_product_id ELSE s.renews_product_id END,
       updated_at = NOW()
     WHERE EXCLUDED.purchased_at > s.purchased_at
        OR (s.user_id = EXCLUDED.user_id AND EXCLUDED.purchased_at = s.purchased_at AND EXCLUDED.signed_at >= s.signed_at)`,
    [row.originalTransactionId, userId, row.transactionId, row.environment, row.productId, row.priceCents, row.currency,
      row.startedAt, row.purchasedAt, row.expiresAt, row.graceUntil, row.revokedAt, row.autoRenews, row.renewsProductId,
      row.signedAt, row.renewalKnown]
  );
  return rowCount > 0;
}

/**
 * Members still on the membership although every Apple subscription of theirs
 * ended before `cutoff`: Apple's message about it never reached us.
 */
async function lapsedMembers(cutoff) {
  const { rows } = await pool.query(
    `SELECT s.user_id FROM app_store_subscriptions s JOIN users u ON u.id = s.user_id
      WHERE u.plan = 'member'
      GROUP BY s.user_id
     HAVING MAX(COALESCE(s.revoked_at, GREATEST(s.expires_at, COALESCE(s.grace_until, s.expires_at)))) < $1`,
    [cutoff]
  );
  return rows.map((r) => Number(r.user_id));
}

module.exports = { accountToken, userForToken, ownerOf, listForUser, save, lapsedMembers };
