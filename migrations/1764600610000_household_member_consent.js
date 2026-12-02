'use strict';

// HEL-184: household membership needs the invitee's acceptance.
// Additive only. Existing household_members rows are backfilled as 'active'
// (they keep working); the column default then becomes 'pending', so any row
// inserted without going through acceptance grants no access.
// Invites live in household_invites, keyed by the email the inviter typed,
// mirroring access_grants (the invitee may not have an account yet).
module.exports = {
  name: 'household_member_consent',
  up: async (client) => {
    await client.query(`
      ALTER TABLE household_members
        ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
      ALTER TABLE household_members
        ALTER COLUMN status SET DEFAULT 'pending';

      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'household_members_status_check'
        ) THEN
          ALTER TABLE household_members
            ADD CONSTRAINT household_members_status_check CHECK (status IN ('pending','active'));
        END IF;
      END $$;

      CREATE TABLE IF NOT EXISTS household_invites (
        id BIGSERIAL PRIMARY KEY,
        household_id BIGINT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
        invitee_email TEXT NOT NULL,
        invitee_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
        invited_by BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        ownership NUMERIC(5,2) NOT NULL DEFAULT 100 CHECK (ownership >= 0 AND ownership <= 100),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','revoked')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        responded_at TIMESTAMPTZ
      );
      CREATE UNIQUE INDEX IF NOT EXISTS household_invites_one_pending
        ON household_invites(household_id, invitee_email) WHERE status = 'pending';
      CREATE INDEX IF NOT EXISTS household_invites_email_pending
        ON household_invites(invitee_email) WHERE status = 'pending';
    `);
  },
};
