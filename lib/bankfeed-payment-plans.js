'use strict';

// Pure rules for what a bank says is set up to leave an account: payments the
// member scheduled in their banking app, and companies allowed to direct debit
// them. Turns raw rows (Consumer Data Standards field names in snake case) into
// bank_payment_plans rows, and those into what the Recurring page shows. No I/O.

const { pick, toMoney, toSydneyDate, textOf } = require('./bankfeed-shared');

const NAME_MAX = 120;

// ISO 8601 durations the standard uses for a repeating payment.
const FREQUENCIES = Object.freeze({
  P7D: 'weekly', P1W: 'weekly',
  P14D: 'fortnightly', P2W: 'fortnightly',
  P1M: 'monthly',
  P3M: 'quarterly',
  P6M: 'half_yearly',
  P1Y: 'yearly', P12M: 'yearly',
});

// The most the amount column holds.
const MAX_AMOUNT = 999_999_999_999;

/** A display name without long numbers, which can be account, card or biller numbers. */
function cleanName(value) {
  const text = textOf(value).slice(0, 500).replace(/[\p{Cc}\p{Cs}\s]+/gu, ' ');
  const safe = text.replace(/\d(?:[^\p{L}\p{N}]{0,3}\d){5,}/gu, '').replace(/ +/g, ' ').trim();
  return [...safe].slice(0, NAME_MAX).join('').trim(); // by character, so an emoji is never cut in half
}

/** The amount as positive dollars, or null when the bank gives none we can use. */
function amountOf(value) {
  if (value === undefined || value === null || value === '') return null;
  const amount = Math.abs(toMoney(value));
  return amount > 0 && amount <= MAX_AMOUNT ? amount : null;
}

/** The Sydney day, or null for one that isn't on the calendar. */
function dayOf(value) {
  const day = toSydneyDate(value);
  if (!day) return null;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day) ? day : null;
}

function payeeName(to) {
  if (!to) return '';
  return cleanName(to.nickname) || cleanName(to.biller?.biller_name) || cleanName(to.domestic?.account?.account_name)
    || cleanName(to.domestic?.pay_id?.name) || cleanName(to.digital_wallet?.name)
    || cleanName(to.international?.beneficiary_details?.name);
}

function frequencyOf(recurrence) {
  if (recurrence?.once_off) return 'once';
  const intervals = recurrence?.interval_schedule?.intervals || [];
  // More than one interval means several days a month, say, which no single word describes.
  const interval = recurrence?.last_week_day?.interval || (intervals.length === 1 ? intervals[0]?.interval : null);
  return FREQUENCIES[String(interval || '').toUpperCase()] || 'other';
}

/** One scheduled payment as a row, or null when it isn't active or has no account. */
function mapScheduledPayment(payment, accountReference) {
  const status = String(payment?.status || '').toUpperCase();
  const account = accountReference(payment?.from?.account_id);
  if (!account || (status && status !== 'ACTIVE' && status !== 'SKIP')) return null;
  const set = (Array.isArray(payment.payment_set) ? payment.payment_set : []).filter(Boolean);
  const amounts = set.map((part) => (part.is_amount_calculated === true ? null : amountOf(part.amount)));
  const currencies = [...new Set(set.map((part) => String(part.currency || 'AUD').toUpperCase()))];
  // One figure only when every part has one and they are in the same currency.
  const known = amounts.length > 0 && amounts.every(Boolean) && currencies.length === 1;
  const recurrence = payment.recurrence || {};
  const limits = recurrence.interval_schedule || recurrence.last_week_day || {};
  return {
    kind: 'scheduled',
    account_reference: account,
    name: cleanName(payment.nickname) || payeeName(set[0]?.to) || cleanName(payment.payee_reference) || 'Scheduled payment',
    amount: known ? amountOf(amounts.reduce((sum, amount) => sum + amount, 0)) : null,
    currency: (currencies.length === 1 ? currencies[0] : 'AUD').slice(0, 3),
    next_date: dayOf(recurrence.next_payment_date || recurrence.once_off?.payment_date),
    last_date: null,
    final_date: dayOf(limits.final_payment_date),
    frequency: frequencyOf(recurrence),
    skip_next: status === 'SKIP',
  };
}

/** One direct debit authority as a row, or null without a company or account. */
function mapDirectDebit(debit, accountReference) {
  const entity = debit?.authorised_entity || {};
  const name = cleanName(entity.description) || cleanName(entity.financial_institution);
  const account = accountReference(debit?.account_id);
  if (!account || !name) return null;
  return {
    kind: 'direct_debit',
    account_reference: account,
    name,
    amount: amountOf(debit.last_debit_amount),
    currency: 'AUD',
    next_date: null,
    last_date: dayOf(pick(debit, ['last_debit_date_time'])),
    final_date: null,
    frequency: '',
    skip_next: false,
  };
}

