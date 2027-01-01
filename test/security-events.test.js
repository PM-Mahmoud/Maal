'use strict';
// Security event log (HEL-284): lib/security-events.js, db/security-events.js
// and GET /api/v1/security/events.
const assert = require('node:assert/strict');
const { test } = require('node:test');

const queries = [];
let nextRows = [];
global.__maalPool = {
  query: async (sql, params) => { queries.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params }); return { rows: nextRows, rowCount: 1 }; },
  on() {},
};

const events = require('../lib/security-events');
const db = require('../db/security-events');

const req = (ip, ua) => ({ ip, headers: { 'user-agent': ua }, get(name) { return this.headers[name.toLowerCase()]; }, session: {} });
const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SAFARI_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

test('network and device are coarse labels, never the raw values', () => {
  assert.equal(events.coarseNetwork('203.0.113.77'), '203.0.113.x');
  assert.equal(events.coarseNetwork('::ffff:203.0.113.77'), '203.0.113.x');
  assert.equal(events.coarseNetwork('2001:db8:85a3:8d3:1319:8a2e:370:7348'), '2001:db8:85a3::');
  assert.equal(events.coarseNetwork(''), null);
  assert.equal(events.deviceLabel(CHROME_MAC), 'Chrome on macOS');
  assert.equal(events.deviceLabel(SAFARI_IOS), 'Safari on iOS');
  assert.equal(events.deviceLabel('curl/8.4.0'), 'Other');
  assert.equal(events.deviceLabel(''), null);
});

test('a built event carries no raw IP, user-agent or email for a known user', () => {
  const event = events.buildEvent(req('203.0.113.77', CHROME_MAC), 'sign_in', { userId: 7, email: 'someone@example.com', method: 'password' });
  assert.equal(event.userId, 7);
  assert.equal(event.email, null, 'email is only used to resolve an unknown user');
  assert.equal(event.outcome, 'success');
  assert.equal(event.method, 'password');
  assert.equal(event.network, '203.0.113.x');
  assert.equal(event.device, 'Chrome on macOS');
  assert.match(event.ipHash, /^[0-9a-f]{64}$/);
  const stored = JSON.stringify(event);
  assert.ok(!stored.includes('203.0.113.77'));
  assert.ok(!stored.includes('Mozilla'));
  assert.equal(events.buildEvent(req('203.0.113.77', ''), 'sign_in_failed', { email: 'a@example.com' }).outcome, 'failure');
  assert.equal(events.buildEvent(req('1.2.3.4', ''), 'sign_in', { userId: 1, method: 'made-up' }).method, null);
  assert.throws(() => events.buildEvent(req('1.2.3.4', ''), 'not_a_type', { userId: 1 }), /Unknown security event type/);
});

test('record writes one row, purges on sign-in, and never throws', async () => {
  const calls = [];
  const fake = {
    insertEvent: async (e) => { calls.push(['insert', e.type, e.userId]); },
    purgeExpiredForUser: async (id) => { calls.push(['purge', id]); },
    purgeExpiredAdminEvents: async () => { calls.push(['purge-admin']); },
  };
  assert.equal(await events.record(req('203.0.113.7', CHROME_MAC), 'sign_in', { userId: 7, method: 'password' }, { db: fake }), true);
  assert.equal(await events.record(req('203.0.113.7', CHROME_MAC), 'sign_out', { userId: 7 }, { db: fake }), true);
  assert.equal(await events.record(req('203.0.113.7', CHROME_MAC), 'admin_sign_in', {}, { db: fake }), true);
  assert.deepEqual(calls, [['insert', 'sign_in', 7], ['purge', 7], ['insert', 'sign_out', 7], ['insert', 'admin_sign_in', null], ['purge-admin']]);

  // Nothing to attach the event to: skipped, not written.
  calls.length = 0;
  assert.equal(await events.record(req('203.0.113.7', ''), 'sign_in_failed', {}, { db: fake }), false);
  assert.deepEqual(calls, []);

  // A database fault or an unknown type is swallowed.
  const broken = { insertEvent: async () => { throw new Error('db down'); } };
  const originalError = console.error; console.error = () => {};
  try {
    assert.equal(await events.record(req('203.0.113.7', ''), 'sign_in', { userId: 7 }, { db: broken }), false);
    assert.equal(await events.record(req('203.0.113.7', ''), 'not_a_type', { userId: 7 }, { db: fake }), false);
  } finally { console.error = originalError; }
});

