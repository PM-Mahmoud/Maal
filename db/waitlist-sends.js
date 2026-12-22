'use strict';
/**
 * DB module — owns: waitlist_email_sends (who has been sent each waitlist-wide
 * email) and the rules for who may get one. Does NOT own: the emails
 * themselves or the sending loop (services/waitlist-campaigns.js).
 */
const pool = require('./pool');
const { canonicalEmail } = require('../lib/waitlist-gate');

// Everyone here confirmed their address, hasn't unsubscribed and has no account
// ($2 is memberIds()).
const MAY_EMAIL = `w.consent_contact = TRUE AND w.confirmed_at IS NOT NULL AND w.unsubscribed_at IS NULL
  AND w.status <> 'joined' AND w.id <> ALL($2::int[])`;
const AUDIENCE = {
  update: `${MAY_EMAIL} AND w.status = 'pending'`,
  reminder: `${MAY_EMAIL} AND w.status = 'invited' AND w.invited_at <= NOW() - INTERVAL '5 days'`,
  opening: MAY_EMAIL,
};

// Who still needs it: never tried, or tried and safe to try again (three tries
// at most). 'failed' means the mail provider refused it. A row left at
// 'sending' may have gone out (a restart or a timeout), so it is only retried
// while the provider still remembers its idempotency key, which is 24 hours.
// created_at is the first try that may have gone out: a refusal starts it again.
const STILL_TO_SEND = `(s.waitlist_id IS NULL OR (s.attempts < 3 AND (s.status = 'failed'
  OR (s.status = 'sending' AND s.attempted_at < NOW() - INTERVAL '2 minutes' AND s.created_at > NOW() - INTERVAL '23 hours'))))`;

function audience(campaign) {
  if (!Object.hasOwn(AUDIENCE, campaign)) throw new Error('Unknown waitlist email');
  return AUDIENCE[campaign];
}

/**
 * Waitlist rows whose owner already has an account but isn't marked 'joined'
 * (a member who joined the list afterwards). Sign-up rewrites some addresses,
 * such as Gmail ones with dots, so both forms are looked up.
 */
async function memberIds() {
  const { rows } = await pool.query("SELECT id, email FROM waitlist_emails WHERE confirmed_at IS NOT NULL AND status <> 'joined'");
  const forms = rows.map((r) => ({ id: r.id, emails: [String(r.email).toLowerCase(), canonicalEmail(r.email)].filter(Boolean) }));
  const found = await pool.query('SELECT LOWER(email) AS email FROM users WHERE LOWER(email) = ANY($1::text[])', [[...new Set(forms.flatMap((f) => f.emails))]]);
  const members = new Set(found.rows.map((r) => r.email));
  return forms.filter((f) => f.emails.some((e) => members.has(e))).map((f) => f.id);
}

/** { waiting, sent, failed, unsure } for one email. `members` is memberIds(). */
async function counts(campaign, members) {
  const [left, done] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::int AS n FROM waitlist_emails w
         LEFT JOIN waitlist_email_sends s ON s.waitlist_id = w.id AND s.campaign = $1
        WHERE ${audience(campaign)} AND ${STILL_TO_SEND}`, [campaign, members]),
    pool.query('SELECT status, COUNT(*)::int AS n FROM waitlist_email_sends WHERE campaign = $1 GROUP BY status', [campaign]),
  ]);
  const by = Object.fromEntries(done.rows.map((r) => [r.status, r.n]));
  return { waiting: left.rows[0].n, sent: by.sent || 0, failed: by.failed || 0, unsure: by.sending || 0 };
}

/**
 * Claim the next person, longest on the list first, and return their row, or
 * null when nobody is left. Consent is checked in this statement, so somebody
 * who unsubscribes during a send is skipped. `startedAt` keeps one run from
 * trying the same person twice.
 */
async function claimNext(campaign, members, startedAt) {
  const { rows } = await pool.query(
    `WITH next AS (
       SELECT w.id FROM waitlist_emails w
         LEFT JOIN waitlist_email_sends s ON s.waitlist_id = w.id AND s.campaign = $1
        WHERE ${audience(campaign)} AND ${STILL_TO_SEND}
          AND (s.attempted_at IS NULL OR s.attempted_at < $3)
        ORDER BY (s.waitlist_id IS NOT NULL), w.created_at, w.id
        LIMIT 1
     ), claimed AS (
       INSERT INTO waitlist_email_sends (campaign, waitlist_id) SELECT $1, id FROM next
       ON CONFLICT (campaign, waitlist_id) DO UPDATE
         SET status = 'sending', attempts = waitlist_email_sends.attempts + 1, attempted_at = NOW(),
             created_at = CASE WHEN waitlist_email_sends.status = 'failed' THEN NOW() ELSE waitlist_email_sends.created_at END
       RETURNING waitlist_id
     )
     SELECT w.id, w.email, w.name, w.unsubscribe_token FROM waitlist_emails w JOIN claimed c ON c.waitlist_id = w.id`,
    [campaign, members, startedAt]
  );
  return rows[0] || null;
}

async function markSent(campaign, id) {
  await pool.query("UPDATE waitlist_email_sends SET status = 'sent' WHERE campaign = $1 AND waitlist_id = $2", [campaign, id]);
}

/** The provider refused it. `countTry` false when the problem was ours, not this address's. */
async function markFailed(campaign, id, { countTry = true } = {}) {
  await pool.query(
    "UPDATE waitlist_email_sends SET status = 'failed', attempts = attempts - $3 WHERE campaign = $1 AND waitlist_id = $2",
    [campaign, id, countTry ? 0 : 1]
  );
}

async function now() {
  return (await pool.query('SELECT NOW() AS now')).rows[0].now;
}

module.exports = { memberIds, counts, claimNext, markSent, markFailed, now };
