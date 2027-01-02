'use strict';
// services/transaction-facts.js — what the app works out about a transaction:
// its merchant, the move or refund it belongs to, and its automatic category.
// Pure; db/transaction-facts.js stores the answers.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { detectTransactionRelationships } = require('./transaction-relationships');
const { normaliseMerchantIdentity } = require('./transaction-rules');
const { autoCategorize } = require('../lib/transaction-categories');
const { debtKind } = require('../shared/debt-kind.cjs');

// The files that decide a fact. Editing one changes FACT_RULES, and every
// member's facts are worked out again, so nobody has to remember to ask for it.
const RULE_FILES = ['services/transaction-facts.js', 'services/transaction-relationships.js',
  'services/transaction-rules.js', 'db/transaction-facts.js', 'lib/transaction-categories.js', 'shared/debt-kind.cjs'];
const FACT_RULES = RULE_FILES.reduce(
  (hash, file) => hash.update(fs.readFileSync(path.join(__dirname, '..', file))), crypto.createHash('sha256')
).digest('hex').slice(0, 16);

const LOAN_KINDS = new Set(['mortgage', 'loans', 'hecs']);

/**
 * The facts of each row, in the order given. A row with `settled` was matched
 * with another row before the first one that changed: it keeps its facts and
 * can't be matched again, so it is left out.
 */
function transactionFacts(rows) {
  const open = rows.filter((row) => !row.settled);
  // A card is a debt too, but what it is paid is not a loan repayment.
  const relationships = detectTransactionRelationships(open.map((row) => ({
    ...row, on_loan: row.on_debt && LOAN_KINDS.has(debtKind({ kind: row.debt_kind, label: row.debt_label })),
  })));
  const related = new Map();
  for (const { type, confidence, transaction_ids: ids, loan_payment_id: loanPayment } of relationships) {
    for (const id of ids) {
      related.set(id, { relationship: type, confidence, pair_id: ids.find((other) => other !== id) ?? null,
        loan_payment: loanPayment === id });
    }
  }
  return open.map((row) => {
    const found = related.get(row.id) || { relationship: null, confidence: null, pair_id: null, loan_payment: false };
    const auto = autoCategorize(row.description, row.amount, found.relationship);
    return { transaction_id: row.id, inputs: row.inputs, merchant_key: normaliseMerchantIdentity(row.description),
      ...found, auto_group: auto?.group ?? null, auto_category: auto?.category ?? null };
  });
}

module.exports = { FACT_RULES, transactionFacts };
