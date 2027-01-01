// routes/billing.js
// Subscription checkout via Stripe (test mode).
//
// Works in two modes:
//   1. STRIPE_SECRET_KEY set (sk_test_...)  -> real Stripe Checkout session
//   2. No key                               -> demo mode: simulates a successful
//                                              upgrade so the flow can be tested
//                                              without a Stripe account.
//
// Env vars used:
//   STRIPE_SECRET_KEY  — Stripe secret key (use the sk_test_ one for testing)
//   BASE_URL           — e.g. https://hellomaal.com

const { safeError } = require('../lib/safe-log');
const express = require('express');
const router = express.Router();
const { setUserPlan } = require('../db/users');
const pool = require('../db/pool');

// Plans. Amounts are in CENTS (AUD). Only `member` is for sale
// (lib/membership.js: $14.99 a month or $149.90 a year). `pro`/`max` stay in
// this table, marked not for sale, so existing subscribers' Stripe sessions
// and webhooks still resolve — they can't be bought any more.
const membership = require('../lib/membership');
const referrals = require('../services/referrals');
const { listLiveSubscriptions } = require('../services/stripe-subscriptions');
const { openCheckout } = require('../services/membership-checkout');
const {
  LIVE_STATUSES: LIVE_SUBSCRIPTION_STATUSES, isEnding, primarySubscription, switchTarget, switchUpdate, intervalOf,
} = require('../lib/subscription-state');
const stripeEvents = require('../db/stripe-events');
const { appStore } = require('../services/app-store');
const crypto = require('crypto');
const PLANS = {
  member: {
    name: membership.MEMBERSHIP.name,
    blurb: 'Access to AI chat, your HelloMaal Score and every money tool',
    month: membership.MEMBERSHIP.monthCents,   // $14.99/mo
    year: membership.MEMBERSHIP.yearCents,     // $149.90/yr
    // Members who joined on the old $49.99/yr price (before 15 Dec 2026).
    legacyYear: membership.LEGACY_MEMBER_YEAR_CENTS,
    forSale: true,
  },
  pro: { name: 'HelloMaal Pro', blurb: 'Legacy plan', month: 2000, year: 20000, forSale: false },
  max: { name: 'HelloMaal Max', blurb: 'Legacy plan', month: 20000, year: 200000, forSale: false },
};

// Resolve a plan + billing interval to its Stripe line item, or null if the
// plan isn't for sale. An unknown interval falls back to yearly.
function resolvePrice(planKey, interval) {
  const plan = PLANS[planKey];
  if (!plan || !plan.forSale) return null;
  const iv = membership.normaliseInterval(interval);
  return { plan, interval: iv, amount: plan[iv] };
}

// ─── Subscribe flow (onboarding v2 redesign) ────────────────────────────────
// The full-screen /subscribe page (client/src/routes/subscribe.tsx) posts to
// /billing/checkout with return_to=subscribe. Stripe then sends the user back
// to /subscribe?status=processing&session_id=…, which polls GET /billing/status
// until the plan is active (Payment processing → Payment success). Anything
// else lands on Settings › Membership, unchanged.
//
// The return target is a WHITELIST key, never a URL, so it can't be turned
// into an open redirect.
const RETURN_TARGETS = Object.freeze(['billing', 'subscribe']);
function resolveReturnTarget(value) {
  const v = String(value || '').toLowerCase();
  return RETURN_TARGETS.includes(v) ? v : 'billing';
}

// Stripe Checkout redirect URLs for a target. baseUrl must already be the
// trusted configured origin (no trailing slash).
function checkoutUrls(baseUrl, planKey, target) {
  if (resolveReturnTarget(target) === 'subscribe') {
    return {
      success_url: `${baseUrl}/subscribe?status=processing&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/subscribe?status=cancel`,
    };
  }
  return {
    success_url: `${baseUrl}/billing/success?session_id={CHECKOUT_SESSION_ID}&plan=${planKey}`,
    cancel_url: `${baseUrl}/app/settings/membership?billing=cancel`,
  };
}

// Where a no-Stripe checkout lands (demo grant, or a config error).
function noStripeRedirect(target, outcome, planKey) {
  if (resolveReturnTarget(target) === 'subscribe') {
    return outcome === 'demo' ? '/subscribe?status=processing&demo=1' : '/subscribe?status=error&reason=config';
  }
  return outcome === 'demo' ? `/app/settings/membership?billing=demo&plan=${planKey}` : '/app/settings/membership?billing=error_config';
}

// GST: Australian prices are quoted GST-inclusive, so the GST inside a price
// is 1/11 of it (10% on the ex-GST amount). Rounded to the nearest cent.
function gstIncludedCents(cents) {
  return Math.round(Number(cents) / 11);
}

