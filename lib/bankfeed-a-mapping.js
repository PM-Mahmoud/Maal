'use strict';

// Bank feed A payload mapping, checked against real sandbox responses on
// 24 Dec 2026. Amounts are signed strings: money in is positive, money out is
// negative, and what is owed on a loan is a negative balance. Missing fields are
// left out, not null. Balances carry no time of their own.

const { createMapping } = require('./bankfeed-mapping-core');
const { mapScheduledPayment, mapDirectDebit } = require('./bankfeed-payment-plans');

const base = createMapping('bankfeed-a', {
  accountId: ['account_id', 'accountId', 'id'],
  accountName: ['display_name', 'nickname', 'name', 'displayName'],
  institution: ['institution_name', 'institutionName', 'institution'],
  maskedNumber: ['masked_number'],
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
  // Some pending transactions only have a value date.
  date: ['posting_date_time', 'execution_date_time', 'value_date_time'],
  description: ['description', 'reference'],
  merchant: ['merchant_name', 'merchantName', 'merchant'],
  category: ['secondary_category', 'primary_category'],
  status: ['status'],
});

// The category sits in its own object: { primary_category, secondary_category, confidence_level }.
function mapTransaction(transaction, fallbackAccountId) {
  const category = transaction?.category;
  return base.mapTransaction(category && typeof category === 'object' ? { ...transaction, ...category } : transaction, fallbackAccountId);
}

/** { scheduled, direct_debit } as stored rows; a list that couldn't be read stays null. */
function mapPaymentPlans(plans) {
  const rows = (list, map) => (list ? list.map((row) => map(row, base.accountReference)).filter(Boolean) : null);
  return { scheduled: rows(plans?.scheduled, mapScheduledPayment), direct_debit: rows(plans?.direct_debit, mapDirectDebit) };
}

module.exports = { ...base, mapTransaction, mapPaymentPlans };
