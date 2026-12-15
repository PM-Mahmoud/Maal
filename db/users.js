// db/users.js
// Query functions for users, verify tokens, and reset tokens.
// Pool comes from db/auth.js (singleton).

const { pool } = require('./auth');
const { hashOtp } = require('../lib/otp-hash');

// ─── Create ─────────────────────────────────────────────────────────────────

async function createUser({ email, name, passwordHash, provider, providerId }) {
  const result = await pool.query(
    `INSERT INTO users (email, name, password_hash, provider, provider_id)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, email, name, provider, email_verified, created_at`,
    [email, name, passwordHash || null, provider || 'credentials', providerId || null]
  );
  return result.rows[0];
}

async function findUserByEmail(email) {
  const result = await pool.query(
    `SELECT id, email, name, password_hash, provider, provider_id,
            email_verified, verify_token, verify_token_exp, created_at,
            locked_until, two_factor_enabled
     FROM users WHERE email = $1`,
    [email]
  );
  return result.rows[0] || null;
}

async function findUserById(id) {
  const result = await pool.query(
    `SELECT id, email, name, provider, email_verified, created_at,
            plan, phone, two_factor_enabled, notification_prefs
     FROM users WHERE id = $1`,
    [id]
  );
  return result.rows[0] || null;
}

async function findUserByProvider(provider, providerId) {
  const result = await pool.query(
    `SELECT id, email, name, provider, email_verified, created_at
     FROM users WHERE provider = $1 AND provider_id = $2`,
    [provider, providerId]
  );
  return result.rows[0] || null;
}

// TODO: verify unused — OTP flow replaced verify_token; this is retained for potential link-based fallback
async function findUserByVerifyToken(token) {
  const result = await pool.query(
    `SELECT id, email, name, email_verified
     FROM users
     WHERE verify_token = $1 AND verify_token_exp > NOW()`,
    [token]
  );
  return result.rows[0] || null;
}

// `tokenHash` is the SHA-256 of the emailed token (lib/auth-tokens.js) —
// users.reset_token only ever holds the hash, never the raw token.
async function findUserByResetToken(tokenHash) {
  if (!tokenHash) return null;
  const result = await pool.query(
    `SELECT id, email
     FROM users
     WHERE reset_token = $1 AND reset_token_exp > NOW()`,
    [tokenHash]
  );
  return result.rows[0] || null;
}

// Single-use reset: sets the new password and burns the token in ONE atomic
// UPDATE, so two concurrent submits of the same link can't both succeed.
// Also clears any login lockout (the reset just proved email ownership).
// Returns { id, email } or null when the token is unknown/expired/used.
async function consumeResetToken(tokenHash, passwordHash) {
  if (!tokenHash) return null;
  const result = await pool.query(
    `UPDATE users
        SET password_hash = $2, reset_token = NULL, reset_token_exp = NULL,
            failed_attempts = 0, locked_until = NULL, updated_at = NOW()
      WHERE reset_token = $1 AND reset_token_exp > NOW()
      RETURNING id, email`,
    [tokenHash, passwordHash]
  );
  return result.rows[0] || null;
}

// ─── Update ────────────────────────────────────────────────────────────────

// TODO: verify unused — see findUserByVerifyToken note above
async function setVerifyToken(userId, token, expiresAt) {
  await pool.query(
    `UPDATE users SET verify_token = $2, verify_token_exp = $3, updated_at = NOW()
     WHERE id = $1`,
    [userId, token, expiresAt]
  );
}

async function markEmailVerified(userId) {
  await pool.query(
    `UPDATE users SET email_verified = true, verify_token = NULL,
     verify_token_exp = NULL, updated_at = NOW() WHERE id = $1`,
    [userId]
  );
}

async function setPasswordHash(userId, hash, db = pool) {
  await db.query(
    `UPDATE users SET password_hash = $2, reset_token = NULL,
     reset_token_exp = NULL, updated_at = NOW() WHERE id = $1`,
    [userId, hash]
  );
}

// Stores the token HASH (see findUserByResetToken).
async function setResetToken(userId, tokenHash, expiresAt) {
  await pool.query(
    `UPDATE users SET reset_token = $2, reset_token_exp = $3, updated_at = NOW()
     WHERE id = $1`,
    [userId, tokenHash, expiresAt]
  );
}

async function updateName(userId, name) {
  await pool.query(
    `UPDATE users SET name = $2, updated_at = NOW() WHERE id = $1`,
    [userId, name]
  );
}

async function deleteUser(userId) {
  await pool.query(`DELETE FROM users WHERE id = $1`, [userId]);
}

