'use strict';
// HEL-150/151/152 — Forecast scenarios. One row per saved scenario: the
// wizard answers ("settings") and the life events, both JSONB. Balances are
// never stored here; every projection reads the live wealth records.
// Additive only: references users but does not alter it. NEEDS HUMAN REVIEW.
module.exports = {
  name: 'forecast_scenarios',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS forecast_scenarios (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL DEFAULT 'Scenario 1',
        settings JSONB NOT NULL DEFAULT '{}'::jsonb,
        events JSONB NOT NULL DEFAULT '[]'::jsonb,
        is_primary BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_forecast_scenarios_user ON forecast_scenarios(user_id, updated_at DESC);
    `);
  },
};
