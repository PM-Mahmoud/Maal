'use strict';

// Estate planning will builder (Services → Estate planning, Figma page 31).
// One will per member: the builder's answers as JSON, the will type and where
// it is up to (draft → created → signed). Signed copies live in the Vault and
// are referenced from `signed_copies`.
//
// Additive side table: `users` is protected and is only referenced. The older
// estate_* tables from the retired organiser stay in place, untouched.
module.exports = {
  name: 'estate_wills',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS estate_wills (
        user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        will_type TEXT NOT NULL CHECK (will_type IN ('basic', 'full', 'islamic')),
        data JSONB NOT NULL DEFAULT '{}'::jsonb,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'created', 'signed')),
        created_doc_at TIMESTAMPTZ,
        changed_since_created BOOLEAN NOT NULL DEFAULT FALSE,
        signed_on DATE,
        next_review DATE,
        signed_copies JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  },
};