// Everything the subscribe screens print about the price, computed here so the
// copy can never drift from what Stripe charges. Integer cents throughout.
function offerSummary() {
  const termsUrl = require('../lib/public-terms').publicTermsUrl();
  const month = membership.MEMBERSHIP.monthCents;
  const year = membership.MEMBERSHIP.yearCents;
  return {
    ...(termsUrl ? { termsUrl } : {}),
    currency: 'AUD',
    gstInclusive: true,
    monthCents: month,
    yearCents: year,
    month: membership.formatAud(month),
    year: membership.formatAud(year),
    monthGstCents: gstIncludedCents(month),
    yearGstCents: gstIncludedCents(year),
    yearlySavingCents: membership.YEARLY_SAVING_CENTS,
    yearlyFreeMonths: membership.YEARLY_FREE_MONTHS,
    defaultInterval: membership.MEMBERSHIP.defaultInterval,
    trialDays: membership.TRIAL_DAYS,
  };
}

// What the member was charged on a paid Checkout session, for the success
// screen's "Paid today" row ("$149.90"), or null when Stripe doesn't say (no
// amount, not AUD). Never invented: a missing value hides the row.
function paidTodayLabel(stripeSession) {
  if (!stripeSession) return null;
  const cents = Number(stripeSession.amount_total);
  const currency = String(stripeSession.currency || '').toLowerCase();
  if (!Number.isInteger(cents) || cents < 0 || currency !== 'aud') return null;
  return membership.formatAud(cents);
}

// Classify a retrieved Checkout session for the current user.
//   'paid'     → payment confirmed and the session is this user's
//   'pending'  → this user's session, payment not confirmed yet (keep polling)
//   'invalid'  → not this user's, unknown plan, or expired — stop polling
function classifySession(stripeSession, userId) {
  if (!stripeSession || !stripeSession.metadata) return 'invalid';
  if (String(stripeSession.metadata.userId) !== String(userId)) return 'invalid';
  const planKey = String(stripeSession.metadata.plan || '').toLowerCase();
  if (!PLANS[planKey]) return 'invalid';
  if (stripeSession.payment_status === 'paid' || stripeSession.payment_status === 'no_payment_required') return 'paid';
  if (stripeSession.status === 'expired') return 'invalid';
  return 'pending';
}

// ─── Subscription → plan (HEL-178) ──────────────────────────────────────────
// Which plan a Stripe subscription pays for. Subscription metadata wins (set at
// Checkout since HEL-178); older subscriptions have none, so fall back to the
// price, which is unique per plan and interval. Legacy Pro/Max map back to
// their own plan so grandfathered members are never moved onto Membership.
// Returns null when the price isn't recognised — callers then change nothing.
function planForSubscription(subscription) {
  if (!subscription) return null;
  const metaPlan = String((subscription.metadata && subscription.metadata.plan) || '').toLowerCase();
  if (PLANS[metaPlan]) return metaPlan;
  const item = subscription.items && subscription.items.data && subscription.items.data[0];
  const price = item && item.price;
  const amount = price && Number(price.unit_amount);
  const interval = price && price.recurring && price.recurring.interval;
  if (!amount || !interval) return null;
  for (const [key, plan] of Object.entries(PLANS)) {
    if (plan[interval] === amount) return key;
    if (interval === 'year' && Array.isArray(plan.legacyYear) && plan.legacyYear.includes(amount)) return key;
  }
  return null;
}

// The subscription id on an invoice: newer API versions nest it under
// parent.subscription_details, older ones put it at the top level.
function invoiceSubscriptionId(invoice) {
  if (!invoice) return null;
  const nested = invoice.parent && invoice.parent.subscription_details && invoice.parent.subscription_details.subscription;
  const id = nested || invoice.subscription;
  return typeof id === 'string' ? id : (id && id.id) || null;
}

// HEL-185: a paid Checkout session only grants a plan while its subscription
// is still active. Without this, reloading an old success URL after cancelling
// would hand the plan back. Fails closed when there's no subscription.
async function sessionSubscriptionActive(stripe, stripeSession) {
  const subId = typeof stripeSession.subscription === 'string'
    ? stripeSession.subscription
    : stripeSession.subscription && stripeSession.subscription.id;
  if (!subId) return false;
  const subscription = await stripe.subscriptions.retrieve(subId);
  return !!subscription && ['active', 'trialing'].includes(subscription.status);
}

// Whether the customer has another subscription that still pays for access
// (re-joined before the old one lapsed). Includes one that is past due or
// waiting for a monthly/yearly switch.
async function hasOtherMembership(stripe, subscription) {
  const live = await listLiveSubscriptions(stripe, subscription.customer);
  return live.some(s => s.id !== subscription.id && LIVE_SUBSCRIPTION_STATUSES.includes(s.status));
}

async function userIdForCustomer(customerId) {
  if (!customerId) return null;
  const { rows } = await pool.query('SELECT id FROM users WHERE stripe_customer_id = $1', [customerId]);
  return rows.length ? rows[0].id : null;
}

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.redirect('/login');
  next();
}

function getStripe() {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  try {
    return require('stripe')(process.env.STRIPE_SECRET_KEY);
  } catch (err) {
    console.error('Stripe module not installed:', safeError(err));
    return null;
  }
}

// ─── POST /billing/webhook — Stripe sends subscription events here ────────────
// IMPORTANT: must use raw body for signature verification (before JSON parser).

