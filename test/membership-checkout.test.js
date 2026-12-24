'use strict';
// services/membership-checkout.js: one member can only end up with one
// membership. Fake Stripe and pool, no network or database.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const pool = require('../db/pool');
const { openCheckout, closeOpenSessions } = require('../services/membership-checkout');

const missing = (param) => Object.assign(new Error(`No such ${param}`), { code: 'resource_missing', param });

let saved; // users.stripe_customer_id for the one member
pool.query = async (sql, params) => {
  if (/^SELECT stripe_customer_id FROM users WHERE id = \$1/.test(sql)) return { rows: [{ stripe_customer_id: saved }] };
  if (/^UPDATE users SET stripe_customer_id/.test(sql)) {
    if (saved === params[2]) saved = params[0];
    return { rows: [] };
  }
  throw new Error('Unexpected query: ' + sql);
};

function fakeStripe() {
  const s = { customers: new Set(), sessions: new Map(), subs: [], byKey: new Map(), clock: 100, beforeExpire: null };
  const once = (key, make) => {
    if (!s.byKey.has(key)) s.byKey.set(key, make());
    return s.byKey.get(key);
  };
  s.api = {
    customers: {
      create: async (_params, { idempotencyKey }) => once(idempotencyKey, () => {
        const id = `cus_${s.customers.size + 1}`;
        s.customers.add(id);
        return { id };
      }),
    },
    subscriptions: {
      list: async ({ customer }) => {
        if (!s.customers.has(customer)) throw missing('customer');
        return { data: s.subs.filter((x) => x.customer === customer), has_more: false };
      },
    },
    checkout: { sessions: {
      create: async (params, { idempotencyKey }) => {
        if (!s.customers.has(params.customer)) throw missing('customer');
        // Like Stripe, a repeated key returns the first answer as it was then.
        return { ...once(idempotencyKey, () => {
          const id = `cs_${s.sessions.size + 1}`;
          const session = { id, customer: params.customer, interval: params.interval, status: 'open', created: s.clock++, url: `https://checkout.test/${id}` };
          s.sessions.set(id, session);
          return { ...session };
        }) };
      },
      list: async ({ customer, status }) => ({ data: [...s.sessions.values()].filter((x) => x.customer === customer && x.status === status) }),
      expire: async (id) => {
        if (s.beforeExpire) s.beforeExpire(id);
        const session = s.sessions.get(id);
        if (session.status !== 'open') throw new Error('Only open sessions can be expired');
        session.status = 'expired';
      },
      retrieve: async (id) => s.sessions.get(id),
    } },
  };
  s.pay = (id) => {
    const session = s.sessions.get(id);
    session.status = 'complete';
    s.subs.push({ id: `sub_${id}`, customer: session.customer, status: 'active', created: s.clock++ });
  };
  s.open = () => [...s.sessions.values()].filter((x) => x.status === 'open').map((x) => x.id);
  return s;
}

const checkout = (s, interval) => openCheckout(s.api, {
  userId: 7, email: 'member@example.invalid',
  buildParams: (customer) => ({ customer, interval }),
  idempotencyKey: (params) => `checkout-${JSON.stringify(params)}`,
});

let s;
beforeEach(() => { saved = null; s = fakeStripe(); });

test('the customer is created and saved before the first checkout', async () => {
  const { url } = await checkout(s, 'year');
  assert.equal(url, 'https://checkout.test/cs_1');
  assert.equal(saved, 'cus_1');
});

test('a second tab closes the first, so only one can be paid', async () => {
  await checkout(s, 'year');
  const second = await checkout(s, 'month');
  assert.equal(second.url, 'https://checkout.test/cs_2');
  assert.deepEqual(s.open(), ['cs_2']);
  assert.equal(s.customers.size, 1, 'both belong to the same customer');
});

test('two tabs opened at the same moment leave one payable checkout', async () => {
  await Promise.all([checkout(s, 'year'), checkout(s, 'month')]);
  assert.equal(s.customers.size, 1);
  assert.equal(s.open().length, 1);
});

test('someone who already has a membership is not sent to pay again', async () => {
  await checkout(s, 'year');
  s.pay('cs_1');
  const r = await checkout(s, 'month');
  assert.equal(r.url, undefined);
  assert.equal(r.existing.id, 'sub_cs_1');
  assert.equal(s.sessions.size, 1, 'no new checkout was opened');
});

test('the first tab being paid while the second opens leaves nothing payable', async () => {
  await checkout(s, 'year');
  s.beforeExpire = (id) => { if (id === 'cs_1' && s.sessions.get(id).status === 'open') s.pay(id); };
  const r = await checkout(s, 'month');
  assert.equal(r.existing.id, 'sub_cs_1');
  assert.deepEqual(s.open(), []);
});

test('an older tab that cannot be closed stops the new checkout', async () => {
  await checkout(s, 'year');
  s.beforeExpire = () => { throw new Error('stripe down'); };
  await assert.rejects(checkout(s, 'month'), /stripe down/);
});

test('yearly, monthly, then yearly again opens a working checkout, not the closed one', async () => {
  await checkout(s, 'year');
  await checkout(s, 'month');
  const again = await checkout(s, 'year');
  assert.equal(again.url, 'https://checkout.test/cs_3');
  assert.deepEqual(s.open(), ['cs_3']);
});

test('an ended membership can join again on the same customer', async () => {
  await checkout(s, 'year');
  s.pay('cs_1');
  s.subs[0].status = 'canceled';
  s.byKey.clear(); // the idempotency key is good for a minute only
  assert.ok((await checkout(s, 'year')).url);
  assert.equal(saved, 'cus_1');
});

test('a saved customer Stripe no longer has is replaced', async () => {
  saved = 'cus_from_the_sandbox';
  assert.ok((await checkout(s, 'year')).url);
  assert.equal(saved, 'cus_1');
});

test('closeOpenSessions leaves nothing to pay (account deletion)', async () => {
  await checkout(s, 'year');
  await closeOpenSessions(s.api, 'cus_1');
  assert.deepEqual(s.open(), []);
});
