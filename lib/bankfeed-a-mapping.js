'use strict';

// Bank feed A payload mapping. Field aliases cover the documented endpoints,
// but the object schemas were not published in full.
// TODO(sandbox): confirm account/balance/transaction field names, the amount
// sign convention and any direction field against real sandbox responses.

const { createMapping } = require('./bankfeed-mapping-core');

module.exports = createMapping('bankfeed-a', {
  accountId: ['account_id', 'accountId', 'id'],
  accountName: ['display_name', 'nickname', 'name', 'displayName'],
  institution: ['institution_name', 'institutionName', 'institution'],
  accountStatus: ['open_status', 'status'],
  accountUpdatedAt: ['updated_at', 'last_updated'],
  currency: ['currency', 'currency_code'],
  balanceAmount: ['current_balance', 'currentBalance', 'balance', 'amount'],
  balanceAvailable: ['available_balance', 'availableBalance'],
  balanceAsOf: ['as_of', 'updated_at', 'last_updated', 'fetched_at'],
  transactionId: ['transaction_id', 'id', 'transactionId'],
  transactionAccountId: ['account_id', 'accountId'],
  amount: ['amount'],
  direction: ['direction'],
  date: ['posted_datetime', 'posting_date_time', 'postingDateTime', 'execution_datetime', 'execution_date_time', 'date'],
  description: ['description', 'reference'],
  merchant: ['merchant_name', 'merchantName', 'merchant'],
  category: ['secondary_category', 'primary_category', 'category'],
  status: ['status'],
});