router.post('/webhook',
  require('express').raw({ type: 'application/json' }),
  async (req, res) => {
    const sig = req.headers['stripe-signature'];
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

    // Missing config is a server fault, not a delivered event: answer 503 so
    // Stripe keeps retrying instead of marking the event delivered and losing it.
    if (!webhookSecret) {
      console.error('[billing] STRIPE_WEBHOOK_SECRET not set — refusing webhook (503) so Stripe retries');
      return res.status(503).json({ error: 'Webhook not configured' });
    }

    const stripe = getStripe();
    if (!stripe) {
      console.error('[billing] Stripe not configured — refusing webhook (503) so Stripe retries');
      return res.status(503).json({ error: 'Stripe not configured' });
    }

    let event;
    try {
      // Report the input shape without logging the signature or body.
      const bodyType = Buffer.isBuffer(req.body) ? `Buffer(${req.body.length})` : typeof req.body;
      console.log(`[billing/webhook] body type=${bodyType} signature=${sig ? 'present' : 'missing'}`);
      event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);
    } catch (err) {
      console.error('[billing] Webhook signature verification failed:', safeError(err));
      return res.status(400).json({ error: `Webhook Error: ${err.message}` });
    }

    // Stripe delivers at least once, so the same event can arrive again (or
    // twice at once). Each event id runs its handler once (HEL-243). If the
    // event store is unavailable we still handle the event: every handler
    // below sets state from Stripe and is safe to repeat.
    let claimedEvent = null;
    if (event.id) {
      try {
        const claim = await stripeEvents.claimEvent(event.id, event.type);
        if (claim === 'duplicate') return res.json({ received: true, duplicate: true });
        if (claim === 'in_progress') {
          // Not a 2xx: if the delivery in flight fails, Stripe must retry this one.
          return res.status(409).json({ error: 'Event is already being processed' });
        }
        claimedEvent = event.id;
      } catch (err) {
        console.error('[billing] Webhook event store unavailable — handling without dedupe:', safeError(err));
      }
    }

    try {
      switch (event.type) {
        case 'checkout.session.completed': {
          const session = event.data.object;
          if (session.payment_status === 'paid') {
            const userId = session.metadata?.userId;
            const planKey = session.metadata?.plan;
            if (userId && planKey) {
              await setUserPlan(Number(userId), planKey);
              // Also persist customer ID if not already saved
              if (session.customer) {
                await pool.query('UPDATE users SET stripe_customer_id = $1 WHERE id = $2 AND (stripe_customer_id IS NULL OR stripe_customer_id != $1)', [session.customer, Number(userId)]);
              }
              console.log(`[billing] Plan '${planKey}' applied via webhook`);
              // Referral: count this first payment, grant/apply renewal rewards.
              await referrals.onPaid(Number(userId), stripe, session.subscription || undefined);
            }
          }
          break;
        }
        case 'customer.subscription.deleted': {
          // The subscription has ended. Downgrade unless the same customer
          // still has another live subscription (e.g. re-joined before the
          // old one lapsed).
          const subscription = event.data.object;
          const userId = await userIdForCustomer(subscription.customer);
          if (userId) {
            if (await hasOtherMembership(stripe, subscription)) {
              console.log('[billing] Subscription ended but another is live — plan unchanged');
            } else {
              const kept = await appStore().endStripePlan(userId);
              console.log(`[billing] Subscription ended via webhook: ${kept ? 'still a member through Apple' : 'downgraded to free'}`);
            }
          }
          break;
        }
        case 'customer.subscription.updated': {
          // Stripe has given up on the card (unpaid) or the subscription was
          // cancelled outright. past_due is NOT a downgrade: retries continue.
          const subscription = event.data.object;
          if (['unpaid', 'canceled'].includes(subscription.status)) {
            const userId = await userIdForCustomer(subscription.customer);
            if (userId && !(await hasOtherMembership(stripe, subscription))) {
              const kept = await appStore().endStripePlan(userId);
              console.log(`[billing] Subscription ${subscription.status} via webhook: ${kept ? 'still a member through Apple' : 'downgraded to free'}`);
            }
          }
          break;
        }
        case 'invoice.payment_failed': {
          // Stripe retries a failed renewal over several days (Smart Retries).
          // The member keeps access meanwhile; only customer.subscription.deleted
          // or an unpaid/canceled update ends it.
          const invoice = event.data.object;
          console.warn(`[billing] Renewal payment failed (attempt ${Number(invoice.attempt_count) || 1}) — plan unchanged while Stripe retries`);
          break;
        }
        case 'invoice.paid':
        case 'invoice.payment_succeeded': {
          // A paid subscription invoice (first payment, renewal or a retry that
          // finally succeeded) — make sure the member has their plan. The plan
          // comes from the live subscription, so a stale event for an ended
          // subscription grants nothing.
          const invoice = event.data.object;
          const subId = invoiceSubscriptionId(invoice);
          const userId = await userIdForCustomer(invoice.customer);
          if (subId && userId) {
            const subscription = await stripe.subscriptions.retrieve(subId);
            const planKey = planForSubscription(subscription);
            if (planKey && LIVE_SUBSCRIPTION_STATUSES.includes(subscription.status)) {
              await setUserPlan(userId, planKey);
              console.log(`[billing] Plan '${planKey}' confirmed via webhook (${event.type})`);
            } else if (!planKey) {
              console.warn('[billing] Paid invoice for an unrecognised subscription price — plan unchanged');
            }
          }
          // A yearly renewal uses up any referral reward applied to it. Only on
          // payment_succeeded so the paired invoice.paid event doesn't count twice.
          if (event.type === 'invoice.payment_succeeded' && invoice.billing_reason === 'subscription_cycle' && userId) {
            await referrals.onRenewalPaid(userId);
          }
          break;
        }
        case 'charge.refunded': {
          // A refunded payment no longer counts toward the referrer's reward.
          const customerId = event.data.object.customer;
          if (customerId) {
            const { rows } = await pool.query('SELECT id FROM users WHERE stripe_customer_id = $1', [customerId]);
            if (rows.length) await referrals.onRefund(rows[0].id, stripe);
          }
          break;
        }
        default:
          // Unhandled event type — ignore
          break;
      }
    } catch (err) {
      console.error('[billing] Webhook handler error:', safeError(err));
      if (claimedEvent) {
        await stripeEvents.releaseEvent(claimedEvent)
          .catch(e => console.error('[billing] Could not release webhook event claim:', safeError(e)));
      }
      return res.status(500).json({ error: 'Webhook handler failed' });
    }

    if (claimedEvent) {
      await stripeEvents.markProcessed(claimedEvent)
        .catch(e => console.error('[billing] Could not mark webhook event processed:', safeError(e)));
    }
    res.json({ received: true });
  }
);

