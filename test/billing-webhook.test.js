'use strict';
// Deterministic tests for the Stripe webhook and Checkout paths in
// routes/billing.js (HEL-178, HEL-185). Stripe, the database and referrals are
// stubbed through the require cache: no network, no database, no real keys.
//
// Covers: a failed renewal leaves the member on their plan; a successful retry
// restores it (and keeps legacy Pro/Max plans); a cancelled subscription goes
// to free; a missing webhook secret returns 503 so Stripe retries; Checkout
// reuses the stored Stripe customer; an old Checkout session can't be replayed
// to regain a plan once the subscription has ended.

const assert = require('assert');
const path = require('path');
const express = require('express');

// ─── Stubs ───────────────────────────────────────────────────────────────────

// users: id → { plan, stripe_customer_id }
const users = new Map();
const applePurchases = new Map(); // user id → app_store_subscriptions rows
const planCalls = [];
let failNextPlanWrite = false;
const usersStub = {
  setUserPlan: async (id, plan) => {
    if (failNextPlanWrite) { failNextPlanWrite = false; throw new Error('database unavailable'); }
    planCalls.push([Number(id), plan]);
    const u = users.get(Number(id));
    if (u) u.plan = plan;
  },
};
const poolStub = {
  query: async (sql, params = []) => {
    if (/SELECT id FROM users WHERE stripe_customer_id = \$1/.test(sql)) {
      const rows = [...users.entries()]
        .filter(([, u]) => u.stripe_customer_id === params[0])
        .map(([id]) => ({ id }));
      return { rows };
    }
    if (/SELECT plan, stripe_customer_id FROM users WHERE id = \$1/.test(sql)) {
      const u = users.get(Number(params[0]));
      return { rows: u ? [{ plan: u.plan, stripe_customer_id: u.stripe_customer_id }] : [] };
    }
    if (/SELECT plan FROM users WHERE id = \$1/.test(sql)) {
      const u = users.get(Number(params[0]));
      return { rows: u ? [{ plan: u.plan }] : [] };
    }
    if (/SELECT stripe_customer_id FROM users WHERE id = \$1/.test(sql)) {
      const u = users.get(Number(params[0]));
      return { rows: u ? [{ stripe_customer_id: u.stripe_customer_id }] : [] };
    }
    if (/UPDATE users SET stripe_customer_id/.test(sql)) {
      const u = users.get(Number(params[1]));
      if (u) u.stripe_customer_id = params[0];
      return { rows: [] };
    }
    // Memberships bought in the iPhone app (test/app-store.test.js covers the rest).
    if (/FROM app_store_subscriptions WHERE user_id = \$1/.test(sql)) return { rows: applePurchases.get(Number(params[0])) || [] };
    if (/app_store_accounts/.test(sql)) throw new Error('No Apple id is needed while buying in the app is off');
    throw new Error('Unexpected query in test: ' + sql);
  },
};
let renewalsCounted = 0;
const referralsStub = {
  onPaid: async () => {},
  onRenewalPaid: async () => { renewalsCounted++; },
  onRefund: async () => {},
};

// In-memory stand-in for db/stripe-events.js with the same contract (HEL-243).
// The real SQL is covered by test/stripe-events-db.test.js against PostgreSQL.
const eventRows = new Map(); // event id → { processed, inFlight }
let eventStoreDown = false;
const stripeEventsStub = {
  claimEvent: async (id) => {
    if (eventStoreDown) throw new Error('relation "stripe_webhook_events" does not exist');
    const row = eventRows.get(id);
    if (!row) { eventRows.set(id, { processed: false, inFlight: true }); return 'claimed'; }
    if (row.processed) return 'duplicate';
    if (row.inFlight) return 'in_progress';
    row.inFlight = true;
    return 'claimed';
  },
  markProcessed: async (id) => { Object.assign(eventRows.get(id), { processed: true, inFlight: false }); },
  releaseEvent: async (id) => { eventRows.get(id).inFlight = false; },
};