module.exports = {
  createUser,
  findUserByEmail,
  findUserById,
  findUserByProvider,
  findUserByVerifyToken,
  findUserByResetToken,
  consumeResetToken,
  setVerifyToken,
  markEmailVerified,
  setPasswordHash,
  setResetToken,
  updateName,
  deleteUser,
};
// ─── OTP ────────────────────────────────────────────────────────────────────

// HEL-232: codes are stored as an HMAC in user_otp_codes, never as typed.
async function setOtp(userId, code, expiresAt) {
  await pool.query(
    `INSERT INTO user_otp_codes (user_id, code_hash, expires_at, created_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (user_id) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, created_at = NOW()`,
    [userId, hashOtp(code), expiresAt]
  );
}

async function findUserByOtp(email, code) {
  const result = await pool.query(
    `SELECT u.id, u.email, u.name, u.email_verified, u.two_factor_enabled
     FROM users u
     JOIN user_otp_codes o ON o.user_id = u.id
     WHERE u.email = $1 AND o.code_hash = $2 AND o.expires_at > NOW()`,
    [email, hashOtp(code)]
  );
  return result.rows[0] || null;
}

async function clearOtp(userId) {
  await pool.query(`DELETE FROM user_otp_codes WHERE user_id = $1`, [userId]);
  await clearLegacyOtp(userId, pool);
}

async function clearLegacyOtp(userId, db) {
  // Legacy plaintext column: make sure nothing usable is left in it.
  await db.query(
    `UPDATE users SET otp_code = NULL, otp_expires_at = NULL, updated_at = NOW()
     WHERE id = $1 AND (otp_code IS NOT NULL OR otp_expires_at IS NOT NULL)`,
    [userId]
  );
}

// ─── Lockout ────────────────────────────────────────────────────────────────

async function resetFailedAttempts(userId) {
  await pool.query(
    `UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = NOW() WHERE id = $1`,
    [userId]
  );
}

async function recordLogin(userId, ip) {
  await pool.query(
    `UPDATE users SET last_login_at = NOW(), last_login_ip = $2, updated_at = NOW() WHERE id = $1`,
    [userId, ip]
  );
}

// ─── Admin ───────────────────────────────────────────────────────────────────

async function getAllUsers() {
  const result = await pool.query(
    `SELECT u.id, u.email, u.name, u.provider, u.email_verified,
            u.failed_attempts, u.locked_until,
            u.last_login_at, u.last_login_ip, u.created_at,
            p.completed_onboarding, p.profession
     FROM users u
     LEFT JOIN user_profiles p ON p.user_id = u.id
     ORDER BY u.created_at DESC`
  );
  return result.rows;
}

module.exports = {
  ...module.exports,
  setOtp, findUserByOtp, clearOtp,
  resetFailedAttempts, recordLogin,
  getAllUsers,
};

// ─── Phone ───────────────────────────────────────────────────────────────────

async function setPhone(userId, phone) {
  await pool.query(
    `UPDATE users SET phone = $2, updated_at = NOW() WHERE id = $1`,
    [userId, phone]
  );
}

module.exports = {
  ...module.exports,
  setPhone,
};

// ─── Subscription plan ───────────────────────────────────────────────

async function setUserPlan(userId, plan) {
  await pool.query(`UPDATE users SET plan = $2 WHERE id = $1`, [userId, plan]);
}

async function setTwoFactor(userId, enabled, db = pool) {
  await db.query(`UPDATE users SET two_factor_enabled = $2 WHERE id = $1`, [userId, !!enabled]);
}

// Merge a single key into the user's notification_prefs JSONB.
async function setNotificationPref(userId, key, value) {
  await pool.query(
    `UPDATE users
        SET notification_prefs = COALESCE(notification_prefs, '{}'::jsonb) || jsonb_build_object($2::text, $3::boolean)
      WHERE id = $1`,
    [userId, key, !!value]
  );
}


// ─── OTP Brute-Force Protection ───────────────────────────────────────────────

async function incrementOtpAttempts(userId, db = pool) {
  const { rows } = await db.query(
    `UPDATE users SET otp_attempts = otp_attempts + 1,
       otp_locked_until = CASE WHEN otp_attempts + 1 >= 5
         THEN clock_timestamp() + INTERVAL '15 minutes' ELSE otp_locked_until END
     WHERE id = $1 RETURNING otp_attempts, otp_locked_until`,
    [userId]
  );
  return rows[0];
}

async function resetOtpAttempts(userId, db = pool) {
  await db.query(
    `UPDATE users SET otp_attempts = 0, otp_locked_until = NULL WHERE id = $1`,
    [userId]
  );
}