test('recordOnSuccess records after a successful response only', async () => {
  const seen = [];
  const original = db.insertEvent;
  db.insertEvent = async (e) => { seen.push([e.type, e.userId, e.method]); };
  const run = (status, userId) => new Promise((resolve) => {
    const handlers = {};
    const res = { statusCode: status, once: (name, fn) => { handlers[name] = fn; } };
    events.recordOnSuccess('data_export', { method: 'full' })({ ...req('203.0.113.7', CHROME_MAC), session: { userId } }, res, () => {
      handlers.finish(); setImmediate(resolve);
    });
  });
  try {
    await run(200, 7);
    await run(429, 7);
    await run(200, undefined);
  } finally { db.insertEvent = original; }
  assert.deepEqual(seen, [['data_export', 7, 'full']]);
});

test('database statements bind the user and never select the IP hash', async () => {
  queries.length = 0;
  await db.insertEvent({ userId: 7, type: 'sign_in', outcome: 'success', method: 'password', ipHash: 'h', network: 'n', device: 'd' });
  assert.match(queries[0].sql, /^INSERT INTO security_events \(user_id, event_type, outcome, method, ip_hash, network, device, actor\) VALUES \(\$1/);
  assert.deepEqual(queries[0].params, [7, 'sign_in', 'success', 'password', 'h', 'n', 'd', null]);

  // Unknown user: resolved from the email inside the statement, email not stored.
  queries.length = 0;
  await db.insertEvent({ email: 'Someone@Example.com', type: 'sign_in_failed', outcome: 'failure' });
  assert.match(queries[0].sql, /SELECT id, \$2::text, \$3::text, \$4::text, \$5::text, \$6::text, \$7::text FROM users WHERE LOWER\(email\) = LOWER\(\$1\) LIMIT 1/);
  assert.ok(!/\bemail\b/.test(queries[0].sql.split('SELECT')[0]), 'no email column is written');

  queries.length = 0;
  await db.listForUser(7, 5000);
  assert.match(queries[0].sql, /WHERE user_id = \$1/);
  assert.ok(!queries[0].sql.includes('ip_hash'));
  assert.deepEqual(queries[0].params, [7, 100], 'limit is capped');

  queries.length = 0;
  await db.purgeExpiredForUser(7);
  assert.match(queries[0].sql, /DELETE FROM security_events WHERE user_id = \$1 AND created_at < NOW\(\) - make_interval\(days => \$2::int\)/);
  assert.deepEqual(queries[0].params, [7, db.RETENTION_DAYS]);
  await db.purgeExpiredAdminEvents();
  assert.match(queries[1].sql, /WHERE user_id IS NULL AND created_at </);
});

test('GET /v1/security/events returns only the signed-in member\'s rows, in plain words', async () => {
  const asked = [];
  const { createAccountSecurityRouter } = require('../routes/account-security');
  const passthrough = (_req, _res, next) => next();
  const router = createAccountSecurityRouter({
    users: {}, limiters: { otpLimiter: passthrough, authLimiter: passthrough },
    securityEventsDb: {
      RETENTION_DAYS: 400,
      listForUser: async (userId, limit) => {
        asked.push([userId, limit]);
        return [{ id: 3, event_type: 'sign_in', outcome: 'success', method: 'google', network: '203.0.113.x', device: 'Chrome on macOS', created_at: new Date('2026-12-14T01:02:03Z'), ip_hash: 'never-sent' }];
      },
    },
  });
  const layer = router.stack.find((l) => l.route && l.route.path === '/v1/security/events');
  const call = (session) => new Promise((resolve) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(body) { resolve({ status: this.statusCode, body }); } };
    let i = 0;
    const next = () => layer.route.stack[i++].handle({ session }, res, next);
    next();
  });
  const signedOut = await call({});
  assert.equal(signedOut.status, 401);
  assert.deepEqual(asked, []);

  const mine = await call({ userId: 7 });
  assert.equal(mine.status, 200);
  assert.deepEqual(asked, [[7, 50]]);
  assert.deepEqual(mine.body, {
    retentionDays: 400,
    events: [{ id: '3', type: 'sign_in', label: 'Signed in', detail: 'Google', outcome: 'success', network: '203.0.113.x', device: 'Chrome on macOS', at: '2026-12-14T01:02:03.000Z' }],
  });
  assert.ok(!JSON.stringify(mine.body).includes('never-sent'));
});

