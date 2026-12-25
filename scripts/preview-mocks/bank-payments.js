'use strict';
// Scheduled payments and direct debits on Spending › Recurring. Sample rows go
// through the real mapping. Only shown with ?payments=bank on the page address.
const { mapPaymentPlans } = require('../../lib/bankfeed-a-mapping');
const { presentPlans } = require('../../lib/bankfeed-payment-plans');

const DAY = 86400000;
const on = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

module.exports = function registerBankPaymentMocks(app) {
  app.get('/api/v1/transactions/bank-payments', (req, res) => {
    let asked = null;
    if (req.headers.referer) { try { asked = new URL(req.headers.referer).searchParams.get('payments'); } catch { /* no page */ } }
    if (asked === 'error') return res.status(500).json({ error: 'preview' });
    if (asked !== 'bank') return res.json({ scheduled: [], direct_debits: [] });
    const pay = (nickname, amount, interval, next, extra = {}) => ({
      nickname, status: 'ACTIVE', from: { account_id: 'a1' },
      payment_set: [{ to: { to_u_type: 'domestic', nickname }, ...(amount ? { amount } : { is_amount_calculated: true }) }],
      recurrence: interval ? { next_payment_date: on(next), interval_schedule: { intervals: [{ interval }], ...extra } } : { next_payment_date: on(next), once_off: { payment_date: on(next) } },
    });
    const debit = (description, last_debit_amount, ago) => ({ account_id: 'a1', authorised_entity: { description }, last_debit_amount, last_debit_date_time: ago === null ? undefined : `${on(-ago)}T02:00:00Z` });
    const plans = mapPaymentPlans({
      scheduled: [
        pay('Rent to Ray White', '1950.00', 'P1M', 9), pay('Holiday savings', '250.00', 'P2W', 4), pay('Council rates', '412.30', 'P3M', 40, { final_payment_date: on(300) }),
        pay('Credit card, full balance', null, 'P1M', 17), pay('Deposit for the new kitchen with Harbour Cabinets and Stone', '3200.00', null, 21),
      ],
      direct_debit: [
        debit('NIB Health Funds', '142.30', 6), debit('AGL Energy', '132.55', 12), debit('Anytime Fitness', '21.95', 3), debit('Telstra', '65.00', 15),
        debit('Budget Direct Insurance', '88.10', 27), debit('PayPal Australia', null, null), debit('Afterpay', '45.00', 200),
      ],
    });
    const rows = [...plans.scheduled, ...plans.direct_debit].map((row, id) => ({ ...row, id, account_label: 'Smart Access', cash_id: 1, account_balance: '2046.10', account_currency: 'AUD' }));
    res.json(presentPlans(rows, on(0)));
  });
};
