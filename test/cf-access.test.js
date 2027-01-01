'use strict';
// Cloudflare Access token check in front of /admin.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { readConfig, createAccessVerifier } = require('../lib/cf-access');
const { createAdminGate } = require('../lib/admin-gate');

const TEAM = 'hellomaal.cloudflareaccess.com';
const AUD = 'aud-tag-123';
const NOW = 1_800_000_000_000;
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

function certs(kid = 'k1', key = publicKey) {
  return { keys: [{ ...key.export({ format: 'jwk' }), kid, alg: 'RS256' }] };
}

function sign(claims = {}, { kid = 'k1', key = privateKey, alg = 'RS256' } = {}) {
  const nowS = Math.floor(NOW / 1000);
  const body = { aud: [AUD], iss: `https://${TEAM}`, email: 'Admin@HelloMaal.com', exp: nowS + 300, nbf: nowS - 5, ...claims };
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = `${enc({ alg, kid })}.${enc(body)}`;
  return `${head}.${crypto.sign('RSA-SHA256', Buffer.from(head), key).toString('base64url')}`;
}

function fakeFetch(...responses) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const body = responses[Math.min(calls.length - 1, responses.length - 1)];
    return { ok: true, status: 200, json: async () => body };
  };
  fn.calls = calls;
  return fn;
}

const env = { CF_ACCESS_TEAM_DOMAIN: `https://${TEAM}/`, CF_ACCESS_AUD: AUD };
const gateEnv = { ...env, ADMIN_EMAILS: 'admin@hellomaal.com' };

test('off unless both the team domain and audience are set', () => {
  assert.equal(readConfig({}), null);
  assert.equal(readConfig({ CF_ACCESS_AUD: AUD }), null);
  assert.equal(readConfig(env).teamDomain, TEAM);
});

test('accepts a valid token and fetches keys from the team domain', async () => {
  const fetchImpl = fakeFetch(certs());
  const verify = createAccessVerifier(readConfig(env), { fetchImpl, now: () => NOW });
  assert.equal(await verify(sign()), 'admin@hellomaal.com');
  assert.deepEqual(fetchImpl.calls, [`https://${TEAM}/cdn-cgi/access/certs`]);
  await verify(sign());
  assert.equal(fetchImpl.calls.length, 1, 'keys are cached');
});

test('rejects tokens that are forged, expired, for another app or another team', async () => {
  const verify = createAccessVerifier(readConfig(env), { fetchImpl: fakeFetch(certs()), now: () => NOW });
  const nowS = Math.floor(NOW / 1000);
  assert.equal(await verify(sign({}, { key: other.privateKey })), null, 'wrong signing key');
  assert.equal(await verify(sign({ exp: nowS - 120 })), null, 'expired');
  assert.equal(await verify(sign({ nbf: nowS + 600 })), null, 'not yet valid');
  assert.equal(await verify(sign({ aud: ['someone-else'] })), null, 'other application');
  assert.equal(await verify(sign({ iss: 'https://evil.cloudflareaccess.com' })), null, 'other team');
  assert.equal(await verify(sign({ email: '' })), null, 'no email');
  assert.equal(await verify(sign({}, { alg: 'none' })), null, 'alg none');
  assert.equal(await verify(''), null);
  assert.equal(await verify('a.b'), null);
  assert.equal(await verify(undefined), null);
});

test('refetches keys when Cloudflare rotates them, at most once a minute', async () => {
  let t = NOW;
  const fetchImpl = fakeFetch(certs('old'), certs('new'));
  const verify = createAccessVerifier(readConfig(env), { fetchImpl, now: () => t });
  assert.equal(await verify(sign({}, { kid: 'old' })), 'admin@hellomaal.com');
  assert.equal(await verify(sign({}, { kid: 'new' })), null, 'unknown key right after a fetch');
  assert.equal(fetchImpl.calls.length, 1, 'made-up key ids do not force a fetch');
  t += 61_000;
  assert.equal(await verify(sign({}, { kid: 'new' })), 'admin@hellomaal.com');
  assert.equal(fetchImpl.calls.length, 2);
});

test('concurrent requests share one key fetch', async () => {
  const fetchImpl = fakeFetch(certs());
  const verify = createAccessVerifier(readConfig(env), { fetchImpl, now: () => NOW });
  const out = await Promise.all([verify(sign()), verify(sign()), verify(sign())]);
  assert.deepEqual(out, ['admin@hellomaal.com', 'admin@hellomaal.com', 'admin@hellomaal.com']);
  assert.equal(fetchImpl.calls.length, 1);
});

test('a failed refresh keeps the keys already loaded', async () => {
  let t = NOW;
  let fail = false;
  const fetchImpl = async () => (fail ? { ok: false, status: 503, json: async () => ({}) } : { ok: true, status: 200, json: async () => certs() });
  const verify = createAccessVerifier(readConfig(env), { fetchImpl, now: () => t });
  assert.equal(await verify(sign()), 'admin@hellomaal.com');
  fail = true;
  t += 11 * 60_000;
  const nowS = Math.floor(t / 1000);
  assert.equal(await verify(sign({ exp: nowS + 300, nbf: nowS - 5 })), 'admin@hellomaal.com');
});

