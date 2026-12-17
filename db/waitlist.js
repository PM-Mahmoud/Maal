/**
 * DB module — owns: waitlist_emails table queries
 * Does NOT own: user auth tables, route logic, email sending
 */
// Shared pool singleton (db/pool.js)
const pool = require('./pool');

/**
 * Add an email to the waitlist (or refresh an existing unconfirmed entry).
 * Returns { inserted, confirmed }: inserted is true if the row is new, confirmed
 * is true if the address's owner has already clicked their confirm link.
 * An existing entry keeps its original source, status and consent.
 *
 * This never records consent: anyone can type any address into a public form,
 * so a ticked box proves nothing about the mailbox. consent_contact and
 * consent_at are set only by confirmByTokenHash, when the owner confirms.
 *
 * Double opt-in: pass confirmTokenHash (sha256 of the emailed token, never the
 * token itself) and confirmExpiresAt. They are stored only while the row is
 * unconfirmed; a confirmed row is never re-opened. Passing no hash leaves any
 * existing token untouched. A confirmed row's score is likewise never
 * changed by a later public request.
 */
async function saveWaitlistEmail(email, opts = {}) {
  const {
    name = null, source = 'website', score = null,
    confirmTokenHash = null, confirmExpiresAt = null,
  } = opts;
  const result = await pool.query(
    `INSERT INTO waitlist_emails (email, name, source, score, confirm_token_hash, confirm_expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (LOWER(email)) DO UPDATE SET
       name            = COALESCE(waitlist_emails.name, EXCLUDED.name),
       -- An unauthenticated request can name any address, so it may only
       -- change the score while that address is unconfirmed (Aikido: data
       -- authenticity). Once the owner confirms, their score is theirs.
       score           = CASE WHEN waitlist_emails.confirmed_at IS NULL
                              THEN COALESCE(EXCLUDED.score, waitlist_emails.score)
                              ELSE waitlist_emails.score END,
       confirm_token_hash = CASE WHEN waitlist_emails.confirmed_at IS NULL
                                 THEN COALESCE(EXCLUDED.confirm_token_hash, waitlist_emails.confirm_token_hash)
                                 ELSE waitlist_emails.confirm_token_hash END,
       confirm_expires_at = CASE WHEN waitlist_emails.confirmed_at IS NULL
                                 THEN COALESCE(EXCLUDED.confirm_expires_at, waitlist_emails.confirm_expires_at)
                                 ELSE waitlist_emails.confirm_expires_at END
     RETURNING (xmax = 0) AS inserted, (confirmed_at IS NOT NULL) AS confirmed`,
    [email, name, source, score, confirmTokenHash, confirmExpiresAt]
  );
  const row = result.rows[0] || {};
  return { inserted: !!row.inserted, confirmed: !!row.confirmed };
}

/**
 * Consume a confirm token: marks the row confirmed, records the owner's consent
 * (the link is only emailed after the consent box was ticked) and clears the
 * token so the link works once. Returns true if a valid, unexpired token was found.
 */
async function confirmByTokenHash(tokenHash) {
  if (!tokenHash) return false;
  const { rows } = await pool.query(
    `UPDATE waitlist_emails
        SET confirmed_at = NOW(), consent_contact = TRUE, consent_at = COALESCE(consent_at, NOW()),
            confirm_token_hash = NULL, confirm_expires_at = NULL
      WHERE confirm_token_hash = $1
        AND confirmed_at IS NULL
        AND confirm_expires_at > NOW()
      RETURNING id`,
    [tokenHash]
  );
  return rows.length > 0;
}

/** Waitlist rows whose email domain is one of `domains` (lowercase). */
async function listByDomains(domains) {
  if (!domains.length) return [];
  const { rows } = await pool.query(
    `SELECT id, email, name, status, source, consent_contact, confirmed_at, invited_at, joined_at
       FROM waitlist_emails WHERE split_part(LOWER(email), '@', 2) = ANY($1::text[])`,
    [domains]
  );
  return rows;
}

async function listWaitlist({ status = null, source = null } = {}) {
  const { rows } = await pool.query(
    `SELECT id, email, name, status, source, consent_contact, confirmed_at, score, created_at, invited_at, joined_at
       FROM waitlist_emails
      WHERE ($1::text IS NULL OR status = $1)
        AND ($2::text IS NULL OR source = $2)
      ORDER BY created_at ASC`,
    [status, source]
  );
  return rows;
}

async function waitlistCounts() {
  const { rows } = await pool.query(
    `SELECT status, COUNT(*)::int AS n, COUNT(confirmed_at)::int AS confirmed
       FROM waitlist_emails GROUP BY status`
  );
  const out = { pending: 0, invited: 0, joined: 0, confirmed: 0 };
  rows.forEach((r) => { out[r.status] = r.n; out.confirmed += r.confirmed; });
  return out;
}

/** Mark pending entries invited. Only addresses whose owner confirmed are eligible. Returns the rows that changed (for emailing). */
async function markInvited(ids) {
  if (!ids.length) return [];
  const { rows } = await pool.query(
    `UPDATE waitlist_emails SET status = 'invited', invited_at = NOW()
      WHERE id = ANY($1::int[]) AND status = 'pending' AND consent_contact = TRUE
        AND confirmed_at IS NOT NULL
      RETURNING id, email, name`,
    [ids]
  );
  return rows;
}

async function markJoinedById(id) {
  await pool.query(
    `UPDATE waitlist_emails SET status = 'joined', joined_at = COALESCE(joined_at, NOW())
      WHERE id = $1`,
    [id]
  );
}

module.exports = { saveWaitlistEmail, listByDomains, listWaitlist, confirmByTokenHash, waitlistCounts, markInvited, markJoinedById };
