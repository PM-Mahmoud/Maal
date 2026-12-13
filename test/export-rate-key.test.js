'use strict';
// The financial-export limiter is keyed per user for API-token callers too,
// so rotating IPs with one token (or several tokens of one owner) shares a
// single budget. The token is looked up once per request.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const db = require('../db/extensibility');

let lookups = 0;
db.authenticateToken = async (token) => {
  lookups++;
  if (token === 'maal_a' || token === 'maal_b') return { id: 1, user_id: 42, scopes: ['export'] };
  return null;
};

const { attachTokenPrincipal, principalKey } = require('../lib/rate-limiters');
const { resolvePrincipal } = require('../services/extensibility');

const req = (headers, ip) => ({
  headers, ip, socket: { remoteAddress: ip }, connection: { remoteAddress: ip },
  get(name) { return this.headers[name.toLowerCase()]; },
});
const run = async (r) => { await attachTokenPrincipal(r, {}, () => {}); return principalKey(r); };

test('one owner shares a budget across IPs and tokens', async () => {
  const k1 = await run(req({ authorization: 'Bearer maal_a' }, '203.0.113.1'));
  const k2 = await run(req({ authorization: 'Bearer maal_a' }, '198.51.100.7'));
  const k3 = await run(req({ authorization: 'Bearer maal_b' }, '192.0.2.9'));
  assert.equal(k1, 'user:42');
  assert.equal(k2, 'user:42');
  assert.equal(k3, 'user:42');
});

test('session callers are keyed by the session user without a token lookup', async () => {
  lookups = 0;
  const r = req({ authorization: 'Bearer maal_a' }, '203.0.113.1');
  r.session = { userId: 7 };
  assert.equal(await run(r), 'user:7');
  assert.equal(lookups, 0);
});

test('an invalid or missing token falls back to the IP key', async () => {
  const bad = await run(req({ authorization: 'Bearer maal_nope' }, '203.0.113.5'));
  const none = await run(req({}, '203.0.113.5'));
  assert.ok(!String(bad).startsWith('user:'), bad);
  assert.equal(bad, none);
});

test('the handler reuses the resolved principal (one lookup per request)', async () => {
  lookups = 0;
  const r = req({ authorization: 'Bearer maal_a' }, '203.0.113.1');
  await run(r);
  const principal = await resolvePrincipal(r);
  assert.deepEqual(principal, { userId: 42, kind: 'token', scopes: ['export'] });
  assert.equal(lookups, 1);
});

test('a lookup failure does not block the request', async () => {
  const original = db.authenticateToken;
  db.authenticateToken = async () => { throw new Error('db down'); };
  let nextCalled = false;
  const r = req({ authorization: 'Bearer maal_a' }, '203.0.113.1');
  try {
    await attachTokenPrincipal(r, {}, () => { nextCalled = true; });
  } finally { db.authenticateToken = original; }
  assert.ok(nextCalled);
  assert.ok(!String(principalKey(r)).startsWith('user:'));
});