// Fake Stripe: events are the JSON body; the signature must be 'good'.
const subscriptions = new Map(); // id → subscription object
const sessions = new Map();      // id → checkout session object
const checkoutCreates = [];
const checkoutOptions = [];
const customerCreates = [];
const productCreates = [];
const subscriptionUpdates = [];
function fakeStripe() {
  return {
    webhooks: {
      constructEvent(body, sig) {
        if (sig !== 'good') throw new Error('bad signature');
        return JSON.parse(Buffer.isBuffer(body) ? body.toString('utf8') : body);
      },
    },
    subscriptions: {
      retrieve: async (id) => {
        const s = subscriptions.get(id);
        if (!s) { const e = new Error('No such subscription'); e.statusCode = 404; throw e; }
        return s;
      },
      list: async ({ customer, status }) => (customer === 'cus_gone' ? Promise.reject(new Error('No such customer')) : {
        data: [...subscriptions.values()].filter(s => s.customer === customer && (!status || status === 'all' || s.status === status)),
      }),
      update: async (id, params) => { subscriptionUpdates.push([id, params]); return subscriptions.get(id); },
    },
    customers: { create: async (params) => { customerCreates.push(params); return { id: 'cus_new' }; } },
    products: {
      retrieve: async () => { throw Object.assign(new Error('No such product'), { statusCode: 404 }); },
      create: async (params) => { productCreates.push(params); return params; },
    },
    checkout: {
      sessions: {
        create: async (params, options) => { checkoutCreates.push(params); checkoutOptions.push(options); return { id: 'cs_new', url: 'https://checkout.stripe.test/cs_new', customer: params.customer || null }; },
        retrieve: async (id) => sessions.get(id),
        list: async () => ({ data: [{ id: 'cs_new', status: 'open' }] }),
      },
    },
    coupons: { retrieve: async (id) => ({ id }) },
  };
}

function cache(rel, exports) {
  const file = path.resolve(__dirname, rel);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
cache('../db/users.js', usersStub);
cache('../db/pool.js', poolStub);
// The locking SQL is covered by test/app-store-db.test.js against PostgreSQL.
const appStoreDb = require('../db/app-store');
cache('../db/app-store.js', {
  ...appStoreDb,
  settlePlan: async (id, { ended }) => {
    const live = (applePurchases.get(Number(id)) || []).some((r) => !r.revoked_at && r.expires_at > new Date());
    assert.deepStrictEqual([...ended], ['member', 'pro', 'max']);
    await usersStub.setUserPlan(id, live ? 'member' : 'free');
    return live ? 'active' : 'ended';
  },
});
cache('../db/stripe-events.js', stripeEventsStub);
cache('../services/referrals.js', referralsStub);
require.cache[require.resolve('stripe')] = {
  id: 'stripe', filename: require.resolve('stripe'), loaded: true, exports: fakeStripe,
};

process.env.STRIPE_SECRET_KEY = 'sk_test_fake_for_unit_tests';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_fake';
process.env.BASE_URL = 'https://maal.test';

const billing = require('../routes/billing');

function makeApp(session) {
  const app = express();
  // Mirrors server.js: JSON/urlencoded parsing is skipped for the webhook.
  app.use((req, res, next) => (req.path === '/billing/webhook' ? next() : express.urlencoded({ extended: false })(req, res, next)));
  app.use((req, _res, next) => { req.session = session || {}; next(); });
  app.use('/billing', billing);
  return app;
}

async function request(app, method, url, { body, headers = {} } = {}) {
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers, body, redirect: 'manual' });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, location: res.headers.get('location') };
  } finally {
    server.close();
  }
}

function sendEvent(app, event, sig = 'good') {
  return request(app, 'POST', '/billing/webhook', {
    body: JSON.stringify(event),
    headers: { 'Content-Type': 'application/json', 'stripe-signature': sig },
  });
}

// A subscription shaped like the ones Checkout creates (price_data line item).
function sub(id, customer, status, { amount = 4999, interval = 'year', metadata = {} } = {}) {
  return {
    id, object: 'subscription', customer, status, metadata,
    items: { data: [{ price: { unit_amount: amount, currency: 'aud', recurring: { interval } } }] },
  };
}
// Invoice in the current API shape (parent.subscription_details) or the legacy one.
function invoice(customer, subscriptionId, { legacy = false, billing_reason = 'subscription_cycle', attempt_count = 1 } = {}) {
  const base = { id: 'in_' + subscriptionId, object: 'invoice', customer, billing_reason, attempt_count };
  return legacy
    ? { ...base, subscription: subscriptionId }
    : { ...base, parent: { type: 'subscription_details', subscription_details: { subscription: subscriptionId } } };
}

