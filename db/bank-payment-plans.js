'use strict';
// db/bank-payment-plans.js — scheduled payments and direct debits read from the
// member's banks (migration 1767800000000). Written by db/bankfeed-import.js.

const pool = require('./pool');

/** The member's rows, each with the name of the account it leaves from, and what a cash account holds. */
async function listPaymentPlans(userId) {
  const { rows } = await pool.query(
    `SELECT plan.id, plan.kind, plan.name, plan.amount, plan.currency, plan.next_date::text AS next_date,
            plan.last_date::text AS last_date, plan.final_date::text AS final_date, plan.frequency, plan.skip_next,
            COALESCE(cash.label, debt.label) AS account_label, cash.id AS cash_id,
            cash.balance AS account_balance, COALESCE(cash.currency, 'AUD') AS account_currency
       FROM bank_payment_plans plan
       LEFT JOIN cash_accounts cash ON cash.user_id = plan.user_id AND cash.account_reference = plan.account_reference
       LEFT JOIN debts debt ON debt.user_id = plan.user_id AND debt.account_reference = plan.account_reference
      WHERE plan.user_id = $1`,
    [userId]
  );
  return rows;
}

module.exports = { listPaymentPlans };