// ─── POST /billing/checkout ──────────────────────────────────────────────────

// Demo mode simulates a paid upgrade WITHOUT taking payment. getStripe() also
// returns null when the Stripe module fails to load, so "no stripe" alone is not
// safe to treat as demo — gate it behind an explicit dev/test flag and fail
// closed everywhere else (never grant paid plans for free in production).
function demoModeAllowed() {
  return ['development', 'test'].includes(process.env.NODE_ENV) && process.env.ALLOW_BILLING_DEMO === 'true';
}

// A double-click or a retried form post must not open two Checkout sessions
// (two sessions can become two subscriptions). Stripe returns the first
// session again for a repeated key. The key covers every parameter, so a
// different plan, price or customer always gets its own session, and it
// changes each minute so a later, deliberate attempt starts fresh.
const CHECKOUT_KEY_WINDOW_MS = 60 * 1000;
function checkoutIdempotencyKey(params, now = Date.now()) {
  const bucket = Math.floor(now / CHECKOUT_KEY_WINDOW_MS);
  return 'checkout-' + crypto.createHash('sha256').update(JSON.stringify([params, bucket])).digest('hex');
}

router.post('/checkout', requireAuth, async (req, res) => {
  const planKey = (req.body.plan || 'member').toLowerCase();
  const returnTarget = resolveReturnTarget(req.body.return_to);
  const priced = resolvePrice(planKey, req.body.interval);
  if (!priced) return res.redirect('/app/settings/membership');
  const { plan, interval, amount } = priced;

  const stripe = getStripe();

  // No Stripe configured → only the explicitly-enabled dev/test demo may grant a plan.
  if (!stripe) {
    if (!demoModeAllowed()) {
      console.warn('[billing] checkout with no Stripe configured and demo mode off — refusing. Set STRIPE_SECRET_KEY in the host env.');
      return res.redirect(noStripeRedirect(returnTarget, 'error', planKey));
    }
    await setUserPlan(req.session.userId, planKey);
    return res.redirect(noStripeRedirect(returnTarget, 'demo', planKey));
  }

  // Build redirect URLs only from a trusted configured origin — Host/proto are
  // client/proxy-controlled and could redirect Stripe to an attacker origin.
  const baseUrl = (process.env.BASE_URL || '').replace(/\/+$/, '');
  if (!baseUrl) {
    console.error('[billing] BASE_URL not configured — cannot build Stripe redirect URLs. Set BASE_URL (e.g. https://www.hellomaal.com) in the host env.');
    return res.redirect(noStripeRedirect(returnTarget, 'error', planKey));
  }

  try {
    // Already paying through Apple in the iPhone app: never sell a second one.
    if (await appStore().chargeablePurchase(req.session.userId)) {
      return res.redirect(303, '/app/settings/membership?billing=already');
    }
    // Their household's membership covers them: a page left open from before mustn't charge them too.
    const { rows: [own] } = await pool.query('SELECT plan FROM users WHERE id = $1', [req.session.userId]);
    const user = { id: req.session.userId, email: req.session.email, plan: own && own.plan };
    if ((await require('../services/access').forUser(user)).coveredByFamily) {
      return res.redirect(303, '/app/settings/membership?billing=already');
    }
    // Everyone pays the same price (new and re-joining members alike).
    const buildParams = (customer) => ({
      mode: 'subscription',
      // Cards only. Stripe refuses the old `payment_method_types` here since API 2026-09-30.
      allowed_payment_method_types: ['card'],
      customer,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: 'aud',
          unit_amount: amount,
          recurring: { interval },
          product_data: {
            name: plan.name,
            description: plan.blurb,
          },
        },
      }],
      ...checkoutUrls(baseUrl, planKey, returnTarget),
      metadata: { userId: String(req.session.userId), plan: planKey, interval },
      // Carried on the subscription so renewal webhooks know the plan.
      subscription_data: { metadata: { userId: String(req.session.userId), plan: planKey } },
    });
    const { url, existing } = await openCheckout(stripe, {
      userId: req.session.userId, email: req.session.email, buildParams, idempotencyKey: checkoutIdempotencyKey,
    });
    if (existing) {
      // Already paying: never sell a second membership. If a webhook went
      // missing, this also gives them the plan they have paid for.
      const paidPlan = planForSubscription(existing);
      if (paidPlan) await setUserPlan(req.session.userId, paidPlan);
      return res.redirect(303, '/app/settings/membership?billing=already');
    }
    return res.redirect(303, url);
  } catch (err) {
    console.error('Stripe checkout error:', safeError(err));
    return res.redirect(returnTarget === 'subscribe' ? '/subscribe?status=error&reason=stripe' : '/app/settings/membership?billing=error_stripe');
  }
});

