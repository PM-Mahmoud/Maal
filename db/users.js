// db/users.js
// Query functions for users, verify tokens, and reset tokens.
// Pool comes from db/auth.js (singleton).

const { pool } = require('./auth');
const { hashOtp } = require('../lib/otp-hash');

// ─── Create ─────────────────────────────────────────────────────────────────

async function createUser({ email, name, passwordHash, provider, providerId }, db = pool) {
  const result = await db.query(
    `INSERT INTO users (email, name, password_hash, provider, provider_id)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, email, name, provider, email_verified, created_at, 0 AS credential_version`,
    [email, name, passwordHash || null, provider || 'credentials', providerId || null]
  );
  return result.rows[0];
}

async function findUserByEmail(email) {
  const result = await pool.query(
    `SELECT id, email, name, password_hash, provider, provider_id,
            email_verified, verify_token, verify_token_exp, created_at,
            locked_until, two_factor_enabled, COALESCE(cv.version, 0) AS credential_version
     FROM users LEFT JOIN credential_versions cv ON cv.user_id = users.id WHERE email = $1`,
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

// What an access check needs, in one read: the member and their trial.
// `trial` is null until services/access.js starts one.
async function findUserWithTrial(id) {
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.plan, t.started_at, t.ends_at
       FROM users u LEFT JOIN user_trials t ON t.user_id = $1
      WHERE u.id = $1`,
    [id]
  );
  if (!rows[0]) return null;
  const { started_at, ends_at, ...user } = rows[0];
  return { ...user, trial: ends_at ? { started_at, ends_at } : null };
}

// Links a Google account to a member who has just proved the account is theirs.
// A password or two-step change since then (a new credential version) wins and
// nothing is linked. Returns whether it was linked.
async function linkGoogle(userId, googleId, credentialVersion) {
  const { rowCount } = await pool.query(
    `UPDATE users SET provider_id = $2, provider = 'google', email_verified = true, updated_at = NOW()
      WHERE id = $1
        AND COALESCE((SELECT cv.version FROM credential_versions cv WHERE cv.user_id = users.id), 0) = $3`,
    [userId, googleId, Number(credentialVersion) || 0]
  );
  return rowCount === 1;
}

async function findUserByProvider(provider, providerId) {
  const result = await pool.query(
    `SELECT id, email, name, provider, email_verified, created_at, two_factor_enabled,
            COALESCE(cv.version, 0) AS credential_version
     FROM users LEFT JOIN credential_versions cv ON cv.user_id = users.id WHERE provider = $1 AND provider_id = $2`,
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

// Update the password, burn the reset token, and advance the credential
// version in the same statement. Only the winning token consumer can do so.
// Also clears any login lockout (the reset just proved email ownership).
// Returns the account and new version, or null if the token is invalid.
async function consumeResetToken(tokenHash, passwordHash) {
  if (!tokenHash) return null;
  const result = await pool.query(
    `WITH changed AS (
       UPDATE users
        SET password_hash = $2, reset_token = NULL, reset_token_exp = NULL,
            failed_attempts = 0, locked_until = NULL, updated_at = NOW()
      WHERE reset_token = $1 AND reset_token_exp > NOW()
      RETURNING id
     )
     INSERT INTO credential_versions (user_id)
     SELECT id FROM changed
     ON CONFLICT (user_id) DO UPDATE SET version = credential_versions.version + 1
     RETURNING user_id AS id, version AS credential_version`,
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

// Returns the new credential version so the caller can keep its own session.
// With `expectedVersion`, the change only lands if the account is still at the
// credential version the caller verified: a reset that finished in the
// meantime wins, nothing is written and the result is null. The users row is
// written first, in the same order as consumeResetToken, so the two cannot
// deadlock; a concurrent reset either commits first (this change rolls back)
// or waits and then advances past this change (this session is revoked).
// Pass `db` (a client inside an open transaction) to run under a savepoint.
async function setPasswordHash(userId, hash, { expectedVersion, db } = {}) {
  const writeHash = (c) => c.query(
    `UPDATE users SET password_hash = $2, reset_token = NULL,
      reset_token_exp = NULL, updated_at = NOW() WHERE id = $1`,
    [userId, hash]
  );
  if (expectedVersion == null) {
    const result = await (db || pool).query(
      `WITH changed AS (
         UPDATE users SET password_hash = $2, reset_token = NULL,
          reset_token_exp = NULL, updated_at = NOW() WHERE id = $1 RETURNING id
       )
       INSERT INTO credential_versions (user_id)
       SELECT id FROM changed
       ON CONFLICT (user_id) DO UPDATE SET version = credential_versions.version + 1
       RETURNING version`,
      [userId, hash]
    );
    return result.rows[0] ? result.rows[0].version : null;
  }
  const client = db || await pool.connect();
  const [begin, undo, done] = db
    ? ['SAVEPOINT set_password', 'ROLLBACK TO SAVEPOINT set_password', 'RELEASE SAVEPOINT set_password']
    : ['BEGIN', 'ROLLBACK', 'COMMIT'];
  try {
    await client.query(begin);
    const { rowCount } = await writeHash(client);
    const bumped = rowCount === 0 ? { rows: [] } : await bumpCredentialVersion(client, userId, expectedVersion);
    if (!bumped.rows[0]) {
      await client.query(undo);
      if (db) await client.query(done);
      return null;
    }
    await client.query(done);
    return bumped.rows[0].version;
  } catch (err) {
    await client.query(undo).catch(() => {});
    throw err;
  } finally {
    if (!db) client.release();
  }
}

// The account's current credential version (0 before its first change under
// credential versioning), or null if the user no longer exists.
async function getCredentialVersion(userId) {
  const { rows: [row] } = await pool.query(
    `SELECT COALESCE(cv.version, 0) AS credential_version
       FROM users LEFT JOIN credential_versions cv ON cv.user_id = users.id
      WHERE users.id = $1`,
    [userId]
  );
  return row ? Number(row.credential_version) : null;
}

// Advances the credential version only from `expected` (0 = no row yet).
function bumpCredentialVersion(db, userId, expected) {
  if (Number(expected) === 0) {
    return db.query(
      `INSERT INTO credential_versions (user_id, version) VALUES ($1, 1)
       ON CONFLICT (user_id) DO UPDATE SET version = credential_versions.version + 1
       WHERE credential_versions.version = 0
       RETURNING version`,
      [userId]
    );
  }
  return db.query(
    `UPDATE credential_versions SET version = version + 1
      WHERE user_id = $1 AND version = $2 RETURNING version`,
    [userId, Number(expected)]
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
  findUserWithTrial,
  findUserByProvider,
  linkGoogle,
  findUserByVerifyToken,
  findUserByResetToken,
  consumeResetToken,
  setVerifyToken,
  markEmailVerified,
  setPasswordHash,
  getCredentialVersion,
  setResetToken,
  updateName,
  deleteUser,
};
// ─── OTP ────────────────────────────────────────────────────────────────────

// HEL-232: codes are stored as an HMAC in user_otp_codes, never as typed.
//
// HEL-291: a code row can also carry the password chosen at signup
// (`pending_password_hash`). That password is NOT written to users.password_hash
// until the very code issued for that signup is redeemed BY THE BROWSER THAT
// CHOSE IT: the row also holds `pending_binding_hash`, the HMAC of a random
// value kept in that browser's session. Redeeming the code anywhere else still
// verifies the email, but activates no password, so a stranger who submits a
// signup for someone else's address can never have their password activated by
// the owner entering the emailed code.
// Any other code issued for the account (sign-in code, a later signup that
// replaces it, a resend from an unrelated session) overwrites the row, so the
// pending password goes with the code it was issued with.
//   opts.pendingPasswordHash: bcrypt hash to hold until this code is redeemed.
//   opts.pendingBindingHash: lib/otp-hash hashSignupBinding() of the signup
//     browser's session value. Without it the pending password cannot activate.
//   opts.keepPending: resend of the same signup code, keep the existing hash
//     and its browser binding.
//   opts.purpose: how the code was issued. 'signup' is ONLY for a code written
//     by requestSignup that carries that signup's pending password; every other
//     code is 'login', 'settings' or 'verify' (verification, no pending password).
//   opts.protectNonSignup: leave a live (unexpired) code alone unless its purpose
//     is exactly 'signup'. NULL (legacy) rows are protected too. Used by signup.
//   opts.resend: a resend of the existing code. The existing purpose is kept
//     (never relabelled as 'signup'); a 'signup' row whose pending password this
//     resend does not keep becomes 'verify'. With no existing row, `purpose` is used.
// Returns true when the code was written, false when a protected live code was
// left untouched. All decided in one statement.
async function setOtp(userId, code, expiresAt, {
  pendingPasswordHash = null, pendingBindingHash = null, keepPending = false, purpose = null,
  protectNonSignup = false, resend = false,
} = {}) {
  const result = await pool.query(
    `INSERT INTO user_otp_codes (user_id, code_hash, expires_at, created_at, pending_password_hash, purpose, pending_binding_hash)
     VALUES ($1, $2, $3, NOW(), $4, $6, $9)
     ON CONFLICT (user_id) DO UPDATE SET
       code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, created_at = NOW(),
       pending_password_hash = CASE WHEN $5::boolean THEN user_otp_codes.pending_password_hash
                                    ELSE EXCLUDED.pending_password_hash END,
       pending_binding_hash = CASE WHEN $5::boolean THEN user_otp_codes.pending_binding_hash
                                   ELSE EXCLUDED.pending_binding_hash END,
       purpose = CASE WHEN NOT $8::boolean THEN EXCLUDED.purpose
                      WHEN user_otp_codes.purpose = 'signup' AND NOT $5::boolean THEN 'verify'
                      ELSE user_otp_codes.purpose END
     WHERE NOT ($7::boolean AND user_otp_codes.expires_at > NOW()
                AND user_otp_codes.purpose IS DISTINCT FROM 'signup')`,
    [userId, hashOtp(code), expiresAt, keepPending ? null : pendingPasswordHash, !!keepPending, purpose, !!protectNonSignup, !!resend,
      keepPending || !pendingPasswordHash ? null : pendingBindingHash]
  );
  return result.rowCount === 1;
}

// Atomic single-use redemption: ONE statement deletes the live code and applies
// its effects, so two concurrent requests with the same code cannot both win.
//   opts.scopeUserId: the signed-in account confirming a code (settings). The
//     code must belong to that account, 2FA is not re-checked, and no email
//     verification or password activation happens.
//   opts.passwordUserId: the user id that has just passed the password step
//     (2FA sign-in). A 2FA account's code is burned but not honoured otherwise.
//   opts.bindingHash: hashSignupBinding() of the value in the redeeming
//     browser's session, when it has one for this address.
//   opts.passwordCredentialVersion: the credential version the session saw at
//     the password step; a password change since then voids that step.
// Returns null (no live matching code), { twoFactorBlocked: true } (code burned,
// 2FA account without a password step) or
// { user: { id, email, name, email_verified, two_factor_enabled } }.
// An unverified account's email is marked verified. Its password becomes the
// pending one carried by this code only when opts.bindingHash matches the
// code's pending_binding_hash; otherwise it is NULL (another browser, another
// kind of code, or a row written before the binding existed), which discards a
// password the redeemer has not shown they chose.
async function consumeOtp(email, code, { scopeUserId = null, passwordUserId = null, bindingHash = null, passwordCredentialVersion = null } = {}) {
  const { rows } = await pool.query(
    `WITH consumed AS (
       DELETE FROM user_otp_codes o
       USING users u
       WHERE o.user_id = u.id AND u.email = $1 AND o.code_hash = $2 AND o.expires_at > NOW()
         AND ($3::bigint IS NULL OR u.id = $3::bigint)
       RETURNING o.user_id, o.pending_password_hash, o.pending_binding_hash
     ), upd AS (
       UPDATE users SET
         password_hash = CASE WHEN users.email_verified OR $3::bigint IS NOT NULL THEN users.password_hash
                              WHEN consumed.pending_binding_hash IS NOT NULL
                                   AND consumed.pending_binding_hash = $5::text THEN consumed.pending_password_hash
                              ELSE NULL END,
         email_verified = users.email_verified OR $3::bigint IS NULL,
         verify_token = NULL, verify_token_exp = NULL, otp_code = NULL, otp_expires_at = NULL,
         updated_at = NOW()
       FROM consumed
       WHERE users.id = consumed.user_id
         AND (NOT users.two_factor_enabled OR $3::bigint IS NOT NULL OR
              (users.id = $4::bigint AND $6::int IS NOT NULL AND $6::int =
                 COALESCE((SELECT cv.version FROM credential_versions cv WHERE cv.user_id = users.id), 0)))
       RETURNING users.id, users.email, users.name, users.email_verified, users.two_factor_enabled
     )
     SELECT c.user_id AS consumed_user_id, upd.id, upd.email, upd.name, upd.email_verified, upd.two_factor_enabled,
            COALESCE(cv.version, 0) AS credential_version
     FROM consumed c LEFT JOIN upd ON upd.id = c.user_id
     LEFT JOIN credential_versions cv ON cv.user_id = c.user_id`,
    [email, hashOtp(code), scopeUserId, passwordUserId, bindingHash, passwordCredentialVersion]
  );
  const row = rows[0];
  if (!row) return null;
  if (row.id == null) return { twoFactorBlocked: true };
  const { consumed_user_id, ...user } = row;
  return { user };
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

module.exports = {
  ...module.exports,
  setOtp, consumeOtp, clearOtp,
  resetFailedAttempts, recordLogin,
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

// With { expectedVersion } (inside an open transaction on `db`): writes only
// if the credential version still equals the one the caller verified against,
// so a password reset that finished meanwhile wins. Returns false and writes
// nothing otherwise. The users row is written first, in the same order as
// consumeResetToken and setPasswordHash, and the version row is then locked
// with a no-op update, so a reset in flight is waited for and re-checked.
async function setTwoFactor(userId, enabled, db = pool, { expectedVersion } = {}) {
  if (expectedVersion == null) {
    await db.query(`UPDATE users SET two_factor_enabled = $2 WHERE id = $1`, [userId, !!enabled]);
    return true;
  }
  await db.query('SAVEPOINT set_two_factor');
  try {
    await db.query(`UPDATE users SET two_factor_enabled = $2 WHERE id = $1`, [userId, !!enabled]);
    const expected = Number(expectedVersion) || 0;
    const { rows } = expected === 0
      ? await db.query(
        `INSERT INTO credential_versions (user_id, version) VALUES ($1, 0)
         ON CONFLICT (user_id) DO UPDATE SET version = credential_versions.version
         WHERE credential_versions.version = 0
         RETURNING version`,
        [userId])
      : await db.query(
        `UPDATE credential_versions SET version = version
          WHERE user_id = $1 AND version = $2 RETURNING version`,
        [userId, expected]);
    if (!rows[0]) {
      await db.query('ROLLBACK TO SAVEPOINT set_two_factor');
      await db.query('RELEASE SAVEPOINT set_two_factor');
      return false;
    }
    await db.query('RELEASE SAVEPOINT set_two_factor');
    return true;
  } catch (err) {
    await db.query('ROLLBACK TO SAVEPOINT set_two_factor').catch(() => {});
    throw err;
  }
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

// Hold a per-account advisory lock from admission through verification and its outcome.
// A second attempt on the same account while one is running is refused ('busy')
// rather than queued: a queued request would hold a pool connection while it
// waits, and a handful of parallel requests could then starve the whole app.
async function withSecurityAttempt(userId, verify) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    // Serialise per account with an advisory lock rather than a row lock on
    // users; the plain read below then sees whatever the previous holder committed.
    const { rows: [lock] } = await client.query(
      `SELECT pg_try_advisory_xact_lock(hashtextextended('account-security:' || $1::text, 0)) AS acquired`,
      [userId]
    );
    if (!lock || !lock.acquired) {
      await client.query('ROLLBACK');
      return 'busy';
    }
    const { rows: [user] } = await client.query(
      `SELECT users.two_factor_enabled, users.password_hash, users.otp_locked_until,
              COALESCE(cv.version, 0) AS credential_version
         FROM users LEFT JOIN credential_versions cv ON cv.user_id = users.id WHERE users.id = $1`,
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
        // Conditional like setPasswordHash: false if a reset landed meanwhile.
        setTwoFactor: (enabled) => setTwoFactor(userId, enabled, client, { expectedVersion: Number(user.credential_version) || 0 }),
        // Conditional on the version read with the hash checked above, so a
        // reset that finished meanwhile wins (null; nothing written).
        setPasswordHash: (hash) => setPasswordHash(userId, hash, { expectedVersion: Number(user.credential_version) || 0, db: client }),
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
// plan and trial_ends_at let services/digest.js leave out members whose access ended.
async function usersWithDigestOptIn() {
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.name, u.plan, t.ends_at AS trial_ends_at
       FROM users u LEFT JOIN user_trials t ON t.user_id = u.id
      WHERE COALESCE(u.notification_prefs->>'daily_digest','false') = 'true'
        AND COALESCE(u.notification_prefs->>'email_enabled','true') <> 'false'
        AND u.email IS NOT NULL`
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
