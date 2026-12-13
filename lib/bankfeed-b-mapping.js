'use strict';

// Bank feed B payload mapping. No public API reference was available, so these
// aliases assume Consumer Data Right style payloads (camelCase or snake_case).
// TODO(sandbox): confirm every field name, the amount sign convention, and
// whether merchant/category enrichment is present at all.

const { createMapping } = require('./bankfeed-mapping-core');

module.exports = createMapping('bankfeed-b', {
  accountId: ['accountId', 'account_id', 'id'],
  accountName: ['displayName', 'display_name', 'nickname', 'name'],
  institution: ['institutionName', 'institution_name', 'brandName', 'institution'],
  accountStatus: ['openStatus', 'open_status', 'status'],
  accountUpdatedAt: ['updatedAt', 'updated_at'],
  currency: ['currency'],
  balanceAmount: ['currentBalance', 'current_balance', 'balance', 'amount'],
  balanceAvailable: ['availableBalance', 'available_balance'],
  balanceAsOf: ['asAt', 'as_at', 'updatedAt', 'updated_at'],
  transactionId: ['transactionId', 'transaction_id', 'id'],
  transactionAccountId: ['accountId', 'account_id'],
  amount: ['amount'],
  direction: ['direction'],
  date: ['postingDateTime', 'posting_date_time', 'executionDateTime', 'execution_date_time', 'valueDateTime', 'date'],
  description: ['description', 'reference'],
  merchant: ['merchantName', 'merchant_name', 'merchant'],
  category: ['category', 'merchantCategoryCode', 'merchant_category_code'],
  status: ['status'],
});

// Scoring product mapping. TODO(sandbox): confirm response shape.
module.exports.mapScore = function mapScore(json) {
  const raw = (json && typeof json === 'object' && (json.data && typeof json.data === 'object' ? json.data : json)) || {};
  const score = Number(raw.score ?? raw.value);
  if (!Number.isFinite(score)) throw new Error('bankfeed-b returned an unexpected shape on score');
  return {
    score,
    band: raw.band || raw.grade || raw.rating || null,
    as_of: raw.asAt || raw.as_at || raw.generatedAt || raw.generated_at || null,
  };
};
