'use strict';
// Memberships bought in the iPhone app: lib/app-store.js, services/app-store.js
// and routes/app-store.js. The signature check is Apple's real library, run
// against a certificate chain made here in Apple's shape, so forged, foreign
// and wrong-app data is refused for real. The database is an in-memory copy of
// db/app-store.js; its SQL is covered by test/app-store-db.test.js.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { test, beforeEach, after } = require('node:test');
const { KJUR } = require('jsrsasign');
const rules = require('../lib/app-store');
const { createAppStore } = require('../services/app-store');
const { appStoreSummary } = require('../lib/membership-summary');

const DAY = 86400000;
const { month: MONTH, year: YEAR } = rules.PRODUCT_IDS;

// ── A pretend Apple: root → intermediate → leaf, with Apple's two markers ──
function keyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { priv: privateKey.export({ type: 'pkcs8', format: 'pem' }), pub: publicKey.export({ type: 'spki', format: 'pem' }), key: privateKey };
}
function certificate({ subject, issuer, pub, signer, ca, marker }) {
  const cert = new KJUR.asn1.x509.Certificate({
    version: 3, serial: { int: crypto.randomInt(1, 1e9) }, issuer: { str: issuer }, subject: { str: subject },
    notbefore: '20200101000000Z', notafter: '20400101000000Z', sbjpubkey: pub, sigalg: 'SHA256withECDSA', cakey: signer,
    ext: [...(ca ? [{ extname: 'basicConstraints', cA: true, critical: true }] : []), ...(marker ? [{ extname: marker, extn: '0500' }] : [])],
  });
  return Buffer.from(cert.getEncodedHex(), 'hex');
}
function chain() {
  const root = keyPair(); const mid = keyPair(); const leaf = keyPair();
  const rootCert = certificate({ subject: '/CN=Test Root', issuer: '/CN=Test Root', pub: root.pub, signer: root.priv, ca: true });
  const midCert = certificate({ subject: '/CN=Test Mid', issuer: '/CN=Test Root', pub: mid.pub, signer: root.priv, ca: true, marker: '1.2.840.113635.100.6.2.1' });
  const leafCert = certificate({ subject: '/CN=Test Leaf', issuer: '/CN=Test Mid', pub: leaf.pub, signer: mid.priv, marker: '1.2.840.113635.100.6.11.1' });
  return { rootCert, x5c: [leafCert, midCert, rootCert].map((c) => c.toString('base64')), key: leaf.key };
}
const apple = chain();
const impostor = chain();
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
function sign(payload, by = apple) {
  const head = `${b64({ alg: 'ES256', x5c: by.x5c })}.${b64(payload)}`;
  return `${head}.${crypto.sign('sha256', Buffer.from(head), { key: by.key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

// ── In-memory stand-ins ──
const TOKENS = { 7: '11111111-1111-4111-8111-111111111111', 8: '22222222-2222-4222-8222-222222222222', 9: '99999999-9999-4999-8999-999999999999' };
let users; let saved; let stripeSubs; let stripeDown; let closed; let closeFails;
const db = {
  accountToken: async (id) => TOKENS[id],
  userForToken: async (t) => { const id = Object.keys(TOKENS).find((k) => TOKENS[k] === t); return id && users[id] ? Number(id) : null; },
  find: async (o) => saved.get(o) ?? null,
  settlePlan: async (id, { ended = [], except = null }) => {
    if (!users[id]) return 'gone';
    const live = [...saved.values()].some((r) => r.userId === Number(id) && r.originalTransactionId !== except && rules.isLive(r));
    const paid = ['member', 'pro', 'max'].includes(users[id].plan) && !ended.includes(users[id].plan);
    if (!paid) users[id].plan = live ? 'member' : 'free';
    return live ? 'active' : 'ended';
  },
  unpaidWithPurchase: async () => [...saved.values()].filter((r) => users[r.userId]?.plan === 'free' && rules.isLive(r)).map((r) => r.userId),
  listForUser: async (id) => [...saved.values()].filter((r) => r.userId === Number(id)),
  save: async (userId, row) => {
    const s = saved.get(row.originalTransactionId);
    const newer = !s || row.purchasedAt > s.purchasedAt;
    if (!newer && !(s.userId === Number(userId) && +row.purchasedAt === +s.purchasedAt && row.signedAt >= s.signedAt)) return false;
    const keep = s && !row.renewalKnown && s.transactionId === row.transactionId;
    saved.set(row.originalTransactionId, { ...row, userId: Number(userId), ...(keep ? { autoRenews: s.autoRenews, graceUntil: s.graceUntil, renewsProductId: s.renewsProductId, inBillingRetry: s.inBillingRetry } : {}) });
    return true;
  },
  lapsedMembers: async (cutoff) => [...new Set([...saved.values()].map((r) => r.userId))].filter((id) => users[id]?.plan === 'member'
    && [...saved.values()].filter((r) => r.userId === id).every((r) => (r.revokedAt || r.graceUntil || r.expiresAt) < cutoff)),
};
const pool = { query: async (_sql, [id]) => ({ rows: users[id] ? [users[id]] : [] }) };
const env = { APP_STORE_BILLING: 'on', APP_STORE_APPLE_ID: '1234567890', APP_STORE_SANDBOX_EMAILS: 'reviewer@example.invalid' };
const make = (over = {}) => createAppStore({
  db, pool, env, roots: { certificates: () => [apple.rootCert] }, onlineChecks: false,
  closeOpenSessions: async (_stripe, customer) => { closed.push(customer); if (closeFails) throw new Error('Stripe down'); },
  getStripe: () => (stripeDown ? null : {}),
  listLiveSubscriptions: async () => stripeSubs,
  log: { warn() {}, error() {}, log() {} }, ...over,
});
const store = make();

const now = Date.now();
const transaction = (over = {}) => ({
  bundleId: 'com.hellomaal.app', environment: 'Production', type: 'Auto-Renewable Subscription', inAppOwnershipType: 'PURCHASED',
  productId: MONTH, originalTransactionId: '100', transactionId: '100', appAccountToken: TOKENS[7],
  originalPurchaseDate: now - DAY, purchaseDate: now - DAY, expiresDate: now + 29 * DAY, signedDate: now - DAY,
  price: 14990, currency: 'AUD', ...over,
});
const renewal = (over = {}) => ({ originalTransactionId: '100', environment: 'Production', autoRenewStatus: 1, autoRenewProductId: MONTH, productId: MONTH, signedDate: now, ...over });
function notification(tx, renew, { type = 'DID_RENEW', at = now, by = apple, data = {} } = {}) {
  return sign({
    notificationType: type, notificationUUID: crypto.randomUUID(), version: '2.0', signedDate: at,
    data: { appAppleId: 1234567890, bundleId: 'com.hellomaal.app', environment: 'Production', ...(tx ? { signedTransactionInfo: sign(tx, by) } : {}), ...(renew ? { signedRenewalInfo: sign(renew, by) } : {}), ...data },
  }, by);
}
const refuses = (promise, code) => assert.rejects(promise, (e) => e.code === code);

beforeEach(() => {
  users = {
    7: { plan: 'free', email: 'a@example.invalid', stripe_customer_id: null },
    8: { plan: 'free', email: 'b@example.invalid', stripe_customer_id: null },
    20: { plan: 'free', email: 'reviewer@example.invalid', stripe_customer_id: null },
  };
  saved = new Map(); stripeSubs = []; stripeDown = false; closed = []; closeFails = false;
});

test('a purchase Apple signed makes its buyer a member', async () => {
  assert.equal(await store.recordPurchase(7, users[7].email, sign(transaction())), 'active');
  assert.equal(users[7].plan, 'member');
  // The app sends the same one again at every start.
  assert.equal(await store.recordPurchase(7, users[7].email, sign(transaction())), 'active');
  assert.equal(saved.size, 1);
});

test('nothing unsigned, forged, altered or meant for another app is believed', async () => {
  const good = sign(transaction());
  const [head, , signature] = good.split('.');
  const bad = {
    'signed by someone else': sign(transaction(), impostor),
    'body changed after signing': `${head}.${b64(transaction({ expiresDate: now + 9999 * DAY }))}.${signature}`,
    'no signature': `${head}.${good.split('.')[1]}.`,
    'alg none': `${b64({ alg: 'none', x5c: apple.x5c })}.${b64(transaction())}.`,
    'another app': sign(transaction({ bundleId: 'com.example.other' })),
    'Xcode test purchase': sign(transaction({ environment: 'Xcode' })),
    'Xcode, unsigned': `${b64({ alg: 'none' })}.${b64(transaction({ environment: 'Xcode' }))}.x`,
    'local testing': sign(transaction({ environment: 'LocalTesting' })),
    'no environment': sign(transaction({ environment: undefined })),
    'another product': sign(transaction({ productId: 'com.hellomaal.app.tip' })),
    'not a subscription': sign(transaction({ type: 'Consumable' })),
    'shared by family': sign(transaction({ inAppOwnershipType: 'FAMILY_SHARED' })),
    'not text': { a: 1 }, 'not a token': 'hello', missing: undefined, 'too long': `a.${'b'.repeat(70000)}.c`,
  };
  for (const [name, jws] of Object.entries(bad)) await assert.rejects(store.recordPurchase(7, users[7].email, jws), (e) => e.code === 'invalid', name);
  assert.equal(users[7].plan, 'free');
  assert.equal(saved.size, 0);
});

test('one member can’t use another’s purchase', async () => {
  const jws = sign(transaction());
  await refuses(store.recordPurchase(8, users[8].email, jws), 'other_account'); // before its buyer sent it
  await store.recordPurchase(7, users[7].email, jws);
  await refuses(store.recordPurchase(8, users[8].email, jws), 'other_account');
  await refuses(store.recordPurchase(8, users[8].email, sign(transaction({ appAccountToken: undefined }))), 'other_account');
  assert.equal(users[8].plan, 'free');
});

test('after deleting HelloMaal, a new account can restore what is still being paid for', async () => {
  const jws = sign(transaction({ appAccountToken: TOKENS[9] })); // 9 no longer exists
  assert.equal(await store.recordPurchase(8, users[8].email, jws), 'active');
  await refuses(store.recordPurchase(7, users[7].email, jws), 'other_account');
  assert.equal(await store.handleNotification(notification(transaction({ appAccountToken: TOKENS[9], transactionId: '101', purchaseDate: now + 29 * DAY, expiresDate: now + 60 * DAY }), renewal())), 'active');
  assert.equal(users[8].plan, 'member');
});

test('the same Apple Account buying again for another member moves it to them', async () => {
  saved.set('100', { ...rules.rowFrom(transaction({ expiresDate: now - DAY / 2, purchaseDate: now - 31 * DAY })), userId: 7 });
  users[7].plan = 'member';
  const again = sign(transaction({ transactionId: '140', appAccountToken: TOKENS[8] }));
  assert.equal(await store.recordPurchase(8, users[8].email, again), 'active');
  assert.equal(users[8].plan, 'member');
  assert.equal(users[7].plan, 'free');
});

test('renewed, set to end, then ended', async () => {
  await store.recordPurchase(7, users[7].email, sign(transaction()));
  const off = notification(transaction(), renewal({ autoRenewStatus: 0 }), { type: 'DID_CHANGE_RENEWAL_STATUS' });
  assert.equal(await store.handleNotification(off), 'active');
  assert.equal(users[7].plan, 'member'); // paid up to the end date
  assert.equal(saved.get('100').autoRenews, false);
  // The app sending its purchase again doesn't forget that.
  await store.recordPurchase(7, users[7].email, sign(transaction({ signedDate: now + 1000 })));
  assert.equal(saved.get('100').autoRenews, false);

  const over = transaction({ purchaseDate: now - 31 * DAY, expiresDate: now - DAY });
  saved.set('100', { ...rules.rowFrom(over), userId: 7 });
  assert.equal(await store.handleNotification(notification(over, renewal({ autoRenewStatus: 0 }), { type: 'EXPIRED' })), 'ended');
  assert.equal(users[7].plan, 'free');
});

test('access lasts through Apple’s grace period, and stops after it', async () => {
  const late = transaction({ purchaseDate: now - 31 * DAY, expiresDate: now - DAY });
  await store.handleNotification(notification(late, renewal({ gracePeriodExpiresDate: now + 5 * DAY }), { type: 'DID_FAIL_TO_RENEW' }));
  assert.equal(users[7].plan, 'member');
  const inGrace = appStoreSummary(saved.get('100'));
  assert.deepEqual([inGrace.pastDue, inGrace.renewsOn], [true, null]); // the renewal day has passed
  await store.handleNotification(notification(late, renewal({ gracePeriodExpiresDate: now - 1000 }), { type: 'GRACE_PERIOD_EXPIRED', at: now + 10 }));
  assert.equal(users[7].plan, 'free');
});

test('a refund ends it, an older copy can’t bring it back, and a reversed refund does', async () => {
  const jws = sign(transaction());
  await store.recordPurchase(7, users[7].email, jws);
  await store.handleNotification(notification(transaction({ revocationDate: now, revocationReason: 0 }), null, { type: 'REFUND' }));
  assert.equal(users[7].plan, 'free');
  assert.equal(await store.recordPurchase(7, users[7].email, jws), 'ended');
  assert.equal(users[7].plan, 'free');
  await store.handleNotification(notification(transaction(), renewal(), { type: 'REFUND_REVERSED', at: now + 1000 }));
  assert.equal(users[7].plan, 'member');
});

test('late and out-of-order messages don’t undo newer ones', async () => {
  const second = transaction({ transactionId: '101', purchaseDate: now - 1000, expiresDate: now + 30 * DAY });
  await store.handleNotification(notification(second, renewal()));
  assert.equal(await store.handleNotification(notification(transaction({ purchaseDate: now - 31 * DAY, expiresDate: now - 1000 }), renewal({ autoRenewStatus: 0 }), { type: 'EXPIRED', at: now + 5000 })), 'older_message');
  assert.equal(users[7].plan, 'member');
  assert.equal(saved.get('100').transactionId, '101');
});

test('monthly to yearly: the replaced part is ignored, the new one counts', async () => {
  await store.recordPurchase(7, users[7].email, sign(transaction()));
  await store.recordPurchase(7, users[7].email, sign(transaction({ transactionId: '102', productId: YEAR, purchaseDate: now, expiresDate: now + 365 * DAY, price: 149900 })));
  assert.equal(await store.handleNotification(notification(transaction({ isUpgraded: true, revocationDate: now }), null)), 'not_a_membership');
  assert.equal(saved.get('100').productId, YEAR);
  assert.equal(users[7].plan, 'member');
});

test('a membership ends only when neither Apple nor Stripe is being paid', async () => {
  users[7] = { ...users[7], plan: 'member', stripe_customer_id: 'cus_1' };
  const over = transaction({ purchaseDate: now - 31 * DAY, expiresDate: now - DAY });
  stripeSubs = [{ status: 'active' }];
  await store.handleNotification(notification(over, renewal(), { type: 'EXPIRED' }));
  assert.equal(users[7].plan, 'member');
  // Stripe can't be asked: nothing changes and Apple sends it again.
  stripeDown = true;
  await assert.rejects(store.handleNotification(notification(over, renewal(), { type: 'EXPIRED', at: now + 1 })));
  assert.equal(users[7].plan, 'member');
  stripeDown = false; stripeSubs = [{ status: 'unpaid' }];
  await store.handleNotification(notification(over, renewal(), { type: 'EXPIRED', at: now + 2 }));
  assert.equal(users[7].plan, 'free');

  // The other way round: Stripe ends while Apple is paid.
  await store.recordPurchase(8, users[8].email, sign(transaction({ originalTransactionId: '200', transactionId: '200', appAccountToken: TOKENS[8] })));
  assert.equal(await store.endStripePlan(8), true);
  assert.equal(users[8].plan, 'member');
  assert.equal(await store.endStripePlan(7), false);
  assert.equal(users[7].plan, 'free');
});

test('Pro and Max keep their plan', async () => {
  users[7].plan = 'pro';
  await store.recordPurchase(7, users[7].email, sign(transaction()));
  assert.equal(users[7].plan, 'pro');
  await store.handleNotification(notification(transaction({ revocationDate: now }), null, { type: 'REFUND' }));
  assert.equal(users[7].plan, 'pro');
});

test('free sandbox purchases count only for our testers and Apple’s reviewer', async () => {
  const free = transaction({ environment: 'Sandbox', appAccountToken: undefined });
  await refuses(store.recordPurchase(7, users[7].email, sign(free)), 'invalid');
  assert.equal(await store.recordPurchase(20, users[20].email, sign(free)), 'active');
  const note = (token) => sign({ notificationType: 'DID_RENEW', signedDate: now, data: { bundleId: 'com.hellomaal.app', environment: 'Sandbox', signedTransactionInfo: sign(transaction({ environment: 'Sandbox', originalTransactionId: '300', appAccountToken: token })) } });
  assert.equal(await store.handleNotification(note(TOKENS[7])), 'sandbox_ignored');
  assert.equal(users[7].plan, 'free');
});

test('before the app is in App Store Connect only testers are offered it, and a real purchase can’t be checked', async () => {
  const early = make({ env: { ...env, APP_STORE_APPLE_ID: '' } });
  assert.equal(early.availableTo(users[7].email), false);
  assert.equal(early.availableTo(users[20].email), true);
  await refuses(early.recordPurchase(7, users[7].email, sign(transaction())), 'off');
  await refuses(early.recordPurchase(20, users[20].email, sign(transaction())), 'invalid');
  assert.deepEqual(await early.offerFor(7, users[7].email, false), { available: false, canBuy: false, accountToken: null, productIds: null });
  assert.deepEqual(await store.offerFor(7, users[7].email, false), { available: true, canBuy: true, accountToken: TOKENS[7], productIds: rules.PRODUCT_IDS });
  assert.equal((await store.offerFor(7, users[7].email, true)).canBuy, false);
});

test('Apple messages: forged ones are refused, ones with nothing for us are accepted', async () => {
  await refuses(store.handleNotification(notification(transaction(), renewal(), { by: impostor })), 'invalid');
  await refuses(store.handleNotification(notification(transaction(), renewal(), { data: { appAppleId: 5 } })), 'invalid');
  // A real envelope around a purchase someone else signed.
  await refuses(store.handleNotification(notification(null, null, { data: { signedTransactionInfo: sign(transaction(), impostor) } })), 'invalid');
  assert.equal(await store.handleNotification(notification(null, null, { type: 'TEST' })), 'nothing_to_do');
  assert.equal(await store.handleNotification(notification(transaction({ appAccountToken: TOKENS[9] }), null)), 'unknown_member');
  assert.equal(users[7].plan, 'free');
});

test('handing an Apple Account over: if the last member can’t be checked, nothing moves until it can', async () => {
  saved.set('100', { ...rules.rowFrom(transaction({ expiresDate: now - DAY / 2, purchaseDate: now - 31 * DAY })), userId: 7 });
  users[7] = { ...users[7], plan: 'member', stripe_customer_id: 'cus_7' };
  const again = sign(transaction({ transactionId: '140', appAccountToken: TOKENS[8] }));
  stripeDown = true;
  await assert.rejects(store.recordPurchase(8, users[8].email, again));
  assert.equal(saved.get('100').userId, 7);
  stripeDown = false;
  assert.equal(await store.recordPurchase(8, users[8].email, again), 'active');
  assert.deepEqual([users[7].plan, users[8].plan], ['free', 'member']);
});

test('buying in the app closes a website payment page left open, and a fault there doesn’t undo the purchase', async () => {
  users[7].stripe_customer_id = 'cus_7'; closeFails = true;
  assert.equal(await store.recordPurchase(7, users[7].email, sign(transaction())), 'active');
  assert.deepEqual([closed, users[7].plan], [['cus_7'], 'member']);
});

test('Apple may still charge: while it retries, for 60 days, unless cancelled or refunded', () => {
  const failed = rules.rowFrom(transaction({ purchaseDate: now - 60 * DAY, expiresDate: now - 30 * DAY }), renewal({ isInBillingRetryPeriod: true }));
  const may = (over, days = 0) => rules.mayStillCharge({ ...failed, ...over }, new Date(now + days * DAY));
  assert.equal(rules.isLive(failed), false);
  assert.deepEqual([may({}), may({}, 31), may({ autoRenews: false }), may({ revokedAt: new Date() }), may({ inBillingRetry: false })], [true, false, false, false, false]);
  // A renewal's message can be a little late.
  assert.equal(may({ inBillingRetry: null, expiresAt: new Date(now - 1000) }), true);
});

test('the daily check ends a membership whose ending never reached us, after a week', async () => {
  users[7].plan = 'member';
  saved.set('100', { ...rules.rowFrom(transaction({ purchaseDate: now - 36 * DAY, expiresDate: now - 6 * DAY })), userId: 7 });
  assert.deepEqual(await store.dailyCheck(), { ended: 0, restored: 0, failed: 0 });
  assert.deepEqual(await store.dailyCheck({ nowMs: now + 2 * DAY }), { ended: 1, restored: 0, failed: 0 });
  assert.equal(users[7].plan, 'free');
  // Paid for, but switched off by a fault: switched back on.
  saved.set('100', { ...rules.rowFrom(transaction()), userId: 7 });
  assert.deepEqual(await store.dailyCheck(), { ended: 0, restored: 1, failed: 0 });
  assert.equal(users[7].plan, 'member');
});

test('the membership card for an Apple membership', () => {
  const row = { ...rules.rowFrom(transaction({ expiresDate: Date.UTC(2027, 1, 1), originalPurchaseDate: Date.UTC(2027, 0, 1) }), renewal()), userId: 7 };
  const s = appStoreSummary(row);
  assert.deepEqual([s.plan, s.price, s.memberSince, s.renewsOn, s.endsOn, s.paymentMethod], ['HelloMaal Membership · Monthly', '$14.99', '1 January 2027', '1 February 2027', null, 'Apple']);
  const ending = appStoreSummary({ ...row, autoRenews: false });
  assert.deepEqual([ending.renewsOn, ending.endsOn], [null, '1 February 2027']);
  assert.equal(rules.isListPrice(row), true);
  assert.equal(rules.isListPrice({ ...row, priceCents: 1999 }), false);
});

// ── Routes ──
const { createAppStoreRouters } = require('../routes/app-store');
let routed;
const routers = createAppStoreRouters({ store: () => routed, membershipHandler: async (_req, res) => res.json({ paid: true }), limiter: (_q, _s, next) => next() });
const app = express();
app.use((req, _res, next) => { req.session = req.get('x-member') ? { userId: Number(req.get('x-member')), email: 'a@example.invalid' } : {}; next(); });
app.use('/app-store', routers.webhook);
app.use(express.json());
app.use('/api', routers.api);
const server = app.listen(0, '127.0.0.1');
after(() => server.close());
const post = (url, body, member) => fetch(`http://127.0.0.1:${server.address().port}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(member ? { 'x-member': String(member) } : {}) }, body: JSON.stringify(body) });

test('routes: answers the app and Apple can act on', async (t) => {
  t.mock.method(console, 'error', () => {}); t.mock.method(console, 'log', () => {});
  routed = store;
  assert.equal((await post('/api/v1/app-store/purchases', { signedTransaction: sign(transaction()) })).status, 401);
  const ok = await post('/api/v1/app-store/purchases', { signedTransaction: sign(transaction()) }, 7);
  assert.deepEqual([ok.status, await ok.json()], [200, { ok: true, state: 'active', membership: { paid: true } }]);
  const other = await post('/api/v1/app-store/purchases', { signedTransaction: sign(transaction()) }, 8);
  assert.deepEqual([other.status, (await other.json()).code], [409, 'other_account']);
  const bad = await post('/api/v1/app-store/purchases', { signedTransaction: 'x' }, 7);
  assert.deepEqual([bad.status, (await bad.json()).code], [422, 'invalid']);
  routed = { recordPurchase: async () => { throw new Error('database down'); }, handleNotification: async () => { throw new Error('database down'); } };
  assert.equal((await post('/api/v1/app-store/purchases', { signedTransaction: 'x' }, 7)).status, 503);

  delete process.env.APP_STORE_BILLING;
  assert.equal((await post('/app-store/notifications', { signedPayload: 'x' })).status, 404);
  process.env.APP_STORE_BILLING = 'on';
  assert.equal((await post('/app-store/notifications', { signedPayload: 'x' })).status, 503); // Apple tries again
  routed = store;
  assert.equal((await post('/app-store/notifications', { signedPayload: 'x' })).status, 400);
  assert.equal((await post('/app-store/notifications', { signedPayload: notification(transaction(), renewal()) })).status, 200);
  // Selling switched off later: people who bought still renew.
  delete process.env.APP_STORE_BILLING;
  process.env.APP_STORE_APPLE_ID = '1234567890';
  assert.equal((await post('/app-store/notifications', { signedPayload: notification(transaction(), renewal()) })).status, 200);
  delete process.env.APP_STORE_APPLE_ID;
});

test('the certificate in the repository is the one Apple publishes, and doesn’t trust our pretend Apple', async () => {
  const { certificates } = require('../lib/apple-root-certificates');
  assert.equal(certificates().length, 1); // throws if the fingerprint differs
  await refuses(make({ roots: { certificates } }).recordPurchase(7, users[7].email, sign(transaction())), 'invalid');
});
