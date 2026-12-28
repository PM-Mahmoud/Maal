'use strict';

// Goals page (Figma page 25, Stage 3 rebuild).
// HUMAN REVIEW: additive only on the per-user `goals` table (not a protected
// table). Adds who a goal belongs to, its monthly amount from the Budget
// savings target (Monthly plan), "Show in Forecast", archive / reached state
// and a reference for the two new sources: one account ("cash:<id>" or
// "debt:<id>") or one spending category (its name). The source_type CHECK is
// widened to allow 'account' and 'category'; every old value stays valid, so
// older code keeps reading these rows.
module.exports = {
  name: 'goals_plan',
  up: async (client) => {
    await client.query(`
      ALTER TABLE goals ADD COLUMN IF NOT EXISTS owner            TEXT NOT NULL DEFAULT 'me';
      ALTER TABLE goals ADD COLUMN IF NOT EXISTS monthly_amount   NUMERIC;
      ALTER TABLE goals ADD COLUMN IF NOT EXISTS show_in_forecast BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE goals ADD COLUMN IF NOT EXISTS archived_at      TIMESTAMPTZ;
      ALTER TABLE goals ADD COLUMN IF NOT EXISTS reached_at       TIMESTAMPTZ;
      ALTER TABLE goals ADD COLUMN IF NOT EXISTS source_ref       TEXT;

      ALTER TABLE goals DROP CONSTRAINT IF EXISTS goals_source_type_check;
      ALTER TABLE goals ADD CONSTRAINT goals_source_type_check
        CHECK (source_type IN ('manual','net_worth','cash','super','investments','debts','account','category'));
      ALTER TABLE goals DROP CONSTRAINT IF EXISTS goals_owner_check;
      ALTER TABLE goals ADD CONSTRAINT goals_owner_check CHECK (owner IN ('me','partner','shared'));
    `);
  },
};
