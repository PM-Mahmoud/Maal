/**
 * Migration: app_store_memberships
 *
 * Memberships bought inside the iPhone app (lib/app-store.js).
 *   app_store_accounts       one random id per member. The app gives it to
 *                            Apple with the purchase, so what Apple sends back
 *                            can be matched to the member.
 *   app_store_subscriptions  the latest signed state of each Apple
 *                            subscription. No card details: Apple never shares them.
 *
 * HUMAN REVIEW REQUIRED before applying to production. Additive only: two new
 * empty side tables. users is only referenced (rows go with the account), and
 * none of the protected tables (users, linked_accounts, transactions, session)
 * are touched.
 */
module.exports = {
  name: 'app_store_memberships',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS app_store_accounts (
        user_id       BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        account_token UUID NOT NULL UNIQUE,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS app_store_subscriptions (
        original_transaction_id TEXT PRIMARY KEY,
        user_id                 BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        transaction_id          TEXT NOT NULL,
        environment             TEXT NOT NULL CHECK (environment IN ('Production', 'Sandbox')),
        product_id              TEXT NOT NULL,
        price_cents             INTEGER,
        currency                TEXT,
        started_at              TIMESTAMPTZ,
        purchased_at            TIMESTAMPTZ NOT NULL,
        expires_at              TIMESTAMPTZ NOT NULL,
        grace_until             TIMESTAMPTZ,
        revoked_at              TIMESTAMPTZ,
        auto_renews             BOOLEAN,
        renews_product_id       TEXT,
        in_billing_retry        BOOLEAN,
        signed_at               TIMESTAMPTZ NOT NULL,
        updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS app_store_subscriptions_by_user ON app_store_subscriptions (user_id);
    `);
  },
};