// ─── GET /billing/success — verify the Stripe session, persist the plan ──────

router.get('/success', requireAuth, async (req, res) => {
  const stripe = getStripe();
  try {
    if (stripe && req.query.session_id) {
      const stripeSession = await stripe.checkout.sessions.retrieve(req.query.session_id);
      // SECURITY: read plan from server-side metadata, never from query param
      const planKey = (stripeSession.metadata && stripeSession.metadata.plan || '').toLowerCase();
      // SECURITY: verify the session belongs to the currently logged-in user
      if (
        stripeSession &&
        stripeSession.payment_status === 'paid' &&
        PLANS[planKey] &&
        stripeSession.metadata &&
        String(stripeSession.metadata.userId) === String(req.session.userId) &&
        await sessionSubscriptionActive(stripe, stripeSession)
      ) {
        await setUserPlan(req.session.userId, planKey);
        await referrals.onPaid(req.session.userId, stripe, stripeSession.subscription || undefined);
        return res.redirect(`/app/settings/membership?billing=success&plan=${planKey}`);
      }
    }
    res.redirect('/app/settings/membership?billing=error');
  } catch (err) {
    console.error('Billing success verify error:', safeError(err));
    res.redirect('/app/settings/membership?billing=error');
  }
});


// ─── GET /billing/status — JSON for the Payment processing screen ───────────
// Polled by /subscribe?status=processing. With a session_id (real Checkout)
// it verifies the session server-side exactly like /billing/success (plan from
// metadata, session must belong to this user) and activates the plan, so the
// page resolves even if the webhook is slow. Without one (demo) it reports the
// stored plan. Nothing from the query is trusted except the session id.
router.get('/status', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const offer = offerSummary();
  try {
    const { rows } = await pool.query('SELECT plan FROM users WHERE id = $1', [req.session.userId]);
    const plan = String((rows[0] && rows[0].plan) || 'free').toLowerCase();
    const active = membership.isPaidPlan(plan);
    const stripe = getStripe();
    const sessionId = typeof req.query.session_id === 'string' ? req.query.session_id : '';

    if (!stripe || !sessionId) {
      return res.json({ state: active ? 'active' : 'pending', plan, demo: !stripe, offer });
    }

    const stripeSession = await stripe.checkout.sessions.retrieve(sessionId);
    const verdict = classifySession(stripeSession, req.session.userId);
    if (active) {
      // The webhook got there first: just read what this session charged.
      return res.json({ state: 'active', plan, demo: false, offer, paidToday: verdict === 'paid' ? paidTodayLabel(stripeSession) : null });
    }
    if (verdict === 'paid' && !(await sessionSubscriptionActive(stripe, stripeSession))) {
      // HEL-185: an old session for a subscription that has since ended.
      return res.json({ state: 'failed', plan, demo: false, offer });
    }
    if (verdict === 'paid') {
      const planKey = String(stripeSession.metadata.plan).toLowerCase();
      await setUserPlan(req.session.userId, planKey);
      if (stripeSession.customer) {
        await pool.query('UPDATE users SET stripe_customer_id = $1 WHERE id = $2 AND (stripe_customer_id IS NULL OR stripe_customer_id != $1)', [stripeSession.customer, req.session.userId]);
      }
      await referrals.onPaid(req.session.userId, stripe, stripeSession.subscription || undefined);
      return res.json({ state: 'active', plan: planKey, demo: false, offer, paidToday: paidTodayLabel(stripeSession) });
    }
    return res.json({ state: verdict === 'pending' ? 'pending' : 'failed', plan, demo: false, offer });
  } catch (err) {
    console.error('[billing] status check error:', safeError(err));
    // Transient: let the client keep polling rather than declare failure.
    return res.json({ state: 'pending', plan: null, demo: false, offer, retry: true });
  }
});