test('a certs outage fails closed', async () => {
  const fetchImpl = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const verify = createAccessVerifier(readConfig(env), { fetchImpl, now: () => NOW });
  assert.equal(await verify(sign()), null);
});

test('ADMIN_EMAILS limits which signed-in people get through', async () => {
  const cfg = readConfig({ ...env, ADMIN_EMAILS: 'admin@hellomaal.com, mahmoud@hellomaal.com' });
  const verify = createAccessVerifier(cfg, { fetchImpl: fakeFetch(certs()), now: () => NOW });
  assert.equal(await verify(sign()), 'admin@hellomaal.com');
  assert.equal(await verify(sign({ email: 'someone@gmail.com' })), null);
});

const ADMIN_PASSWORD = 'local-test-admin'; // the gate is closed without one

function runGate(gate, { path = '/admin', token, header = 'cf-access-jwt-assertion' } = {}) {
  return new Promise((resolve) => {
    const res = { status(code) { this.code = code; return this; }, send() { resolve(this.code); return this; } };
    const req = { path, hostname: 'admin.hellomaal.com', ip: '203.0.113.5', get: (n) => (n.toLowerCase() === header ? token : n.toLowerCase() === 'host' ? 'admin.hellomaal.com' : undefined) };
    const out = gate(req, res, () => resolve('next'));
    if (out && typeof out.then === 'function') out.catch(() => resolve('error'));
  });
}

test('the admin gate needs a valid Access token on /admin only', async () => {
  const gate = createAdminGate({ ...gateEnv, ADMIN_PASSWORD }, { fetchImpl: fakeFetch(certs()), now: () => NOW });
  assert.equal(await runGate(gate, { token: sign() }), 'next');
  assert.equal(await runGate(gate, {}), 404);
  assert.equal(await runGate(gate, { token: sign({}, { key: other.privateKey }) }), 404);
  assert.equal(await runGate(gate, { path: '/app' }), 'next', 'other paths are untouched');
  assert.equal(await runGate(createAdminGate({ ADMIN_PASSWORD }), {}), 'next', 'off for local work without the env vars');
});

test('a token sent on by our Worker gets the same full check, and the log says why one is refused', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const gate = createAdminGate({ ...gateEnv, ADMIN_PASSWORD }, { fetchImpl: fakeFetch(certs()), now: () => NOW });
  const header = 'x-maal-access-jwt';
  assert.equal(await runGate(gate, { header, token: sign() }), 'next');
  assert.equal(warn.mock.callCount(), 0);
  const forged = sign({}, { key: other.privateKey });
  assert.equal(await runGate(gate, { header, token: forged }), 404);
  assert.equal(await runGate(gate, { header, token: sign({ email: 'someone@gmail.com' }) }), 404);
  assert.equal(await runGate(gate, { header }), 404);
  const lines = warn.mock.calls.map((c) => c.arguments.join(' '));
  assert.match(lines[0], /signature is wrong/);
  assert.match(lines[1], /not in ADMIN_EMAILS/);
  assert.match(lines[2], /no Access token arrived/);
  assert.ok(!lines.join().includes(forged) && !lines.join().includes('@'), 'no token or email in the log');
});

test('admin is closed, not password-only, when Access is missing or half set', async () => {
  const opts = { fetchImpl: fakeFetch(certs()), now: () => NOW };
  const half = [{ NODE_ENV: 'production' }, { ...env }, { ...env, NODE_ENV: 'production' }, { ADMIN_EMAILS: 'admin@hellomaal.com' },
    { CF_ACCESS_AUD: AUD, ADMIN_EMAILS: 'admin@hellomaal.com' }];
  for (const e of half) {
    const gate = createAdminGate({ ...e, ADMIN_PASSWORD }, opts);
    assert.equal(await runGate(gate, { token: sign() }), 404, JSON.stringify(e));
    assert.equal(await runGate(gate, { path: '/app' }), 'next', 'the rest of the site is unaffected');
  }
  assert.equal(await runGate(createAdminGate({ ...gateEnv, ADMIN_PASSWORD, NODE_ENV: 'production' }, opts), { token: sign() }), 'next');
});

test('keys stop being trusted an hour after the last successful fetch', async () => {
  let t = NOW;
  let fail = false;
  const fetchImpl = async () => (fail ? { ok: false, status: 503, json: async () => ({}) } : { ok: true, status: 200, json: async () => certs() });
  const verify = createAccessVerifier(readConfig(env), { fetchImpl, now: () => t });
  assert.equal(await verify(sign()), 'admin@hellomaal.com');
  fail = true;
  t += 61 * 60_000;
  const nowS = Math.floor(t / 1000);
  assert.equal(await verify(sign({ exp: nowS + 300, nbf: nowS - 5 })), null);
});
