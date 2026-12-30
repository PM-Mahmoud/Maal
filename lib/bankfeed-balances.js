'use strict';

// Pure rules that turn one mapped bank-feed account (lib/bankfeed-mapping-core.js)
// into the row net worth and the score read: cash_accounts, debts,
// super_accounts or investments. No I/O. Works for any provider.

// Balances are stored as whole dollars (BIGINT), like every other account.
function dollars(value) {
  const rounded = Math.round(Number(value) || 0);
  return rounded === 0 ? 0 : rounded; // no -0
}

/**
 * { table, row } for an account that counts, or null for one the provider
 * reports as closed or disconnected. `row` holds only what the bank decides;
 * the member's own fields (owner, interest rate, minimum payment) are not in it.
 */
function assetRow(account) {
  if (!account || !account.account_reference || account.status !== 'active') return null;
  const currency = account.currency || 'AUD';
  // Net worth adds dollars without converting, so an account in another
  // currency starts hidden from it. The member can still show it.
  const include = currency === 'AUD';
  const base = { account_reference: account.account_reference, include_in_net_worth: include };
  const { label, institution_name: institution } = account;
  const ending = { account_ending: account.account_ending ?? null };
  switch (account.account_type) {
    case 'liability':
      // Banks report what is owed as a negative balance and we store it as a
      // positive amount. A card or loan in credit owes nothing.
      return { table: 'debts', row: { ...base, ...ending, label, institution, kind: account.account_kind || 'other', balance: Math.max(0, dollars(-account.balance)) } };
    case 'super':
      return { table: 'super_accounts', row: { ...base, label, fund_name: institution, balance: dollars(account.balance) } };
    case 'brokerage':
      return { table: 'investments', row: { ...base, name: label, kind: 'other', currency, value: dollars(account.balance) } };
    default:
      // An overdrawn everyday account keeps its minus sign.
      return { table: 'cash_accounts', row: { ...base, ...ending, label, institution, account_type: account.account_kind || 'transaction', currency, balance: dollars(account.balance) } };
  }
}

module.exports = { assetRow };