// ─── GET /billing/offer — the price the subscribe screens print ─────────────
// Same for everyone (no first-year price since 15 Dec 2026).
router.get('/offer', (req, res) => {
  res.json(offerSummary());
});

// ─── POST /billing/downgrade — back to free (demo-friendly) ──────────────────

// Cancels at PERIOD END, not immediately: the user has already paid for the
// current period, so they keep their paid access until it lapses. Stripe then
// fires customer.subscription.deleted, and the webhook above flips them to free.
//
// Previously this only flipped users.plan and never told Stripe anything, so a
// customer who "downgraded" lost access instantly and kept being charged.
router.post('/downgrade', requireAuth, async (req, res) => {
  const stripe = getStripe();
  try {
    // No Stripe configured (dev/demo): fall back to the old local-only flip.
    if (!stripe) {
      await setUserPlan(req.session.userId, 'free');
      return res.redirect('/app/settings/membership?billing=downgraded');
    }

    const { rows } = await pool.query(
      'SELECT stripe_customer_id FROM users WHERE id = $1',
      [req.session.userId]
    );
    const customerId = rows[0] && rows[0].stripe_customer_id;

    // Paid through Apple: only the member can cancel that, in Apple's settings.
    if (await appStore().chargeablePurchase(req.session.userId) && !(customerId && (await listLiveSubscriptions(stripe, customerId)).length)) {
      return res.redirect('/app/settings/membership');
    }

    // No Stripe customer on record — nothing to cancel, so just free them.
    if (!customerId) {
      await setUserPlan(req.session.userId, 'free');
      return res.redirect('/app/settings/membership?billing=downgraded');
    }

    // Every live subscription (active, trialing, past_due, ...; all pages), so a
    // second or trialing subscription can't be left billing after "cancel".
    const live = await listLiveSubscriptions(stripe, customerId);
    if (!live.length) {
      await setUserPlan(req.session.userId, 'free');
      return res.redirect('/app/settings/membership?billing=downgraded');
    }

    // allSettled so one failure doesn't hide the others; any failure => error
    // page, and a retry is safe (setting the flag again is idempotent).
    const results = await Promise.allSettled(live
      .filter(sub => !isEnding(sub))
      .map(sub => stripe.subscriptions.update(sub.id, { cancel_at_period_end: true })));
    const failed = results.filter(r => r.status === 'rejected');
    if (failed.length) throw failed[0].reason;

    // Deliberately NOT calling setUserPlan here: they keep the plan they paid
    // for until the period ends. The webhook downgrades them when Stripe says so.
    console.log('[billing] Scheduled cancellation at period end');
    res.redirect('/app/settings/membership?billing=cancel_scheduled');
  } catch (err) {
    // Never report success on failure — the user would believe they had
    // cancelled while the subscription kept billing.
    console.error('Downgrade error:', safeError(err));
    res.redirect('/app/settings/membership?billing=error');
  }
});

// ─── JSON twins for Settings › Membership (Figma page 33) ────────────────
// The React page calls these with fetch; they answer 401 JSON (not a login
// redirect) so the client can send the user to log in.
function requireAuthJson(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not signed in.' });
  next();
}

async function customerIdFor(userId) {
  const { rows } = await pool.query('SELECT stripe_customer_id FROM users WHERE id = $1', [userId]);
  return (rows[0] && rows[0].stripe_customer_id) || null;
}

// Apple lets only the member cancel a membership bought in the iPhone app.
const MANAGED_BY_APPLE = 'You pay for this membership through Apple. Cancel it in your iPhone’s Settings, under your name, then Subscriptions.';

const CANCEL_REASONS = Object.freeze({
  too_expensive: 'Too expensive',
  not_using: 'Not using it enough',
  missing_features: 'Missing features',
  switching: 'Switching apps',
  hardship: 'Financial hardship',
  other: 'Other',
});

// POST /billing/cancel { reason?, details? } — step 2 of the cancel flow.
// Same Stripe behaviour as /downgrade (cancel at period end, every live
// subscription); the optional reason is saved for the team, never required.
router.post('/cancel', requireAuthJson, async (req, res) => {
  const stripe = getStripe();
  const reasonKey = Object.prototype.hasOwnProperty.call(CANCEL_REASONS, req.body && req.body.reason) ? req.body.reason : null;
  const details = String((req.body && req.body.details) || '').trim().slice(0, 1000);
  try {
    let outcome = 'downgraded';
    const customerId = stripe ? await customerIdFor(req.session.userId) : null;
    const live = stripe && customerId ? await listLiveSubscriptions(stripe, customerId) : [];
    if (!live.length && await appStore().chargeablePurchase(req.session.userId)) {
      return res.status(409).json({ error: MANAGED_BY_APPLE, code: 'managed_by_apple' });
    }
    if (!live.length) {
      await setUserPlan(req.session.userId, 'free');
    } else {
      const results = await Promise.allSettled(live
        .filter(sub => !isEnding(sub))
        .map(sub => stripe.subscriptions.update(sub.id, { cancel_at_period_end: true })));
      const failed = results.filter(r => r.status === 'rejected');
      if (failed.length) throw failed[0].reason;
      outcome = 'cancel_scheduled';
    }
    if (reasonKey || details) {
      const { addFeedback } = require('../db/feedback');
      const message = `Cancelled membership. Reason: ${reasonKey ? CANCEL_REASONS[reasonKey] : 'not given'}${details ? `\n\n${details}` : ''}`;
      addFeedback(req.session.userId, message, 'membership:cancel').catch((e) => console.error('[billing] cancel reason not saved:', safeError(e)));
    }
    res.json({ ok: true, outcome });
  } catch (err) {
    console.error('Cancel membership error:', safeError(err));
    res.status(502).json({ error: 'We couldn’t cancel your membership just now. Nothing has changed. Please try again.' });
  }
});

