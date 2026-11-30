'use strict';
// Redesign session 3, Equity (HEL-153..156): employee share scheme companies
// and grants. Additive only: new tables that reference users(id); users,
// linked_accounts, transactions and session are not altered.
// NEEDS HUMAN REVIEW before merge.
module.exports = {
  name: 'equity_companies_grants',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS equity_companies (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
        company_type TEXT NOT NULL CHECK (company_type IN ('listed', 'private')),
        market_value NUMERIC(18, 4) NOT NULL CHECK (market_value > 0),
        latest_share_price NUMERIC(18, 4) NOT NULL CHECK (latest_share_price > 0),
        employment_status TEXT NOT NULL DEFAULT 'employed' CHECK (employment_status IN ('employed', 'left')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query('CREATE INDEX IF NOT EXISTS equity_companies_user_idx ON equity_companies (user_id)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS equity_grants (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        company_id BIGINT NOT NULL REFERENCES equity_companies(id) ON DELETE CASCADE,
        grant_type TEXT NOT NULL CHECK (grant_type IN ('option', 'right', 'share')),
        grant_ref TEXT NOT NULL CHECK (char_length(grant_ref) BETWEEN 1 AND 40),
        quantity BIGINT NOT NULL CHECK (quantity > 0),
        grant_date DATE NOT NULL,
        exercise_price NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (exercise_price >= 0),
        exercised BIGINT NOT NULL DEFAULT 0 CHECK (exercised >= 0),
        tax_treatment TEXT NOT NULL DEFAULT 'deferred' CHECK (tax_treatment IN ('deferred', 'upfront', 'startup')),
        has_schedule BOOLEAN NOT NULL DEFAULT FALSE,
        vesting_start DATE,
        vesting_months INTEGER CHECK (vesting_months BETWEEN 1 AND 180),
        cliff_months INTEGER CHECK (cliff_months >= 0),
        vesting_frequency TEXT CHECK (vesting_frequency IN ('monthly', 'quarterly', 'yearly')),
        show_in_net_worth BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query('CREATE INDEX IF NOT EXISTS equity_grants_user_company_idx ON equity_grants (user_id, company_id)');
  },
};