function reset() {
  users.clear(); applePurchases.clear(); subscriptions.clear(); sessions.clear();
  planCalls.length = 0; checkoutCreates.length = 0; checkoutOptions.length = 0;
  customerCreates.length = 0; productCreates.length = 0; subscriptionUpdates.length = 0;
  eventRows.clear(); eventStoreDown = false; failNextPlanWrite = false; renewalsCounted = 0;
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  reset();
  try { await fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.stack || e.message}`); failed++; }
}

(async () => {
  const app = makeApp();

  console.log('\nbilling webhook: renewal failure and retry (HEL-178)');

  await test('invoice.payment_failed leaves a paying member on their plan', async () => {
    users.set(1, { plan: 'member', stripe_customer_id: 'cus_1' });
    subscriptions.set('sub_1', sub('sub_1', 'cus_1', 'past_due'));
    const r = await sendEvent(app, { id: 'evt_1', type: 'invoice.payment_failed', data: { object: invoice('cus_1', 'sub_1') } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(users.get(1).plan, 'member');
    assert.deepStrictEqual(planCalls, []);
  });

  await test('a successful retry restores a member who had been set to free', async () => {
    users.set(2, { plan: 'free', stripe_customer_id: 'cus_2' });
    subscriptions.set('sub_2', sub('sub_2', 'cus_2', 'active'));
    const r = await sendEvent(app, { id: 'evt_2', type: 'invoice.payment_succeeded', data: { object: invoice('cus_2', 'sub_2') } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(users.get(2).plan, 'member');
  });

  await test('fail, then retry success: member throughout', async () => {
    users.set(3, { plan: 'member', stripe_customer_id: 'cus_3' });
    subscriptions.set('sub_3', sub('sub_3', 'cus_3', 'past_due'));
    await sendEvent(app, { id: 'evt_3a', type: 'invoice.payment_failed', data: { object: invoice('cus_3', 'sub_3') } });
    assert.strictEqual(users.get(3).plan, 'member');
    subscriptions.get('sub_3').status = 'active';
    await sendEvent(app, { id: 'evt_3b', type: 'invoice.payment_succeeded', data: { object: invoice('cus_3', 'sub_3', { legacy: true }) } });
    assert.strictEqual(users.get(3).plan, 'member');
  });

  await test('the plan comes from subscription metadata when present', async () => {
    users.set(4, { plan: 'free', stripe_customer_id: 'cus_4' });
    subscriptions.set('sub_4', sub('sub_4', 'cus_4', 'active', { amount: 1, metadata: { plan: 'member' } }));
    await sendEvent(app, { id: 'evt_4', type: 'invoice.paid', data: { object: invoice('cus_4', 'sub_4') } });
    assert.strictEqual(users.get(4).plan, 'member');
  });

  await test('legacy Pro (monthly) and Max (yearly) renewals keep their own plan', async () => {
    users.set(5, { plan: 'pro', stripe_customer_id: 'cus_5' });
    users.set(6, { plan: 'max', stripe_customer_id: 'cus_6' });
    subscriptions.set('sub_5', sub('sub_5', 'cus_5', 'active', { amount: 2000, interval: 'month' }));
    subscriptions.set('sub_6', sub('sub_6', 'cus_6', 'active', { amount: 200000, interval: 'year' }));
    await sendEvent(app, { id: 'evt_5', type: 'invoice.payment_succeeded', data: { object: invoice('cus_5', 'sub_5') } });
    await sendEvent(app, { id: 'evt_6', type: 'invoice.payment_succeeded', data: { object: invoice('cus_6', 'sub_6') } });
    assert.strictEqual(users.get(5).plan, 'pro');
    assert.strictEqual(users.get(6).plan, 'max');
  });

  await test('an unrecognised price never changes the plan', async () => {
    users.set(7, { plan: 'pro', stripe_customer_id: 'cus_7' });
    subscriptions.set('sub_7', sub('sub_7', 'cus_7', 'active', { amount: 12345 }));
    await sendEvent(app, { id: 'evt_7', type: 'invoice.payment_succeeded', data: { object: invoice('cus_7', 'sub_7') } });
    assert.strictEqual(users.get(7).plan, 'pro');
    assert.deepStrictEqual(planCalls, []);
  });

  await test('a stale payment_succeeded for an ended subscription grants nothing', async () => {
    users.set(8, { plan: 'free', stripe_customer_id: 'cus_8' });
    subscriptions.set('sub_8', sub('sub_8', 'cus_8', 'canceled'));
    await sendEvent(app, { id: 'evt_8', type: 'invoice.payment_succeeded', data: { object: invoice('cus_8', 'sub_8') } });
    assert.strictEqual(users.get(8).plan, 'free');
  });

  console.log('\nbilling webhook: cancellation');

  await test('customer.subscription.deleted moves the member to free', async () => {
    users.set(10, { plan: 'member', stripe_customer_id: 'cus_10' });
    const s = sub('sub_10', 'cus_10', 'canceled');
    const r = await sendEvent(app, { id: 'evt_10', type: 'customer.subscription.deleted', data: { object: s } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(users.get(10).plan, 'free');
  });

  await test('subscription.deleted keeps the plan while another subscription is still active', async () => {
    users.set(11, { plan: 'member', stripe_customer_id: 'cus_11' });
    subscriptions.set('sub_11b', sub('sub_11b', 'cus_11', 'active'));
    await sendEvent(app, { id: 'evt_11', type: 'customer.subscription.deleted', data: { object: sub('sub_11a', 'cus_11', 'canceled') } });
    assert.strictEqual(users.get(11).plan, 'member');
  });

  await test('a membership waiting for a monthly/yearly switch (trialing) also keeps the plan', async () => {
    users.set(14, { plan: 'member', stripe_customer_id: 'cus_14' });
    subscriptions.set('sub_14b', sub('sub_14b', 'cus_14', 'trialing'));
    await sendEvent(app, { id: 'evt_14a', type: 'customer.subscription.deleted', data: { object: sub('sub_14a', 'cus_14', 'canceled') } });
    await sendEvent(app, { id: 'evt_14b', type: 'customer.subscription.updated', data: { object: sub('sub_14a', 'cus_14', 'unpaid') } });
    assert.strictEqual(users.get(14).plan, 'member');
  });

  await test('subscription.updated to unpaid or canceled moves to free; past_due does not', async () => {
    users.set(12, { plan: 'member', stripe_customer_id: 'cus_12' });
    await sendEvent(app, { id: 'evt_12a', type: 'customer.subscription.updated', data: { object: sub('sub_12', 'cus_12', 'past_due') } });
    assert.strictEqual(users.get(12).plan, 'member');
    await sendEvent(app, { id: 'evt_12b', type: 'customer.subscription.updated', data: { object: sub('sub_12', 'cus_12', 'unpaid') } });
    assert.strictEqual(users.get(12).plan, 'free');
    users.set(13, { plan: 'pro', stripe_customer_id: 'cus_13' });
    await sendEvent(app, { id: 'evt_13', type: 'customer.subscription.updated', data: { object: sub('sub_13', 'cus_13', 'canceled', { amount: 2000, interval: 'month' }) } });
    assert.strictEqual(users.get(13).plan, 'free');
  });

  console.log('\nbilling webhook: configuration and signature');

  await test('missing STRIPE_WEBHOOK_SECRET returns 503 so Stripe retries', async () => {
    const saved = process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    try {
      users.set(20, { plan: 'member', stripe_customer_id: 'cus_20' });
      const r = await sendEvent(app, { id: 'evt_20', type: 'customer.subscription.deleted', data: { object: sub('sub_20', 'cus_20', 'canceled') } });
      assert.strictEqual(r.status, 503);
      assert.strictEqual(users.get(20).plan, 'member');
    } finally {
      process.env.STRIPE_WEBHOOK_SECRET = saved;
    }
  });

  await test('missing STRIPE_SECRET_KEY returns 503 so Stripe retries', async () => {
    const saved = process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    try {
      const r = await sendEvent(app, { id: 'evt_21', type: 'invoice.payment_succeeded', data: { object: invoice('cus_x', 'sub_x') } });
      assert.strictEqual(r.status, 503);
    } finally {
      process.env.STRIPE_SECRET_KEY = saved;
    }
  });

  await test('a bad signature is rejected with 400 and changes nothing', async () => {
    users.set(22, { plan: 'member', stripe_customer_id: 'cus_22' });
    const r = await sendEvent(app, { id: 'evt_22', type: 'customer.subscription.deleted', data: { object: sub('sub_22', 'cus_22', 'canceled') } }, 'forged');
    assert.strictEqual(r.status, 400);
    assert.strictEqual(users.get(22).plan, 'member');
  });

  console.log('\nbilling checkout: reuse the Stripe customer');

  await test('a returning member checks out on their existing Stripe customer', async () => {
    users.set(30, { plan: 'free', stripe_customer_id: 'cus_30' });
    const r = await request(makeApp({ userId: 30, email: 'returning@example.test' }), 'POST', '/billing/checkout', {
      body: 'plan=member', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    assert.strictEqual(r.status, 303);
    const p = checkoutCreates[0];
    assert.strictEqual(p.customer, 'cus_30');
    assert.strictEqual(p.customer_email, undefined, 'Stripe rejects customer and customer_email together');
    assert.strictEqual(p.discounts, undefined, 'returning members pay the normal price');
    assert.deepStrictEqual(p.subscription_data.metadata, { userId: '30', plan: 'member' });
  });

  await test('a new member gets a saved Stripe customer and the yearly price, no coupon', async () => {
    users.set(31, { plan: 'free', stripe_customer_id: null });
    await request(makeApp({ userId: 31, email: 'new@example.test' }), 'POST', '/billing/checkout', {
      body: 'plan=member', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    const p = checkoutCreates[0];
    assert.deepStrictEqual(customerCreates, [{ email: 'new@example.test', metadata: { userId: '31' } }]);
    assert.strictEqual(p.customer, 'cus_new');
    assert.strictEqual(users.get(31).stripe_customer_id, 'cus_new');
    assert.strictEqual(p.discounts, undefined, 'no first-year price any more');
    assert.strictEqual(p.line_items[0].price_data.unit_amount, 14990);
    assert.deepStrictEqual(p.line_items[0].price_data.recurring, { interval: 'year' });
    assert.strictEqual(p.metadata.interval, 'year');
  });

  await test('checkout takes cards only, without the parameter Stripe now refuses', async () => {
    users.set(34, { plan: 'free', stripe_customer_id: null });
    await request(makeApp({ userId: 34, email: 'card@example.test' }), 'POST', '/billing/checkout', {
      body: 'plan=member', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    const p = checkoutCreates[0];
    assert.deepStrictEqual(p.allowed_payment_method_types, ['card']);
    assert.ok(!('payment_method_types' in p), 'a 400 from Stripe API 2026-09-30 onwards');
  });

  await test('choosing monthly checks out at $14.99 a month', async () => {
    users.set(32, { plan: 'free', stripe_customer_id: null });
    await request(makeApp({ userId: 32, email: 'monthly@example.test' }), 'POST', '/billing/checkout', {
      body: 'plan=member&interval=month', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    const p = checkoutCreates[0];
    assert.strictEqual(p.line_items[0].price_data.unit_amount, 1499);
    assert.deepStrictEqual(p.line_items[0].price_data.recurring, { interval: 'month' });
    assert.strictEqual(p.metadata.interval, 'month');
    assert.strictEqual(p.discounts, undefined);
  });

  await test('a member who already pays is sent to Settings, not to a second checkout', async () => {
    users.set(33, { plan: 'free', stripe_customer_id: 'cus_33' }); // the webhook never arrived
    subscriptions.set('sub_33', sub('sub_33', 'cus_33', 'active', { amount: 14990 }));
    const r = await request(makeApp({ userId: 33, email: 'paid@example.test' }), 'POST', '/billing/checkout', {
      body: 'plan=member&interval=month', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    assert.strictEqual(r.location, '/app/settings/membership?billing=already');
    assert.deepStrictEqual(checkoutCreates, []);
    assert.strictEqual(users.get(33).plan, 'member', 'and gets the plan they paid for');
  });

  await test('Settings still opens for an unpaid member when Stripe can’t find their customer', async () => {
    users.set(35, { plan: 'free', stripe_customer_id: 'cus_gone' });
    const r = await request(makeApp({ userId: 35 }), 'GET', '/billing/membership');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.paid, false);
    assert.strictEqual(r.json.endedOn, null);
  });

  console.log('\npaid through Apple');

  const day = 86400000;
  const appleRow = (over = {}) => [{
    user_id: '80', original_transaction_id: '100', transaction_id: '100', environment: 'Production', product_id: 'com.hellomaal.app.membership.month',
    price_cents: 1499, currency: 'aud', started_at: new Date(Date.now() - day), purchased_at: new Date(Date.now() - day),
    expires_at: new Date(Date.now() + 29 * day), grace_until: null, revoked_at: null, auto_renews: true, renews_product_id: null, signed_at: new Date(), ...over,
  }];
  const form = { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } };

  await test('an Apple member can’t buy a second membership here, or be dropped by cancelling here', async () => {
    users.set(80, { plan: 'member', stripe_customer_id: null });
    applePurchases.set(80, appleRow());
    const as = makeApp({ userId: 80, email: 'apple@example.test' });
    assert.strictEqual((await request(as, 'POST', '/billing/checkout', { body: 'plan=member', ...form })).location, '/app/settings/membership?billing=already');
    assert.deepStrictEqual([checkoutCreates, customerCreates], [[], []]);
    const cancel = await request(as, 'POST', '/billing/cancel', { body: '', ...form });
    assert.deepStrictEqual([cancel.status, cancel.json.code], [409, 'managed_by_apple']);
    await request(as, 'POST', '/billing/downgrade', { body: '', ...form });
    assert.strictEqual(users.get(80).plan, 'member');
    const m = (await request(as, 'GET', '/billing/membership')).json;
    assert.deepStrictEqual([m.paid, m.managedBy, m.price, m.paymentMethod, m.hasBilling, m.appStore.canBuy], [true, 'apple', '$14.99', 'Apple', false, false]);
  });

  await test('someone a household membership covers is offered nothing to buy', async () => {
    users.set(84, { plan: 'free', stripe_customer_id: null });
    const as = makeApp({ userId: 84, email: 'covered@example.test' });
    const access = require('../services/access');
    const apple = require('../services/app-store').appStore();
    const { forUser } = access; const { offerFor } = apple;
    const taken = [];
    apple.offerFor = (userId, email, paid) => { taken.push(paid); return offerFor(userId, email, paid); };
    for (const covered of [true, false]) {
      access.forUser = async () => ({ coveredByFamily: covered });
      const m = (await request(as, 'GET', '/billing/membership')).json;
      assert.deepStrictEqual([m.paid, m.coveredByFamily], [false, covered]);
    }
    access.forUser = async () => ({ coveredByFamily: true });
    const opened = checkoutCreates.length;
    assert.match((await request(as, 'POST', '/billing/checkout', { body: 'plan=member', ...form })).location, /billing=already/);
    assert.strictEqual(checkoutCreates.length, opened);
    access.forUser = forUser; apple.offerFor = offerFor;
    assert.deepStrictEqual(taken, [true, false]);
  });

  await test('while Apple retries a failed card there is no access, and no second membership to buy', async () => {
    users.set(83, { plan: 'free', stripe_customer_id: null });
    applePurchases.set(83, appleRow({ expires_at: new Date(Date.now() - 20 * day), in_billing_retry: true }));
    const as = makeApp({ userId: 83, email: 'apple@example.test' });
    // Selling in the app is off in these tests, so look at what the offer is told.
    const apple = require('../services/app-store').appStore();
    const { offerFor } = apple;
    let taken;
    apple.offerFor = (userId, email, paid) => { taken = paid; return offerFor(userId, email, paid); };
    const m = (await request(as, 'GET', '/billing/membership')).json;
    apple.offerFor = offerFor;
    assert.deepStrictEqual([m.paid, m.managedBy, m.pastDue, taken], [false, 'apple', true, true]);
    assert.match((await request(as, 'POST', '/billing/checkout', { body: 'plan=member', ...form })).location, /billing=already/);
    assert.deepStrictEqual(checkoutCreates, []);
    // Apple gave up, or they cancelled: they can join here.
    applePurchases.set(83, appleRow({ expires_at: new Date(Date.now() - 20 * day), in_billing_retry: false }));
    assert.strictEqual((await request(as, 'GET', '/billing/membership')).json.managedBy, null);
    await request(as, 'POST', '/billing/checkout', { body: 'plan=member', ...form });
    assert.strictEqual(checkoutCreates.length, 1);
  });

  await test('paid on the website but not switched on yet: the app offers nothing', async () => {
    process.env.APP_STORE_BILLING = 'on'; process.env.APP_STORE_APPLE_ID = '1234567890';
    try {
      users.set(84, { plan: 'free', stripe_customer_id: 'cus_84' });
      subscriptions.set('sub_84', sub('sub_84', 'cus_84', 'active', { amount: 14990 }));
      users.set(85, { plan: 'free', stripe_customer_id: 'cus_gone' }); // Stripe can't say
      for (const userId of [84, 85]) {
        const m = (await request(makeApp({ userId, email: 'x@example.test' }), 'GET', '/billing/membership')).json;
        assert.deepStrictEqual([m.appStore.available, m.appStore.canBuy, m.appStore.accountToken], [true, false, null]);
      }
    } finally { delete process.env.APP_STORE_BILLING; delete process.env.APP_STORE_APPLE_ID; }
  });

  await test('a Stripe membership ending leaves an Apple one alone', async () => {
    users.set(81, { plan: 'member', stripe_customer_id: 'cus_81' });
    applePurchases.set(81, appleRow());
    await sendEvent(app, { id: 'evt_81', type: 'customer.subscription.deleted', data: { object: sub('sub_81', 'cus_81', 'canceled') } });
    assert.strictEqual(users.get(81).plan, 'member');
    applePurchases.set(81, appleRow({ revoked_at: new Date() }));
    await sendEvent(app, { id: 'evt_81b', type: 'customer.subscription.updated', data: { object: sub('sub_81', 'cus_81', 'unpaid') } });
    assert.strictEqual(users.get(81).plan, 'free');
  });

  await test('someone paying twice sees the website membership, which they can cancel here', async () => {
    users.set(82, { plan: 'member', stripe_customer_id: 'cus_82' });
    applePurchases.set(82, appleRow());
    subscriptions.set('sub_82', { ...sub('sub_82', 'cus_82', 'active', { amount: 14990 }), current_period_end: Math.floor(Date.now() / 1000) + 86400, default_payment_method: { card: { brand: 'visa', last4: '4242' } } });
    const as = makeApp({ userId: 82 });
    const m = (await request(as, 'GET', '/billing/membership')).json;
    assert.deepStrictEqual([m.managedBy, m.paymentMethod], ['stripe', 'Visa ending 4242']);
    assert.strictEqual((await request(as, 'POST', '/billing/cancel', { body: '', ...form })).json.outcome, 'cancel_scheduled');
  });

  console.log('\nbilling switch: monthly and yearly');

  const switchTo = (interval, userId = 34) => request(makeApp({ userId }), 'POST', '/billing/switch', {
    body: `interval=${interval}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  const monthly = (over = {}) => {
    const s = { ...sub('sub_34', 'cus_34', 'active', { amount: 1499, interval: 'month' }), current_period_end: Math.floor(Date.now() / 1000) + 86400, ...over };
    s.items.data[0].id = 'si_34';
    users.set(34, { plan: 'member', stripe_customer_id: 'cus_34' });
    subscriptions.set('sub_34', s);
    return s;
  };

  await test('monthly to yearly starts at the renewal date, with nothing charged today', async () => {
    const s = monthly();
    assert.strictEqual((await switchTo('year')).status, 200);
    assert.deepStrictEqual(productCreates.map((p) => p.id), ['hellomaal-membership']);
    const [[id, params]] = subscriptionUpdates;
    assert.strictEqual(id, 'sub_34');
    assert.strictEqual(params.items[0].price_data.unit_amount, 14990);
    assert.strictEqual(params.trial_end, s.current_period_end);
    assert.strictEqual(params.proration_behavior, 'none');
  });

  await test('asking for the billing they already have changes nothing', async () => {
    monthly();
    assert.strictEqual((await switchTo('month')).status, 200);
    assert.deepStrictEqual(subscriptionUpdates, []);
  });

  await test('switching is refused when signed out, for a made-up interval, or while cancelling', async () => {
    monthly({ cancel_at: Math.floor(Date.now() / 1000) + 86400 });
    assert.strictEqual((await switchTo('year')).status, 409);
    assert.strictEqual((await switchTo('week')).status, 400);
    assert.strictEqual((await switchTo('year', undefined)).status, 409);
    assert.strictEqual((await request(makeApp({}), 'POST', '/billing/switch')).status, 401);
    assert.deepStrictEqual(subscriptionUpdates, []);
  });

  console.log('\nbilling success/status: no replay of an old session (HEL-185)');

  const oldSession = { id: 'cs_old', customer: 'cus_40', subscription: 'sub_40', payment_status: 'paid', status: 'complete', metadata: { userId: '40', plan: 'member' } };

  await test('/billing/success refuses a paid session whose subscription has ended', async () => {
    users.set(40, { plan: 'free', stripe_customer_id: 'cus_40' });
    sessions.set('cs_old', oldSession);
    subscriptions.set('sub_40', sub('sub_40', 'cus_40', 'canceled'));
    const r = await request(makeApp({ userId: 40 }), 'GET', '/billing/success?session_id=cs_old');
    assert.strictEqual(r.status, 302);
    assert.strictEqual(r.location, '/app/settings/membership?billing=error');
    assert.strictEqual(users.get(40).plan, 'free');
  });

  await test('/billing/status refuses a paid session whose subscription has ended', async () => {
    users.set(40, { plan: 'free', stripe_customer_id: 'cus_40' });
    sessions.set('cs_old', oldSession);
    subscriptions.set('sub_40', sub('sub_40', 'cus_40', 'canceled'));
    const r = await request(makeApp({ userId: 40 }), 'GET', '/billing/status?session_id=cs_old');
    assert.strictEqual(r.status, 200);
    assert.notStrictEqual(r.json.state, 'active');
    assert.strictEqual(users.get(40).plan, 'free');
  });

  await test('/billing/success and /billing/status still activate a live subscription', async () => {
    users.set(40, { plan: 'free', stripe_customer_id: null });
    sessions.set('cs_old', oldSession);
    subscriptions.set('sub_40', sub('sub_40', 'cus_40', 'active'));
    const r = await request(makeApp({ userId: 40 }), 'GET', '/billing/status?session_id=cs_old');
    assert.strictEqual(r.json.state, 'active');
    assert.strictEqual(users.get(40).plan, 'member');
    users.get(40).plan = 'free';
    const s = await request(makeApp({ userId: 40 }), 'GET', '/billing/success?session_id=cs_old');
    assert.strictEqual(s.location, '/app/settings/membership?billing=success&plan=member');
    assert.strictEqual(users.get(40).plan, 'member');
  });

  console.log('\nbilling: planForSubscription (pure)');

  await test('maps subscription prices to plans, legacy plans included', async () => {
    const f = billing.planForSubscription;
    assert.strictEqual(f(sub('s', 'c', 'active')), 'member');
    assert.strictEqual(f(sub('s', 'c', 'active', { amount: 1499, interval: 'month' })), 'member');
    assert.strictEqual(f(sub('s', 'c', 'active', { amount: 14990, interval: 'year' })), 'member');
    assert.strictEqual(f(sub('s', 'c', 'active', { amount: 4999, interval: 'year' })), 'member', 'old $49.99/yr members');
    assert.strictEqual(f(sub('s', 'c', 'active', { amount: 4999, interval: 'month' })), null);
    assert.strictEqual(f(sub('s', 'c', 'active', { amount: 2000, interval: 'month' })), 'pro');
    assert.strictEqual(f(sub('s', 'c', 'active', { amount: 20000, interval: 'year' })), 'pro');
    assert.strictEqual(f(sub('s', 'c', 'active', { amount: 20000, interval: 'month' })), 'max');
    assert.strictEqual(f(sub('s', 'c', 'active', { amount: 200000, interval: 'year' })), 'max');
    assert.strictEqual(f(sub('s', 'c', 'active', { amount: 999 })), null);
    assert.strictEqual(f(sub('s', 'c', 'active', { amount: 999, metadata: { plan: 'MAX' } })), 'max');
    assert.strictEqual(f(sub('s', 'c', 'active', { metadata: { plan: 'free' } })), 'member', 'metadata only counts if it names a plan');
    assert.strictEqual(f(null), null);
  });

  console.log('\nbilling webhook: each event id is handled once (HEL-243)');

  const renewal = (id) => ({ id, type: 'invoice.payment_succeeded', data: { object: invoice('cus_60', 'sub_60') } });
  const member60 = () => {
    users.set(60, { plan: 'member', stripe_customer_id: 'cus_60' });
    subscriptions.set('sub_60', sub('sub_60', 'cus_60', 'active'));
  };

  await test('a redelivered event is acknowledged without running the handler again', async () => {
    member60();
    const first = await sendEvent(app, renewal('evt_dup'));
    assert.strictEqual(first.status, 200);
    assert.strictEqual(renewalsCounted, 1);
    const callsAfterFirst = planCalls.length;
    const again = await sendEvent(app, renewal('evt_dup'));
    assert.strictEqual(again.status, 200);
    assert.deepStrictEqual(again.json, { received: true, duplicate: true });
    assert.strictEqual(renewalsCounted, 1, 'the renewal must not be counted twice');
    assert.strictEqual(planCalls.length, callsAfterFirst, 'no second plan write');
  });

  await test('a different event id for the same invoice is still handled', async () => {
    member60();
    await sendEvent(app, renewal('evt_a'));
    await sendEvent(app, renewal('evt_b'));
    assert.strictEqual(renewalsCounted, 2);
  });

  await test('a failed handler returns 500 and the retry of the same event is handled', async () => {
    member60();
    failNextPlanWrite = true;
    const failedTry = await sendEvent(app, renewal('evt_retry'));
    assert.strictEqual(failedTry.status, 500);
    assert.strictEqual(renewalsCounted, 0);
    const retry = await sendEvent(app, renewal('evt_retry'));
    assert.strictEqual(retry.status, 200);
    assert.deepStrictEqual(retry.json, { received: true }, 'the retry runs the handler; it is not a duplicate');
    assert.strictEqual(renewalsCounted, 1);
  });

  await test('an event already being handled is refused with 409 so Stripe retries', async () => {
    member60();
    eventRows.set('evt_busy', { processed: false, inFlight: true });
    const r = await sendEvent(app, renewal('evt_busy'));
    assert.strictEqual(r.status, 409);
    assert.strictEqual(renewalsCounted, 0);
    assert.strictEqual(planCalls.length, 0);
  });

  await test('the event store being down does not stop the event being handled', async () => {
    member60();
    eventStoreDown = true;
    const r = await sendEvent(app, renewal('evt_nostore'));
    assert.strictEqual(r.status, 200);
    assert.strictEqual(renewalsCounted, 1);
  });

  await test('a forged event never reaches the event store', async () => {
    const r = await sendEvent(app, renewal('evt_forged'), 'forged');
    assert.strictEqual(r.status, 400);
    assert.strictEqual(eventRows.size, 0);
  });

  console.log('\nbilling checkout: idempotency key (HEL-243)');

  const checkout = (userId) => request(makeApp({ userId, email: 'member@example.test' }), 'POST', '/billing/checkout', {
    body: 'plan=member', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });

  await test('a double-clicked checkout sends Stripe the same idempotency key', async () => {
    users.set(70, { plan: 'free', stripe_customer_id: null });
    const realNow = Date.now;
    Date.now = () => 1_800_000_030_000; // fixed, mid-window
    try { await checkout(70); await checkout(70); } finally { Date.now = realNow; }
    assert.strictEqual(checkoutOptions.length, 2);
    assert.match(checkoutOptions[0].idempotencyKey, /^checkout-[0-9a-f]{64}$/);
    assert.strictEqual(checkoutOptions[0].idempotencyKey, checkoutOptions[1].idempotencyKey);
  });

  await test('the key differs per member, per parameter set and per minute', async () => {
    const key = billing.checkoutIdempotencyKey;
    const t = 1_800_000_030_000;
    const a = { metadata: { userId: '1', plan: 'member' }, line_items: [{ price_data: { unit_amount: 4999 } }] };
    const b = { metadata: { userId: '2', plan: 'member' }, line_items: [{ price_data: { unit_amount: 4999 } }] };
    const c = { metadata: { userId: '1', plan: 'member' }, line_items: [{ price_data: { unit_amount: 499 } }] };
    assert.strictEqual(key(a, t), key(a, t + 20_000), 'same minute, same key');
    assert.notStrictEqual(key(a, t), key(b, t), 'another member');
    assert.notStrictEqual(key(a, t), key(c, t), 'another price');
    assert.notStrictEqual(key(a, t), key(a, t + 60_000), 'a later attempt starts fresh');
    assert.ok(!key(a, t).includes('member'), 'the key is a hash, not readable parameters');
  });

  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
})();