// POST /billing/reactivate — "Changed your mind?" Undoes a scheduled
// cancellation on every live subscription that is set to end. Setting
// cancel_at_period_end to false also clears a `cancel_at` date that Stripe's
// billing page left (checked in the sandbox, 23 Dec 2026).
router.post('/reactivate', requireAuthJson, async (req, res) => {
  const stripe = getStripe();
  if (!stripe) return res.status(400).json({ error: 'Payments aren’t set up here, so there’s nothing to reactivate.' });
  try {
    const customerId = await customerIdFor(req.session.userId);
    const live = customerId ? await listLiveSubscriptions(stripe, customerId) : [];
    const ending = live.filter(isEnding);
    if (!ending.length) return res.status(409).json({ error: 'Your membership isn’t set to end, so there’s nothing to reactivate.' });
    const results = await Promise.allSettled(ending.map(sub => stripe.subscriptions.update(sub.id, { cancel_at_period_end: false })));
    const failed = results.filter(r => r.status === 'rejected');
    if (failed.length) throw failed[0].reason;
    res.json({ ok: true });
  } catch (err) {
    console.error('Reactivate membership error:', safeError(err));
    res.status(502).json({ error: 'We couldn’t reactivate your membership just now. Please try again.' });
  }
});

const MEMBERSHIP_PRODUCT_ID = 'hellomaal-membership';

// A new price on an existing subscription needs a product that is still in
// use; the ones Checkout makes for itself may be archived.
async function ensureMembershipProduct(stripe) {
  try {
    const product = await stripe.products.retrieve(MEMBERSHIP_PRODUCT_ID);
    if (!product.active) await stripe.products.update(MEMBERSHIP_PRODUCT_ID, { active: true });
  } catch (err) {
    if (!err || (err.statusCode !== 404 && err.code !== 'resource_missing')) throw err;
    await stripe.products.create(
      { id: MEMBERSHIP_PRODUCT_ID, name: PLANS.member.name, description: PLANS.member.blurb },
      { idempotencyKey: `product-${MEMBERSHIP_PRODUCT_ID}` }
    );
  }
  return MEMBERSHIP_PRODUCT_ID;
}

// POST /billing/switch { interval } — move between monthly and yearly when the
// time already paid for runs out (lib/subscription-state.js switchUpdate).
// Nothing is charged today; asking for the interval they already pay for
// undoes a waiting switch.
router.post('/switch', requireAuthJson, async (req, res) => {
  const to = req.body && req.body.interval;
  if (!membership.MEMBERSHIP.intervals.includes(to)) return res.status(400).json({ error: 'Choose monthly or yearly.' });
  const stripe = getStripe();
  if (!stripe) return res.status(400).json({ error: 'Payments aren’t set up here, so there’s nothing to switch.' });
  try {
    const { rows } = await pool.query('SELECT plan, stripe_customer_id FROM users WHERE id = $1', [req.session.userId]);
    const { plan, stripe_customer_id: customerId } = rows[0] || {};
    const live = customerId ? await listLiveSubscriptions(stripe, customerId) : [];
    const sub = primarySubscription(live);
    if (sub && intervalOf(sub) === to) return res.json({ ok: true });
    if (switchTarget(plan, sub) !== to) {
      return res.status(409).json({ error: 'Your membership can’t be switched right now. Please contact support and we’ll help.' });
    }
    const update = switchUpdate(plan, sub, await ensureMembershipProduct(stripe));
    if (!update) return res.status(409).json({ error: 'Your membership is about to renew. Please try again after it has.' });
    await stripe.subscriptions.update(sub.id, update);
    res.json({ ok: true });
  } catch (err) {
    console.error('Switch membership error:', safeError(err));
    res.status(502).json({ error: 'We couldn’t switch your membership just now. Nothing has changed. Please try again.' });
  }
});

// POST /billing/portal → { url } — "Manage billing" opens Stripe's secure
// billing portal (card, billing details, invoices) in a new tab.
router.post('/portal', requireAuthJson, async (req, res) => {
  const stripe = getStripe();
  const baseUrl = (process.env.BASE_URL || '').replace(/\/+$/, '');
  if (!stripe || !baseUrl) return res.status(503).json({ error: 'Billing management isn’t available right now. Please contact support.' });
  try {
    const customerId = await customerIdFor(req.session.userId);
    if (!customerId) return res.status(404).json({ error: 'There’s no billing on file for your account yet.' });
    const portal = await stripe.billingPortal.sessions.create({ customer: customerId, return_url: `${baseUrl}/app/settings/membership` });
    res.json({ url: portal.url });
  } catch (err) {
    console.error('Billing portal error:', safeError(err));
    res.status(502).json({ error: 'We couldn’t open billing just now. Please try again.' });
  }
});