/**
 * Stored rows as the Recurring page shows them, for the Sydney day `today`:
 * scheduled payments soonest first, direct debits by most recent. A payment
 * that has finished is left out, and a date that has passed is not shown as
 * the next one (the next import brings the new date).
 */
function presentPlans(rows, today) {
  const day = (value) => (value ? String(value).slice(0, 10) : null);
  const base = (row) => ({
    id: String(row.id), name: row.name, account: row.account_label || null, currency: row.currency,
    amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
  });
  const scheduled = rows.filter((row) => row.kind === 'scheduled').map((row) => {
    const next = day(row.next_date);
    return { ...base(row), frequency: row.frequency, next_date: next && next >= today ? next : null, final_date: day(row.final_date), skip_next: Boolean(row.skip_next), passed: Boolean(next && next < today) };
  }).filter((row) => !(row.final_date && row.final_date < today) && !(row.frequency === 'once' && row.passed))
    .map(({ passed, ...row }) => row)
    .sort((a, b) => (a.next_date || '9999').localeCompare(b.next_date || '9999') || a.name.localeCompare(b.name));
  const directDebits = rows.filter((row) => row.kind === 'direct_debit')
    .map((row) => ({ ...base(row), last_date: day(row.last_date) }))
    .sort((a, b) => (b.last_date || '').localeCompare(a.last_date || '') || a.name.localeCompare(b.name));
  return { scheduled, direct_debits: directDebits, shortfalls: shortfalls(rows, today) };
}

/** The days a scheduled payment leaves the account, from its next date to `until`. */
function datesUntil(row, until) {
  const first = String(row.next_date).slice(0, 10);
  const last = row.final_date && String(row.final_date).slice(0, 10) < until ? String(row.final_date).slice(0, 10) : until;
  const [year, month, dayOfMonth] = first.split('-').map(Number);
  const step = { weekly: 7, fortnightly: 14 }[row.frequency];
  const dates = [];
  for (let n = 0; ; n++) {
    const date = step ? new Date(Date.UTC(year, month - 1, dayOfMonth + n * step))
      // The same day each month, or the month's last day when it is shorter.
      : new Date(Date.UTC(year, month - 1 + n, Math.min(dayOfMonth, new Date(Date.UTC(year, month + n, 0)).getUTCDate())));
    const iso = date.toISOString().slice(0, 10);
    if (iso > last) break;
    if (!(n === 0 && row.skip_next)) dates.push(iso);
    if (!step && row.frequency !== 'monthly') break;
  }
  return dates;
}

/**
 * Cash accounts holding less than the scheduled payments due from them in the
 * next 31 days: [{ id, account, balance, due, by }], `by` being the day the
 * money runs out. Repeats inside the 31 days count, in Australian dollars. Money
 * that arrives before then isn't known, so the page says to check, not that it
 * will fail.
 */
function shortfalls(rows, today) {
  const until = new Date(Date.parse(`${today}T00:00:00Z`) + 31 * 86400000).toISOString().slice(0, 10);
  const accounts = new Map();
  for (const row of rows) {
    const date = row.next_date ? String(row.next_date).slice(0, 10) : null;
    const amount = Math.round(Number(row.amount) * 100);
    if (row.kind !== 'scheduled' || !row.cash_id || row.account_balance === null || !(amount > 0)
      || row.currency !== 'AUD' || row.account_currency !== 'AUD' || !date || date < today) continue;
    const id = String(row.cash_id);
    if (!accounts.has(id)) accounts.set(id, { id, account: row.account_label || null, balance: Math.round(Number(row.account_balance) * 100), due: [] });
    for (const day of datesUntil(row, until)) accounts.get(id).due.push({ date: day, amount });
  }
  return [...accounts.values()].flatMap(({ due, balance, ...account }) => {
    due.sort((a, b) => a.date.localeCompare(b.date));
    const total = due.reduce((sum, p) => sum + p.amount, 0);
    if (!due.length || total <= balance) return [];
    let left = balance;
    const by = due.find((p) => (left -= p.amount) < 0).date;
    // Everything due by that day, so the figure and the date belong together.
    const dueBy = due.filter((p) => p.date <= by).reduce((sum, p) => sum + p.amount, 0);
    return [{ ...account, balance: balance / 100, due: dueBy / 100, by }];
  });
}

module.exports = { mapScheduledPayment, mapDirectDebit, presentPlans };
