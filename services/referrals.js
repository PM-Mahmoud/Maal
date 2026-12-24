'use strict';
// services/referrals.js — referral flow glue: invites, sign-ups, payments and
// the Stripe renewal reward. Rules live in lib/referrals.js; queries in
// db/referrals.js. Optional attribution and payment rewards are best effort.

const { safeError } = require('../lib/safe-log');
const rules = require('../lib/referrals');
const db = require('../db/referrals');
const { listLiveSubscriptions } = require('./stripe-subscriptions');
const { primarySubscription } = require('../lib/subscription-state');

const RENEWAL_COUPON_ID = 'maal-referral-renewal-' + rules.RENEWAL_DISCOUNT_CENTS;
// Rewards granted before the 15 Dec 2026 pricing used the "$45 off" coupon;
// a refund must still be able to take that one off a subscription.
const OUR_COUPON_IDS = Object.freeze([RENEWAL_COUPON_ID, 'maal-referral-renewal-4500']);

/** A code from the session/URL that may let someone past the waitlist, or null. */
async function validInvite(rawCode, newEmail) {
  const code = rules.normaliseCode(rawCode);
  if (!code) return null;
  const row = await db.findCode(code);
  if (!rules.inviteAllowed(row, row && row.signups)) return null;
  if (newEmail && rules.isSelfReferral(row.referrer_email, newEmail)) return null;
  return row;
}

/** Best-effort attribution for a signup that did not require a referral. */
async function onSignup(req, newUser) {
  const raw = req.session && req.session.referralCode;
  if (!raw || !newUser) return;
  try {
    const row = await validInvite(raw, newUser.email);
    if (row && Number(row.user_id) !== Number(newUser.id)) {
      // False when the code filled up before attribution: the
      // account exists but is not credited to (or counted against) this code.
      await db.recordSignup(row.user_id, newUser.id, row.code);
    }
  } catch (e) {
    console.error('[referrals] onSignup failed:', safeError(e));
  } finally {
    if (req.session) delete req.session.referralCode;
  }
}

async function ensureRenewalCoupon(stripe) {
  try {
    return await stripe.coupons.retrieve(RENEWAL_COUPON_ID);
  } catch (err) {
    if (err && err.statusCode !== 404 && err.code !== 'resource_missing') throw err;
    return stripe.coupons.create({
      id: RENEWAL_COUPON_ID,
      name: 'Referral reward: one month free',
      amount_off: rules.RENEWAL_DISCOUNT_CENTS,
      currency: 'aud',
      duration: 'once',
    });
  }
}

/** Put a pending reward on the user's active subscription (next renewal). */
async function applyPendingReward(userId, stripe, subscriptionId) {
  if (!stripe) return false;
  const reward = await db.pendingReward(userId);
  if (!reward) return false;
  let subId = subscriptionId;
  if (!subId) {
    const pool = require('../db/pool');
    const { rows } = await pool.query('SELECT stripe_customer_id FROM users WHERE id = $1', [userId]);
    const customer = rows[0] && rows[0].stripe_customer_id;
    if (!customer) return false;
    // 'trialing' is a member whose monthly/yearly switch waits for the renewal.
    const live = (await listLiveSubscriptions(stripe, customer)).filter((s) => ['active', 'trialing'].includes(s.status));
    subId = (primarySubscription(live) || {}).id;
  }
  if (!subId) return false; // not subscribed yet — applied when they join
  const coupon = await ensureRenewalCoupon(stripe);
  await stripe.subscriptions.update(subId, { discounts: [{ coupon: coupon.id }] });
  await db.markRewardApplied(reward.id, userId, subId);
  console.log('[referrals] Applied renewal reward');
  return true;
}

/**
 * A user just paid for the first time. Count it for their referrer, grant a
 * reward at every 3 paid referrals, and apply any reward this user is owed
 * to their own new subscription. Idempotent (webhook + success page both call it).
 */
async function onPaid(userId, stripe, subscriptionId) {
  try {
    const referrerId = await db.markPaid(userId);
    if (referrerId) {
      if (await db.grantRewardIfDue(referrerId)) {
        console.log('[referrals] Granted reward');
        await applyPendingReward(referrerId, stripe);
      }
    }
    await applyPendingReward(userId, stripe, subscriptionId);
  } catch (e) {
    console.error('[referrals] onPaid failed:', safeError(e));
  }
}

/** A renewal (monthly or yearly) was paid: an applied reward has now been used. */
async function onRenewalPaid(userId) {
  try { await db.markAppliedRewardUsed(userId); }
  catch (e) { console.error('[referrals] onRenewalPaid failed:', safeError(e)); }
}

/** Take our renewal coupon off a subscription, leaving any other discounts alone. */
async function removeRenewalDiscount(stripe, subscriptionId) {
  const sub = await stripe.subscriptions.retrieve(subscriptionId, { expand: ['discounts'] });
  const keep = (sub.discounts || [])
    .filter((d) => {
      if (!d || typeof d !== 'object') return false;
      // Newer Stripe API versions nest the coupon under `source`; older ones
      // put it on the discount itself. It may be an id or an expanded object.
      const coupon = d.source?.coupon ?? d.coupon;
      const couponId = typeof coupon === 'string' ? coupon : coupon?.id;
      return !OUR_COUPON_IDS.includes(couponId);
    })
    .map((d) => ({ discount: d.id }));
  await stripe.subscriptions.update(subscriptionId, { discounts: keep.length ? keep : '' });
}

/**
 * A referred user's payment was refunded: it stops counting, and if that drops
 * the referrer below the threshold for a reward they already hold (and haven't
 * yet used on a renewal), withdraw it, including its Stripe discount.
 */
async function onRefund(userId, stripe) {
  try {
    const referrerId = await db.markRefunded(userId);
    if (!referrerId) return;
    const revoked = await db.revokeExcessReward(referrerId, async (reward) => {
      if (reward.status === 'applied' && reward.stripe_subscription_id) {
        if (!stripe) throw new Error('Stripe unavailable; cannot remove an applied reward');
        await removeRenewalDiscount(stripe, reward.stripe_subscription_id);
      }
    });
    if (revoked) console.log('[referrals] Revoked reward after refund');
  } catch (e) { console.error('[referrals] onRefund failed:', safeError(e)); }
}

/** What the "Invite friends" card shows. */
async function summaryFor(userId, baseUrl) {
  const [code, s] = await Promise.all([db.getOrCreateCode(userId), db.stats(userId)]);
  const p = rules.progress(s.paid, s.rewards);
  return {
    code,
    link: (baseUrl || '').replace(/\/+$/, '') + '/r/' + code,
    signedUp: s.signed_up,
    paid: p.paid,
    towardsNext: p.towardsNext,
    needed: p.needed,
    rewardStatus: s.open_reward || null, // 'pending' | 'applied' | null
  };
}

module.exports = { validInvite, onSignup, onPaid, onRenewalPaid, onRefund, applyPendingReward, summaryFor, RENEWAL_COUPON_ID };