async function getOtpLockStatus(userId) {
  const { rows } = await pool.query(
    `SELECT otp_attempts, otp_locked_until FROM users WHERE id = $1`,
    [userId]
  );
  return rows[0] || null;
}

// Hold the account row from admission through verification and its outcome.
// Waiting requests see the committed credential, setting and failure count.
async function withSecurityAttempt(userId, verify) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const { rows: [user] } = await client.query(
      `SELECT two_factor_enabled, password_hash, otp_locked_until
       FROM users WHERE id = $1 FOR NO KEY UPDATE`,
      [userId]
    );
    let outcome = 'missing';
    if (user) {
      const locked = user.otp_locked_until > new Date();
      outcome = await verify(user, locked, {
        consumeOtp: async (code) => {
          const { rowCount } = await client.query(
            `DELETE FROM user_otp_codes
             WHERE user_id = $1 AND code_hash = $2 AND expires_at > clock_timestamp()`,
            [userId, hashOtp(code)]
          );
          if (rowCount) await clearLegacyOtp(userId, client);
          return rowCount > 0;
        },
        setTwoFactor: (enabled) => setTwoFactor(userId, enabled, client),
        setPasswordHash: (hash) => setPasswordHash(userId, hash, client),
      });
      if (outcome === 'wrong') {
        const status = await incrementOtpAttempts(userId, client);
        if (status.otp_locked_until > new Date()) outcome = 'newly_locked';
      } else if (outcome === 'success') {
        await resetOtpAttempts(userId, client);
      }
    }
    await client.query('COMMIT');
    return outcome;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ─── Channels (PR 10) ─────────────────────────────────────────────────────────

// Match an inbound SMS sender to a registered user by phone. Normalises to the
// digits (+ optional leading +) so '+61 400 000 000' and '0400000000' variants
// can still match if stored consistently. Returns the full user row or null.
async function findUserByPhone(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return null;
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return null;
  const { rows } = await pool.query(
    `SELECT id, email, name, plan, phone, notification_prefs
       FROM users
      WHERE phone = $1 OR regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') = $2
      LIMIT 1`,
    [raw, digits]
  );
  return rows[0] || null;
}

// Users who opted into the daily portfolio digest (notification_prefs.daily_digest = true)
// and haven't switched optional email off (Settings › Notifications › Email).
async function usersWithDigestOptIn() {
  const { rows } = await pool.query(
    `SELECT id, email, name FROM users
      WHERE COALESCE(notification_prefs->>'daily_digest','false') = 'true'
        AND COALESCE(notification_prefs->>'email_enabled','true') <> 'false'
        AND email IS NOT NULL`
  );
  return rows;
}

// Merge several boolean keys at once (Settings › Notifications › Save). Keys
// are validated by lib/notification-prefs.js before they reach here.
async function setNotificationPrefs(userId, prefs) {
  const entries = Object.entries(prefs || {});
  if (!entries.length) return;
  await pool.query(
    `UPDATE users
        SET notification_prefs = COALESCE(notification_prefs, '{}'::jsonb) || $2::jsonb
      WHERE id = $1`,
    [userId, JSON.stringify(Object.fromEntries(entries.map(([k, v]) => [k, !!v])))]
  );
}

// Paid members who asked for a renewal reminder (cancel flow step 1).
async function usersWithRenewalReminder() {
  const { rows } = await pool.query(
    `SELECT id, email, plan, stripe_customer_id, notification_prefs FROM users
      WHERE COALESCE(notification_prefs->>'renewal_reminder','false') = 'true'
        AND stripe_customer_id IS NOT NULL
        AND email IS NOT NULL`
  );
  return rows;
}

// Remember which renewal (Stripe period end, unix seconds) was reminded, so
// the daily sweep never sends twice for the same renewal.
async function markRenewalReminderSent(userId, periodEnd) {
  await pool.query(
    `UPDATE users
        SET notification_prefs = COALESCE(notification_prefs, '{}'::jsonb) || jsonb_build_object('renewal_reminder_sent_for', $2::bigint)
      WHERE id = $1`,
    [userId, Math.trunc(Number(periodEnd))]
  );
}

module.exports = {
  ...module.exports,
  setUserPlan,
  setTwoFactor,
  setNotificationPref,
  withSecurityAttempt,
  getOtpLockStatus,
  findUserByPhone,
  usersWithDigestOptIn,
  setNotificationPrefs,
  usersWithRenewalReminder,
  markRenewalReminderSent,
};
