/**
 * Migration: bank_account_endings (HEL-75)
 *
 * The last four digits of a connected bank account's number, so the app can
 * tell two accounts apart the way the member's bank does. Until now it showed
 * the end of the provider's internal id. The full number is never saved.
 * Written by db/bankfeed-import.js on each bank refresh.
 *
 * HUMAN REVIEW REQUIRED before applying to production: purely additive (one new
 * empty column on cash_accounts and one on debts). Nothing ALTERs users /
 * linked_accounts / transactions / session.
 */
module.exports = {
  name: 'bank_account_endings',
  up: async (client) => {
    await client.query('ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS account_ending VARCHAR(4)');
    await client.query('ALTER TABLE debts ADD COLUMN IF NOT EXISTS account_ending VARCHAR(4)');
  },
};