test('two-factor changes are recorded through the router', async () => {
  const recorded = [];
  const { createAccountSecurityRouter } = require('../routes/account-security');
  const passthrough = (_req, _res, next) => next();
  const user = { id: 7, email: 'member@example.com', two_factor_enabled: true, password_hash: 'hash' };
  const router = createAccountSecurityRouter({
    users: {
      withSecurityAttempt: async (_id, verify) => verify(user, false, { setTwoFactor: async () => true }),
    },
    bcrypt: { compare: async (password) => password === 'right' },
    limiters: { otpLimiter: passthrough, authLimiter: passthrough },
    securityEvents: { record: (_req, type, details) => { recorded.push([type, details.userId]); } },
  });
  const layer = router.stack.find((l) => l.route && l.route.path === '/v1/security/2fa/disable');
  const call = (body) => new Promise((resolve) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); } };
    let i = 0;
    const next = () => layer.route.stack[i++].handle({ session: { userId: 7 }, body }, res, next);
    next();
  });
  assert.equal((await call({ password: 'wrong' })).status, 400);
  assert.equal((await call({ password: 'right' })).status, 200);
  assert.deepEqual(recorded, [['two_factor_change_failed', 7], ['two_factor_disabled', 7]]);
});

test('every call site still records its event', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const expected = {
    'routes/auth.js': ["'sign_in_failed', { email, method: 'password' }", "'sign_in', { userId: user.id, method: 'password' }", "'sign_in_failed', { userId: userForLock.id", "'two_factor' : 'email_code'", "'sign_out'"],
    'routes/api.js': ["'sign_in_failed'", "'sign_in', { userId: user.id, method: 'password' }", "'sign_out'", "recordOnSuccess('data_export', { method: 'tax' })", "recordOnSuccess('data_export', { method: 'financial' })", "recordOnSuccess('data_export', { method: 'full' })"],
    'routes/oauth.js': ["'sign_in', { userId: user.id, method: 'google' }"],
    'routes/reset.js': ["'password_reset', { userId: user.id }"],
    'routes/admin.js': ["'admin_sign_in')", "'admin_sign_in_failed')", "'admin_sign_out')", "'admin_members_viewed')", "'admin_waitlist_exported')", "'admin_waitlist_invited')", "'admin_waitlist_email_tested')", "'admin_waitlist_emailed')"],
    'routes/bank-feeds.js': ["'bank_connection_added', { userId }", "'bank_connection_removed', { userId }"],
    'routes/share-accounts.js': ["'share_account_added', { userId }", "'share_account_removed', { userId }"],
  };
  for (const [file, needles] of Object.entries(expected)) {
    const source = read(file);
    for (const needle of needles) assert.ok(source.includes(needle), `${file} no longer records ${needle}`);
  }
});
