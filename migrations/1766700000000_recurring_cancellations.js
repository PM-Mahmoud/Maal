/**
 * Migration: recurring_cancellations (HEL-191)
 *
 * Spending › Recurring "Mark as cancelled". One row per (user, key), where key
 * is the detected merchant key (or "manual:<id>" for a manual item with no
 * detected merchant). A cancelled item stops counting in upcoming bills; a
 * charge for the same merchant dated after cancelled_on shows a "came back"
 * alert. name/amount/kind/cadence are kept so the item can still be listed
 * after the detector stops reporting it.
 *
 * HUMAN REVIEW REQUIRED before applying to production: purely additive (one
 * new table) with an FK to the protected `users` table (ON DELETE CASCADE).
 * Nothing ALTERs users / linked_accounts / transactions / session.
 */
module.exports = {
  name: 'recurring_cancellations',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS recurring_cancellations (
        user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        key          TEXT NOT NULL CHECK (char_length(key) BETWEEN 1 AND 80),
        name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
        amount       NUMERIC(14,2) CHECK (amount IS NULL OR amount > 0),
        kind         TEXT CHECK (kind IS NULL OR kind IN ('bill', 'subscription', 'income')),
        cadence      TEXT CHECK (cadence IS NULL OR cadence IN ('weekly', 'fortnightly', 'monthly', 'yearly')),
        cancelled_on DATE NOT NULL,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, key)
      );
    `);
  },
};
