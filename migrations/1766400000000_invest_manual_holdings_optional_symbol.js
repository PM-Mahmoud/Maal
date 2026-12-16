'use strict';
// Holdings › Edit holdings: holdings saved by the earlier manual asset forms
// have no listing detail row, and many have no ticker (for example "Share
// portfolio"). Editing one adopts it into invest_manual_holdings, so the
// symbol column must allow NULL for those. Additive side table only: no
// change to investments, users, linked_accounts, transactions or session.
// NEEDS HUMAN REVIEW before merge.
module.exports = {
  name: 'invest_manual_holdings_optional_symbol',
  up: async (client) => {
    await client.query('ALTER TABLE invest_manual_holdings ALTER COLUMN symbol DROP NOT NULL');
  },
};
