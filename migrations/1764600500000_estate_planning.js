'use strict';
// Estate planning (redesign session 4, HEL-160 to HEL-168). Additive only: new tables that
// reference users and vault_files; no existing table is altered. NEEDS HUMAN REVIEW.
//
// estate_plans              one row per user: plan tier, basic info, wishes, document timestamps
// estate_people             executors, backups, guardians, beneficiaries (+ share in basis points)
// estate_asset_selections   which of the user's assets the plan covers
// estate_documents          generated draft will / signing guide and the signed copy (bytes in Vault)
// estate_consents           explicit consent to send the draft to our will provider
// estate_submissions        provider hand-off: reference, current status, last note
// estate_submission_events  status history for each submission
module.exports = {
  name: 'estate_planning',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS estate_plans (
        user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        plan_tier TEXT NOT NULL DEFAULT 'basic' CHECK (plan_tier IN ('basic', 'full', 'trust')),
        legal_name TEXT,
        preferred_name TEXT,
        phone TEXT,
        date_of_birth DATE,
        relationship_status TEXT CHECK (relationship_status IN ('single', 'married', 'de_facto')),
        state TEXT CHECK (state IN ('ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA')),
        distribution_mode TEXT NOT NULL DEFAULT 'equal' CHECK (distribution_mode IN ('equal', 'custom')),
        trust_age INTEGER NOT NULL DEFAULT 25 CHECK (trust_age BETWEEN 18 AND 30),
        assets_confirmed_at TIMESTAMPTZ,
        instructions_wanted BOOLEAN,
        funeral_wishes TEXT,
        other_wishes TEXT,
        documents_generated_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS estate_people (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        is_executor BOOLEAN NOT NULL DEFAULT FALSE,
        is_backup_executor BOOLEAN NOT NULL DEFAULT FALSE,
        is_guardian BOOLEAN NOT NULL DEFAULT FALSE,
        is_beneficiary BOOLEAN NOT NULL DEFAULT FALSE,
        share_bps INTEGER CHECK (share_bps IS NULL OR share_bps BETWEEN 1 AND 10000),
        position INTEGER NOT NULL DEFAULT 0,
        email TEXT,
        phone TEXT,
        relationship TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_estate_people_user_name ON estate_people (user_id, lower(name));

      CREATE TABLE IF NOT EXISTS estate_asset_selections (
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        asset_key TEXT NOT NULL,
        included BOOLEAN NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, asset_key)
      );

      CREATE TABLE IF NOT EXISTS estate_documents (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        doc_key TEXT NOT NULL CHECK (doc_key IN ('draft_will', 'signing_guide', 'signed_will')),
        vault_file_id BIGINT REFERENCES vault_files(id) ON DELETE SET NULL,
        signed_on DATE,
        witnessed BOOLEAN,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, doc_key)
      );

      CREATE TABLE IF NOT EXISTS estate_consents (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        consent_version TEXT NOT NULL,
        items JSONB NOT NULL,
        consented_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_estate_consents_user ON estate_consents (user_id, consented_at DESC);

      CREATE TABLE IF NOT EXISTS estate_submissions (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        consent_id BIGINT NOT NULL REFERENCES estate_consents(id),
        reference_id TEXT NOT NULL UNIQUE,
        sandbox BOOLEAN NOT NULL DEFAULT FALSE,
        status TEXT NOT NULL CHECK (status IN ('submitted', 'in_review', 'changes_requested', 'ready_to_sign', 'signed')),
        note TEXT,
        submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        status_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_estate_submissions_user ON estate_submissions (user_id, submitted_at DESC);

      CREATE TABLE IF NOT EXISTS estate_submission_events (
        id BIGSERIAL PRIMARY KEY,
        submission_id BIGINT NOT NULL REFERENCES estate_submissions(id) ON DELETE CASCADE,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('submit', 'poll', 'webhook', 'sandbox', 'user')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_estate_submission_events_sub ON estate_submission_events (submission_id, created_at);
    `);
  },
};
