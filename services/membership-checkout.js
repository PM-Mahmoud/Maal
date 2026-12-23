'use strict';
// services/membership-checkout.js — opens Stripe Checkout so that one member
// can only ever end up with one membership:
//
//   - the Stripe customer is created and saved before the first Checkout, so
//     every session a member opens belongs to the same customer, and cancel
//     and account deletion can always find what it pays for;
//   - someone who already has a membership is not sent to pay again;
//   - opening a new Checkout closes the member's older ones, so two tabs
//     can't both be paid.
//
// `stripe` is passed in; test/membership-checkout.test.js uses a fake.

const crypto = require('crypto');
const pool = require('../db/pool');
const { listLiveSubscriptions } = require('./stripe-subscriptions');
const { LIVE_STATUSES, primarySubscription } = require('../lib/subscription-state');

const sha256 = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function savedCustomer(userId) {
  const { rows } = await pool.query('SELECT stripe_customer_id FROM users WHERE id = $1', [userId]);
  return (rows[0] && rows[0].stripe_customer_id) || null;
}

/**
 * The member's Stripe customer id, created and saved if there isn't one.
 * `gone` is a saved id that Stripe no longer has: it is replaced.
 * Two requests at once get the same customer: Stripe repeats the first answer
 * for a repeated key, and only the first save lands.
 */
async function ensureCustomer(stripe, userId, email, gone = null) {
  const saved = await savedCustomer(userId);
  if (saved && saved !== gone) return saved;
  const params = { ...(email ? { email } : {}), metadata: { userId: String(userId) } };
  const customer = await stripe.customers.create(params, { idempotencyKey: `customer-${sha256([params, gone])}` });
  await pool.query(
    'UPDATE users SET stripe_customer_id = $1 WHERE id = $2 AND stripe_customer_id IS NOT DISTINCT FROM $3',
    [customer.id, userId, gone]
  );
  const now = await savedCustomer(userId);
  if (!now) throw new Error('Stripe customer could not be saved');
  return now;
}

/** The subscription that already gives this customer a membership, or null. */
async function currentMembership(stripe, customer) {
  const live = (await listLiveSubscriptions(stripe, customer)).filter((s) => LIVE_STATUSES.includes(s.status));
  return primarySubscription(live);
}

async function expire(stripe, id) {
  try {
    await stripe.checkout.sessions.expire(id);
  } catch (err) {
    // Already paid or expired is fine: the membership check that follows sees
    // a payment. Anything that leaves it open must stop this checkout.
    const session = await stripe.checkout.sessions.retrieve(id);
    if (!session || session.status === 'open') throw err;
  }
}

/** Closes the customer's Checkout sessions older than `mine`. False when `mine` itself is no longer open. */
async function closeOlderSessions(stripe, customer, mine) {
  const { data } = await stripe.checkout.sessions.list({ customer, status: 'open', limit: 100 });
  const created = Number(mine.created || 0);
  const older = data.filter((s) => s.id !== mine.id
    && (Number(s.created || 0) < created || (Number(s.created || 0) === created && s.id < mine.id)));
  for (const s of older) await expire(stripe, s.id);
  return data.some((s) => s.id === mine.id);
}

/** Closes every Checkout session the customer still has open (account deletion). */
async function closeOpenSessions(stripe, customer) {
  const { data } = await stripe.checkout.sessions.list({ customer, status: 'open', limit: 100 });
  for (const s of data) await expire(stripe, s.id);
}

async function openForCustomer(stripe, customer, { buildParams, idempotencyKey }) {
  const existing = await currentMembership(stripe, customer);
  if (existing) return { existing };
  const params = buildParams(customer);
  let session = await stripe.checkout.sessions.create(params, { idempotencyKey: idempotencyKey(params) });
  // Stripe repeats its first answer for a repeated key, even when that session
  // has been closed since (yearly, then monthly, then yearly within a minute).
  if (!(await closeOlderSessions(stripe, customer, session))) {
    session = await stripe.checkout.sessions.create(params, { idempotencyKey: `checkout-${crypto.randomUUID()}` });
    await closeOlderSessions(stripe, customer, session);
  }
  // An older tab may have been paid while this one was opening.
  const paidMeanwhile = await currentMembership(stripe, customer);
  if (paidMeanwhile) {
    await expire(stripe, session.id);
    return { existing: paidMeanwhile };
  }
  return { url: session.url };
}

/** Stripe has no such customer: deleted there, or saved under other keys. */
const isMissingCustomer = (err) => !!err && err.code === 'resource_missing'
  && (err.param === 'customer' || /no such customer/i.test(String(err.message)));

/**
 * { url } to send the member to, or { existing } when they already have a
 * membership. buildParams(customer) returns the Checkout parameters.
 */
async function openCheckout(stripe, { userId, email, buildParams, idempotencyKey }) {
  const customer = await ensureCustomer(stripe, userId, email);
  try {
    return await openForCustomer(stripe, customer, { buildParams, idempotencyKey });
  } catch (err) {
    // Deleted in Stripe, or saved under other keys (sandbox before live).
    if (!isMissingCustomer(err)) throw err;
    const fresh = await ensureCustomer(stripe, userId, email, customer);
    return openForCustomer(stripe, fresh, { buildParams, idempotencyKey });
  }
}

module.exports = { openCheckout, closeOpenSessions, isMissingCustomer };
