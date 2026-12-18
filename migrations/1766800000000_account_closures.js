'use strict';
// HEL-193: "Mark as closed and keep history". One row per closed account. The
// account row itself stays (with its past balances, snapshots and
// transactions); closing only takes it out of net worth from the day after
// the close date. Keyed like account_preferences: the provider reference for
// a provider-mirrored row (its id changes on each import), otherwise the Home
// account id '<kind>:<id>' (for example 'cash:7'). include_before keeps the "Show in net worth" choice so
// Reopen can put it back.
// Additive side table only: references users but does not alter users,
// linked_accounts, transactions or session. NEEDS HUMAN REVIEW before merge.
module.exports = {
  name: 'account_closures',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS account_closures (
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        account_key TEXT NOT NULL,
        account_table TEXT NOT NULL,
        account_id BIGINT NOT NULL,
        closed_on DATE NOT NULL,
        include_before BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, account_key)
      )
    `);
  },
};
