'use strict';
// Advisor training pairs: fact-checked answers from members who opted in to
// AI improvement, de-identified before they are stored (lib/training-pairs.js,
// services/training-pairs.js). user_id is kept only so an opt-out, a data
// reset or account deletion removes the member's pairs; the export never
// includes it. review_status: a person approves pairs before export.
// Additive side table only: references users but does not alter users,
// linked_accounts, transactions or session. NEEDS HUMAN REVIEW before merge.
module.exports = {
  name: 'advisor_training_pairs',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS advisor_training_pairs (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        question TEXT NOT NULL CHECK (char_length(question) <= 4000),
        context JSONB NOT NULL DEFAULT '[]'::jsonb,
        answer TEXT NOT NULL CHECK (char_length(answer) <= 8000),
        drafter TEXT NOT NULL,
        checker TEXT,
        consent_policy_version TEXT NOT NULL,
        review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','approved','rejected')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_advisor_training_pairs_user ON advisor_training_pairs (user_id);
      CREATE INDEX IF NOT EXISTS idx_advisor_training_pairs_review ON advisor_training_pairs (review_status, created_at);
    `);
  },
};