// ─── GET /billing/membership — Settings → Membership card (Figma page 20) ──
// Read-only: plan, start date, renewal date and card from Stripe for the
// session user's own customer. Without Stripe (local/demo) the dates are null.
// routes/member-api.js serves the same handler at GET /api/v1/membership.
// `managedBy` says who takes the payments ('stripe', 'apple' or null), and
// `appStore` what the iPhone app may offer (services/app-store.js offerFor).
async function membershipHandler(req, res) {
  const { membershipSummary, appStoreSummary } = require('../lib/membership-summary');
  try {
    const { rows } = await pool.query('SELECT plan, stripe_customer_id FROM users WHERE id = $1', [req.session.userId]);
    const plan = String((rows[0] && rows[0].plan) || 'free').toLowerCase();
    const customerId = rows[0] && rows[0].stripe_customer_id;
    const answer = async (summary, { stripePays = false } = {}) => {
      const live = await appStore().livePurchase(req.session.userId);
      // Apple's renewal failed and it is still trying the card: no access, but
      // joining again would mean paying twice.
      const retrying = !live && !summary.paid && await appStore().chargeablePurchase(req.session.userId);
      if (retrying) summary = { ...summary, pastDue: true };
      // Someone paying twice sees the website one, which they can cancel here.
      const throughApple = live && !(summary.paid && (summary.renewsOn || summary.endsOn));
      const shown = throughApple ? appStoreSummary(live) : summary;
      // Their household's membership already covers them: nothing to sell, on the site or in the app.
      const covered = !shown.paid && !!(await require('../services/access').forUser({ id: req.session.userId, email: req.session.email, plan })).coveredByFamily;
      return res.json({
        ...shown,
        coveredByFamily: covered,
        managedBy: throughApple || retrying ? 'apple' : shown.paid && shown.hasBilling ? 'stripe' : null,
        appStore: await appStore().offerFor(req.session.userId, req.session.email, shown.paid || stripePays || !!retrying || covered),
      });
    };
    const stripe = getStripe();
    const hasCustomer = !!(stripe && customerId);
    if (!hasCustomer) return await answer(membershipSummary({ plan }));
    if (!membership.isPaidPlan(plan)) {
      // Opening Checkout saves a customer, so only a past subscription means
      // there is billing to manage and a membership that ended.
      // Without an answer from Stripe the page still opens, so they can join.
      const { data } = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })
        .catch((err) => { console.error('[billing] past membership lookup failed:', safeError(err)); return { data: null }; });
      const past = data || [];
      // Paid on the website but not switched on yet, or Stripe can't say: the app must not sell another.
      return await answer(membershipSummary({ plan, hasCustomer: past.length > 0, past }), {
        stripePays: !data || past.some((s) => LIVE_SUBSCRIPTION_STATUSES.includes(s.status)),
      });
    }
    const live = await listLiveSubscriptions(stripe, customerId);
    let sub = primarySubscription(live);
    if (sub) sub = await stripe.subscriptions.retrieve(sub.id, { expand: ['default_payment_method'] });
    let customerPm = null;
    if (!sub || !sub.default_payment_method) {
      const customer = await stripe.customers.retrieve(customerId, { expand: ['invoice_settings.default_payment_method'] });
      customerPm = customer && customer.invoice_settings ? customer.invoice_settings.default_payment_method : null;
    }
    await answer(membershipSummary({ plan, sub, customerPm, hasCustomer }));
  } catch (err) {
    console.error('[billing] membership summary error:', safeError(err));
    res.status(500).json({ error: 'Could not load your membership details.' });
  }
}
router.get('/membership', requireAuth, membershipHandler);

module.exports = router;
// Named exports for the deterministic price tests. The router stays the default
// export so `app.use('/billing', require('./routes/billing'))` is unchanged.
module.exports.PLANS = PLANS;
module.exports.requireAuthJson = requireAuthJson;
module.exports.membershipHandler = membershipHandler;
module.exports.resolvePrice = resolvePrice;
module.exports.resolveReturnTarget = resolveReturnTarget;
module.exports.checkoutUrls = checkoutUrls;
module.exports.noStripeRedirect = noStripeRedirect;
module.exports.gstIncludedCents = gstIncludedCents;
module.exports.offerSummary = offerSummary;
module.exports.CANCEL_REASONS = CANCEL_REASONS;
module.exports.classifySession = classifySession;
module.exports.paidTodayLabel = paidTodayLabel;
module.exports.planForSubscription = planForSubscription;
module.exports.invoiceSubscriptionId = invoiceSubscriptionId;
module.exports.checkoutIdempotencyKey = checkoutIdempotencyKey;
