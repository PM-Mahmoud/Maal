'use strict';
// Deterministic tests for the Aikido billing/referral/erasure fixes. No
// database, Stripe or bucket: pool, Stripe and storage are in-memory fakes.
//
// Covers: duplicate referral reward race, per-code invite cap race, refund
// revoking an unused reward (and its Stripe discount), downgrade cancelling
// every live subscription, account deletion failing closed (no Stripe, Stripe
// error, bucket error) and the legacy delete endpoint using the same service.

const assert = require('assert');
const path = require('path');
const express = require('express');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.stack || e.message}`); failed++; }
}
const quiet = { error() {}, log() {} };
const origErr = console.error; const origLog = console.log;

// ─── In-memory pool with advisory locks, for db/referrals.js ────────────────
function makeReferralPool() {
  const state = { referrals: [], rewards: [], users: [], nextId: 1 };
  const locks = new Map(); // key -> promise chain tail
  const pool = {
    state,
    async connect() {
      let release = null;
      const held = [];
      const client = {
        async query(sql, params = []) {
          sql = sql.replace(/\s+/g, ' ').trim();
          if (sql === 'BEGIN ISOLATION LEVEL READ COMMITTED') return {};
          if (sql === 'COMMIT' || sql === 'ROLLBACK') { held.splice(0).forEach((r) => r()); return {}; }
          if (/pg_advisory_xact_lock/.test(sql)) {
            const key = params.join(':');
            const prev = locks.get(key) || Promise.resolve();
            let done; const mine = new Promise((r) => { done = r; });
            locks.set(key, prev.then(() => mine));
            await prev;
            held.push(done);
            return {};
          }
          // Yield so interleavings would show up if locking were missing.
          await new Promise((r) => setImmediate(r));
          if (/SELECT COUNT\(\*\)::int AS n FROM referrals WHERE code/.test(sql)) {
            return { rows: [{ n: state.referrals.filter((r) => r.code === params[0]).length }] };
          }
          if (/FROM referral_codes c JOIN users u/.test(sql)) {
            return { rows: [{ user_id: 5, code: params[0], referrer_email: 'referrer@example.invalid',
              signups: state.referrals.filter((r) => r.code === params[0]).length }] };
          }
          if (/^INSERT INTO users/.test(sql)) {
            const row = { id: 5000 + state.users.length, email: params[0], name: params[1], provider: params[3] };
            state.users.push(row);
            return { rows: [row] };
          }
          if (/^INSERT INTO referrals/.test(sql)) {
            if (state.referrals.some((r) => r.referred === params[1])) return { rowCount: 0 };
            state.referrals.push({ referrer: params[0], referred: params[1], code: params[2], status: 'signed_up' });
            return { rowCount: 1 };
          }
          if (/AS paid, .*AS rewards, EXISTS/.test(sql)) {
            const id = params[0];
            const rw = state.rewards.filter((r) => r.referrer === id);
            return { rows: [{
              paid: state.referrals.filter((r) => r.referrer === id && r.status === 'paid').length,
              rewards: rw.length,
              open_reward: rw.some((r) => ['pending', 'applied'].includes(r.status)),
            }] };
          }
          if (/AS paid, .*AS rewards$/.test(sql)) {
            const id = params[0];
            return { rows: [{
              paid: state.referrals.filter((r) => r.referrer === id && r.status === 'paid').length,
              rewards: state.rewards.filter((r) => r.referrer === id).length,
            }] };
          }
          if (/^INSERT INTO referral_rewards/.test(sql)) {
            const row = { id: state.nextId++, referrer: params[0], status: 'pending', sub: null };
            state.rewards.push(row);
            return { rows: [{ id: row.id }] };
          }
          if (/^SELECT id, status, stripe_subscription_id FROM referral_rewards/.test(sql)) {
            const open = state.rewards.filter((r) => r.referrer === params[0] && ['pending', 'applied'].includes(r.status));
            const r = open[open.length - 1];
            return { rows: r ? [{ id: r.id, status: r.status, stripe_subscription_id: r.sub }] : [] };
          }
          if (/^DELETE FROM referral_rewards/.test(sql)) {
            state.rewards = state.rewards.filter((r) => r.id !== params[0]);
            return { rowCount: 1 };
          }
          throw new Error('unexpected SQL: ' + sql);
        },
        release() { held.splice(0).forEach((r) => r()); },
      };
      return client;
    },
    async query(sql, params = []) {
      sql = sql.replace(/\s+/g, ' ').trim();
      if (/^UPDATE referrals SET status = 'paid'/.test(sql)) {
        const r = state.referrals.find((x) => x.referred === params[0] && x.status === 'signed_up');
        if (!r) return { rows: [] };
        r.status = 'paid';
        return { rows: [{ referrer_user_id: r.referrer }] };
      }
      if (/^UPDATE referrals SET status = 'refunded'/.test(sql)) {
        const r = state.referrals.find((x) => x.referred === params[0] && x.status === 'paid');
        if (!r) return { rows: [] };
        r.status = 'refunded';
        return { rows: [{ referrer_user_id: r.referrer }] };
      }
      throw new Error('unexpected pool SQL: ' + sql);
    },
  };
  return pool;
}

function stubModule(rel, exports) {
  const file = path.resolve(__dirname, rel);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

(async () => {
  // ═══ Referrals ══════════════════════════════════════════════════════════
  const refPool = makeReferralPool();
  stubModule('../db/pool.js', refPool);
  const db = require('../db/referrals');
  const svc = require('../services/referrals');
  const rules = require('../lib/referrals');

  console.log('\nreferral reward race');
  await test('concurrent grants issue exactly one reward', async () => {
    refPool.state.referrals = [1, 2, 3].map((n) => ({ referrer: 99, referred: n, code: 'AAAAAAAA', status: 'paid' }));
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => db.grantRewardIfDue(99)));
    assert.strictEqual(results.filter(Boolean).length, 1);
    assert.strictEqual(refPool.state.rewards.length, 1);
  });
  await test('no reward is granted below the threshold', async () => {
    refPool.state.rewards = [];
    refPool.state.referrals = [1, 2].map((n) => ({ referrer: 99, referred: n, code: 'AAAAAAAA', status: 'paid' }));
    assert.strictEqual(await db.grantRewardIfDue(99), null);
  });

  console.log('\nper-code invite cap race');
  await test('concurrent sign-ups never exceed MAX_INVITE_SIGNUPS for a code', async () => {
    refPool.state.referrals = [];
    const attempts = rules.MAX_INVITE_SIGNUPS + 15;
    const out = await Promise.all(Array.from({ length: attempts }, (_, i) => db.recordSignup(5, 1000 + i, 'BBBBBBBB')));
    assert.strictEqual(out.filter(Boolean).length, rules.MAX_INVITE_SIGNUPS);
    assert.strictEqual(refPool.state.referrals.length, rules.MAX_INVITE_SIGNUPS);
  });
  await test('referral-gated signups cannot create more accounts than the cap, even when every one passed the pre-check', async () => {
    const waitlist = require('../services/waitlist-access');
    refPool.state.users = [];
    refPool.state.referrals = Array.from({ length: rules.MAX_INVITE_SIGNUPS - 2 }, (_, i) => ({
      referrer: 5, referred: 100 + i, code: 'CCCCCCCC', status: 'signed_up',
    }));
    // Every request validated the invite while two places were free (the gate check
    // happens before the account exists), then all create their account at once.
    const access = { referral: { user_id: 5, code: 'CCCCCCCC' } };
    const out = await Promise.all(Array.from({ length: 8 }, (_, i) => waitlist.createSignupUser(
      { session: { referralCode: 'CCCCCCCC' } },
      { email: `new${i}@example.invalid`, name: 'Fixture', provider: 'credentials' },
      access,
    )));
    assert.strictEqual(out.filter(Boolean).length, 2);
    assert.strictEqual(refPool.state.users.length, 2, 'no account may exist without a recorded referral');
    assert.strictEqual(refPool.state.referrals.filter((r) => r.code === 'CCCCCCCC').length, rules.MAX_INVITE_SIGNUPS);
    // Each created account is the one credited to the code.
    for (const u of refPool.state.users) {
      assert.ok(refPool.state.referrals.some((r) => r.referred === u.id));
    }
  });
  await test('the same account is not linked twice', async () => {
    refPool.state.referrals = [];
    assert.strictEqual(await db.recordSignup(5, 1, 'BBBBBBBB'), true);
    assert.strictEqual(await db.recordSignup(5, 1, 'BBBBBBBB'), false);
  });

  console.log('\nrefund revokes an unused reward');
  function stripeWithDiscounts(discounts) {
    const calls = [];
    return {
      calls,
      subscriptions: {
        retrieve: async (id, opts) => { calls.push(['retrieve', id, opts]); return { id, discounts }; },
        update: async (id, p) => { calls.push(['update', id, p]); return {}; },
      },
    };
  }
  await test('pending reward is deleted when a refund drops the referrer below the threshold', async () => {
    refPool.state.rewards = [{ id: 1, referrer: 7, status: 'pending', sub: null }];
    refPool.state.referrals = [1, 2, 3].map((n) => ({ referrer: 7, referred: n, code: 'CCCCCCCC', status: 'paid' }));
    console.log = () => {};
    await svc.onRefund(2, null);
    console.log = origLog;
    assert.strictEqual(refPool.state.rewards.length, 0);
    assert.strictEqual(refPool.state.referrals.find((r) => r.referred === 2).status, 'refunded');
  });
  await test('applied reward: our coupon is removed from the Stripe subscription, other discounts kept', async () => {
    refPool.state.rewards = [{ id: 1, referrer: 7, status: 'applied', sub: 'sub_1' }];
    refPool.state.referrals = [1, 2, 3].map((n) => ({ referrer: 7, referred: n, code: 'CCCCCCCC', status: 'paid' }));
    const stripe = stripeWithDiscounts([
      { id: 'di_ours', source: { type: 'coupon', coupon: svc.RENEWAL_COUPON_ID } },
      { id: 'di_other', source: { type: 'coupon', coupon: 'something-else' } },
    ]);
    console.log = () => {};
    await svc.onRefund(3, stripe);
    console.log = origLog;
    assert.strictEqual(refPool.state.rewards.length, 0);
    assert.deepStrictEqual(stripe.calls[0], ['retrieve', 'sub_1', { expand: ['discounts'] }]);
    assert.deepStrictEqual(stripe.calls[1], ['update', 'sub_1', { discounts: [{ discount: 'di_other' }] }]);
  });
  await test('applied reward: clears discounts when the only coupon is the expanded referral coupon', async () => {
    refPool.state.rewards = [{ id: 1, referrer: 7, status: 'applied', sub: 'sub_1' }];
    refPool.state.referrals = [1, 2, 3].map((n) => ({ referrer: 7, referred: n, code: 'CCCCCCCC', status: 'paid' }));
    const stripe = stripeWithDiscounts([
      { id: 'di_ours', source: { type: 'coupon', coupon: { id: svc.RENEWAL_COUPON_ID } } },
    ]);
    console.log = () => {};
    await svc.onRefund(3, stripe);
    console.log = origLog;
    assert.strictEqual(refPool.state.rewards.length, 0);
    assert.deepStrictEqual(stripe.calls[1], ['update', 'sub_1', { discounts: '' }]);
  });
  await test('applied reward: the legacy $45 coupon (new discount shape) and the older discount shape are both removed', async () => {
    refPool.state.rewards = [{ id: 1, referrer: 7, status: 'applied', sub: 'sub_1' }];
    refPool.state.referrals = [1, 2, 3].map((n) => ({ referrer: 7, referred: n, code: 'CCCCCCCC', status: 'paid' }));
    const stripe = stripeWithDiscounts([
      { id: 'di_legacy', source: { type: 'coupon', coupon: 'maal-referral-renewal-4500' } },
      { id: 'di_old_shape', coupon: { id: svc.RENEWAL_COUPON_ID } },
      { id: 'di_other', source: { type: 'coupon', coupon: 'something-else' } },
    ]);
    console.log = () => {};
    await svc.onRefund(3, stripe);
    console.log = origLog;
    assert.deepStrictEqual(stripe.calls[1], ['update', 'sub_1', { discounts: [{ discount: 'di_other' }] }]);
  });
  await test('Stripe failure keeps the reward (nothing half-revoked)', async () => {
    refPool.state.rewards = [{ id: 1, referrer: 7, status: 'applied', sub: 'sub_1' }];
    refPool.state.referrals = [1, 2, 3].map((n) => ({ referrer: 7, referred: n, code: 'CCCCCCCC', status: 'paid' }));
    const stripe = { subscriptions: { retrieve: async () => { throw new Error('stripe down'); }, update: async () => {} } };
    console.error = () => {};
    await svc.onRefund(1, stripe);
    console.error = origErr;
    assert.strictEqual(refPool.state.rewards.length, 1);
  });
  await test('a reward already used on a renewal is not clawed back', async () => {
    refPool.state.rewards = [{ id: 1, referrer: 7, status: 'used', sub: 'sub_1' }];
    refPool.state.referrals = [1, 2, 3].map((n) => ({ referrer: 7, referred: n, code: 'CCCCCCCC', status: 'paid' }));
    await svc.onRefund(1, null);
    assert.strictEqual(refPool.state.rewards.length, 1);
  });
  await test('a refund that leaves the referrer still above the threshold keeps the reward', async () => {
    refPool.state.rewards = [{ id: 1, referrer: 7, status: 'pending', sub: null }];
    refPool.state.referrals = [1, 2, 3, 4].map((n) => ({ referrer: 7, referred: n, code: 'CCCCCCCC', status: 'paid' }));
    await svc.onRefund(4, null);
    assert.strictEqual(refPool.state.rewards.length, 1);
  });

  // ═══ Account deletion (canonical service) ═══════════════════════════════
  delete require.cache[path.resolve(__dirname, '../db/pool.js')];
  const { deleteAccount } = require('../services/account-deletion');

  function delPool({ customerId = null, keys = [] } = {}) {
    const calls = [];
    return {
      calls,
      async query(sql, params) {
        sql = sql.replace(/\s+/g, ' ').trim();
        calls.push(sql);
        if (/^SELECT stripe_customer_id FROM users/.test(sql)) return { rows: [{ stripe_customer_id: customerId }] };
        if (/FROM vault_files/.test(sql)) return { rows: keys.map((k) => ({ storage_key: k })) };
        if (/^DELETE FROM users/.test(sql)) return { rowCount: 1, rows: [] };
        if (/DELETE FROM session/.test(sql)) return { rowCount: 0, rows: [] };
        throw new Error('unexpected SQL: ' + sql);
      },
    };
  }
  const deleted = (p) => p.calls.some((c) => /^DELETE FROM users/.test(c));

  console.log('\naccount deletion fails closed');
  await test('Stripe customer on record but Stripe unavailable: refuses, deletes nothing', async () => {
    const pool = delPool({ customerId: 'cus_1' });
    await assert.rejects(() => deleteAccount(3, { pool, stripe: null, storage: null, log: quiet }), (e) => e.code === 'billing_cancel_failed');
    assert.ok(!deleted(pool));
  });
  await test('cancels every live subscription across pages', async () => {
    const pool = delPool({ customerId: 'cus_1' });
    const cancelled = [];
    const pages = {
      undefined: { data: [{ id: 's1', status: 'active' }, { id: 's2', status: 'canceled' }], has_more: true },
      s2: { data: [{ id: 's3', status: 'trialing' }, { id: 's4', status: 'past_due' }], has_more: false },
    };
    const stripe = { checkout: { sessions: { list: async () => ({ data: [] }) } }, subscriptions: {
      list: async (a) => pages[a.starting_after],
      cancel: async (id) => { cancelled.push(id); },
    } };
    const r = await deleteAccount(3, { pool, stripe, storage: null, log: quiet });
    assert.deepStrictEqual(cancelled, ['s1', 's3', 's4']);
    assert.strictEqual(r.subscriptionsCancelled, 3);
  });
  await test('no Stripe customer: deletes without Stripe', async () => {
    const pool = delPool();
    assert.strictEqual((await deleteAccount(3, { pool, stripe: null, storage: null, log: quiet })).deleted, true);
  });
  await test('a bucket failure refuses the deletion and the user row survives', async () => {
    const pool = delPool({ keys: ['a', 'b'] });
    const storage = { async deleteObject(k) { if (k === 'b') throw new Error('bucket down'); } };
    await assert.rejects(() => deleteAccount(3, { pool, stripe: null, storage, log: quiet }), (e) => e.code === 'storage_delete_failed');
    assert.ok(!deleted(pool));
  });
  await test('stored files but no object storage configured: refuses', async () => {
    const pool = delPool({ keys: ['a'] });
    await assert.rejects(() => deleteAccount(3, { pool, stripe: null, storage: null, log: quiet }), (e) => e.code === 'storage_delete_failed');
    assert.ok(!deleted(pool));
  });
  await test('files are removed from the bucket before the user row is deleted', async () => {
    const order = [];
    const pool = delPool({ keys: ['a'] });
    const q = pool.query.bind(pool);
    pool.query = async (s, p) => { if (/^DELETE FROM users/.test(s)) order.push('user'); return q(s, p); };
    const storage = { async deleteObject() { order.push('blob'); } };
    await deleteAccount(3, { pool, stripe: null, storage, log: quiet });
    assert.deepStrictEqual(order, ['blob', 'user']);
  });

  // ═══ Legacy delete endpoint uses the canonical service ═══════════════════
  console.log('\nlegacy POST /v1/account/deletion');
  const deletionCalls = [];
  let deletionResult = { deleted: true };
  let deletionError = null;
  stubModule('../services/account-deletion.js', {
    deleteAccount: async (id) => { deletionCalls.push(id); if (deletionError) throw deletionError; return deletionResult; },
  });
  stubModule('../db/collaboration.js', {});
  stubModule('../db/assets.js', {});
  stubModule('../db/financial-export.js', {});
  const collab = require('../services/collaboration');
  async function callLegacy() {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.session = { userId: 11, destroy: (cb) => cb() }; next(); });
    app.post('/del', collab.deleteAccountHandler);
    const server = app.listen(0);
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/del`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmation: 'DELETE MY ACCOUNT' }),
      });
      return { status: res.status, json: await res.json() };
    } finally { server.close(); }
  }
  await test('delegates to the canonical deletion service', async () => {
    const r = await callLegacy();
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(deletionCalls, [11]);
  });
  await test('billing failure returns 502 and does not report success', async () => {
    deletionError = Object.assign(new Error('x'), { code: 'billing_cancel_failed' });
    const r = await callLegacy();
    assert.strictEqual(r.status, 502);
    assert.ok(!r.json.ok);
  });
  await test('storage failure returns 502', async () => {
    deletionError = Object.assign(new Error('x'), { code: 'storage_delete_failed' });
    assert.strictEqual((await callLegacy()).status, 502);
    deletionError = null;
  });

  // ═══ Downgrade ═══════════════════════════════════════════════════════════
  console.log('\nPOST /billing/downgrade');
  const subs = [];
  const updates = [];
  const planCalls = [];
  stubModule('../db/users.js', { setUserPlan: async (id, p) => { planCalls.push([id, p]); } });
  stubModule('../db/pool.js', { query: async () => ({ rows: [{ stripe_customer_id: 'cus_1' }] }) });
  stubModule('../services/referrals.js', { onPaid() {}, onRenewalPaid() {}, onRefund() {} });
  const stripeFake = () => ({
    subscriptions: {
      list: async (a) => {
        const start = a.starting_after ? subs.findIndex((s) => s.id === a.starting_after) + 1 : 0;
        const data = subs.slice(start, start + 2); // tiny pages to exercise pagination
        return { data, has_more: start + 2 < subs.length };
      },
      update: async (id, p) => { updates.push([id, p]); },
    },
  });
  require.cache[require.resolve('stripe')] = { id: 'stripe', filename: require.resolve('stripe'), loaded: true, exports: stripeFake };
  process.env.STRIPE_SECRET_KEY = 'sk_test_fake_for_unit_tests';
  delete require.cache[path.resolve(__dirname, '../routes/billing.js')];
  const billing = require('../routes/billing');
  async function downgrade() {
    const app = express();
    app.use((req, _res, next) => { req.session = { userId: 5 }; next(); });
    app.use('/billing', billing);
    const server = app.listen(0);
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/billing/downgrade`, { method: 'POST', redirect: 'manual' });
      return res.headers.get('location');
    } finally { server.close(); }
  }
  const reset = () => { subs.length = 0; updates.length = 0; planCalls.length = 0; };

  await test('schedules cancellation for every live subscription, not just the first active page', async () => {
    reset();
    subs.push({ id: 'a', status: 'active' }, { id: 'b', status: 'trialing' }, { id: 'c', status: 'past_due' },
      { id: 'd', status: 'canceled' }, { id: 'e', status: 'active', cancel_at_period_end: true });
    const loc = await downgrade();
    assert.strictEqual(loc, '/app/settings/membership?billing=cancel_scheduled');
    assert.deepStrictEqual(updates.map((u) => u[0]).sort(), ['a', 'b', 'c']);
    assert.ok(updates.every((u) => u[1].cancel_at_period_end === true));
    assert.deepStrictEqual(planCalls, [], 'plan stays until the period ends');
  });
  await test('a trialing-only customer is not flipped to free while still subscribed', async () => {
    reset();
    subs.push({ id: 't', status: 'trialing' });
    assert.strictEqual(await downgrade(), '/app/settings/membership?billing=cancel_scheduled');
    assert.deepStrictEqual(planCalls, []);
  });
  await test('no live subscription: set to free', async () => {
    reset();
    subs.push({ id: 'x', status: 'canceled' });
    assert.strictEqual(await downgrade(), '/app/settings/membership?billing=downgraded');
    assert.deepStrictEqual(planCalls, [[5, 'free']]);
  });
  await test('a Stripe update failure reports an error, not success', async () => {
    reset();
    subs.push({ id: 'a', status: 'active' });
    const orig = stripeFake;
    require.cache[require.resolve('stripe')].exports = () => ({
      subscriptions: { list: async () => ({ data: subs, has_more: false }), update: async () => { throw new Error('boom'); } },
    });
    console.error = () => {};
    const loc = await downgrade();
    console.error = origErr;
    assert.strictEqual(loc, '/app/settings/membership?billing=error');
    require.cache[require.resolve('stripe')].exports = orig;
  });

  // ─── Settings › Membership JSON endpoints (Figma page 33) ──────────────────
  const feedbackRows = [];
  stubModule('../db/feedback.js', { addFeedback: async (id, message, page) => { feedbackRows.push({ id, message, page }); } });
  async function postJson(url, body, session = { userId: 5 }) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.session = session; next(); });
    app.use('/billing', billing);
    const server = app.listen(0);
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
      });
      return { status: res.status, body: await res.json() };
    } finally { server.close(); }
  }

  await test('POST /billing/cancel schedules every live subscription and saves the optional reason', async () => {
    reset(); feedbackRows.length = 0;
    subs.push({ id: 'a', status: 'active' }, { id: 'b', status: 'canceled' });
    const r = await postJson('/billing/cancel', { reason: 'too_expensive', details: 'Too pricey for me' });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.body, { ok: true, outcome: 'cancel_scheduled' });
    assert.deepStrictEqual(updates, [['a', { cancel_at_period_end: true }]]);
    await new Promise((res) => setImmediate(res));
    assert.strictEqual(feedbackRows.length, 1);
    assert.match(feedbackRows[0].message, /Reason: Too expensive/);
    assert.strictEqual(feedbackRows[0].page, 'membership:cancel');
  });
  await test('POST /billing/cancel ignores an unknown reason and saves nothing when no reason is given', async () => {
    reset(); feedbackRows.length = 0;
    subs.push({ id: 'a', status: 'active' });
    const r = await postJson('/billing/cancel', { reason: 'DROP TABLE' });
    assert.strictEqual(r.body.outcome, 'cancel_scheduled');
    await new Promise((res) => setImmediate(res));
    assert.strictEqual(feedbackRows.length, 0);
  });
  await test('POST /billing/cancel without a session is 401 JSON', async () => {
    const r = await postJson('/billing/cancel', {}, {});
    assert.strictEqual(r.status, 401);
  });
  await test('POST /billing/reactivate clears only the subscriptions set to end', async () => {
    reset();
    subs.push({ id: 'a', status: 'active', cancel_at_period_end: true }, { id: 'b', status: 'active' });
    const r = await postJson('/billing/reactivate');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(updates, [['a', { cancel_at_period_end: false }]]);
  });
  await test('POST /billing/reactivate with nothing ending is a 409, not a fake success', async () => {
    reset();
    subs.push({ id: 'b', status: 'active' });
    const r = await postJson('/billing/reactivate');
    assert.strictEqual(r.status, 409);
    assert.deepStrictEqual(updates, []);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
