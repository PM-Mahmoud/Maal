'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { isDisposableEmail } = require('../lib/disposable-email');
const { turnstileConfig, verifyTurnstile, SITEVERIFY_URL } = require('../lib/turnstile');
const { signupBlockReason, DISPOSABLE_MESSAGE, CHECK_FAILED_MESSAGE } = require('../services/signup-guard');

const ON = { TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET_KEY: 'secret' };
const reply = (status, body) => async () => ({ status, json: async () => body });

test('disposable domains are blocked, everyday ones are not', () => {
  assert.strictEqual(isDisposableEmail('a@mailinator.com', []), true);
  assert.strictEqual(isDisposableEmail('a@MAILINATOR.COM', []), true);
  assert.strictEqual(isDisposableEmail('a@inbox.yopmail.com', []), true, 'subdomain of a listed domain');
  assert.strictEqual(isDisposableEmail('a@gmail.com', []), false);
  assert.strictEqual(isDisposableEmail('a@bigpond.com', []), false);
  assert.strictEqual(isDisposableEmail('a@notmailinator.com', []), false, 'suffix match is by label only');
  assert.strictEqual(isDisposableEmail('not-an-email', []), false);
  assert.strictEqual(isDisposableEmail('a@example.org', ['example.org']), true, 'extra domains from env');
});

test('Turnstile is off unless both keys are set', async () => {
  assert.strictEqual(turnstileConfig({}), null);
  assert.strictEqual(turnstileConfig({ TURNSTILE_SITE_KEY: 'x' }), null);
  assert.deepStrictEqual(turnstileConfig(ON), { siteKey: 'site', secret: 'secret' });
  let called = false;
  const r = await verifyTurnstile(undefined, '1.2.3.4', { env: {}, fetchImpl: async () => { called = true; } });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(called, false, 'no network call when off');
});

test('Turnstile: an empty token still asks Cloudflare (outage lets it through)', async () => {
  let sent;
  const r = await verifyTurnstile('', '1.2.3.4', { env: ON, fetchImpl: async (u, init) => { sent = init.body; return { status: 200, json: async () => ({ success: false, 'error-codes': ['missing-input-response'] }) }; } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(sent.get('response'), '');
  const down = async () => { throw new Error('unreachable'); };
  assert.strictEqual((await verifyTurnstile('', null, { env: ON, fetchImpl: down })).ok, true);
  assert.strictEqual((await verifyTurnstile(['a'], null, { env: ON, fetchImpl: down })).ok, false, 'non-string rejected');
  assert.strictEqual((await verifyTurnstile('x'.repeat(2049), null, { env: ON, fetchImpl: down })).ok, false, 'oversized rejected');
});

test('Turnstile: a wrong secret key does not lock everyone out', async () => {
  const r = await verifyTurnstile('tok', null, { env: ON, fetchImpl: reply(200, { success: false, 'error-codes': ['invalid-input-secret'] }) });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.misconfigured, true);
});

test('Turnstile: sends secret, token and IP; honours success flag', async () => {
  let sent;
  const fetchImpl = async (url, init) => { sent = { url, body: init.body }; return { status: 200, json: async () => ({ success: true }) }; };
  assert.strictEqual((await verifyTurnstile('tok', '1.2.3.4', { env: ON, fetchImpl })).ok, true);
  assert.strictEqual(sent.url, SITEVERIFY_URL);
  assert.strictEqual(sent.body.get('secret'), 'secret');
  assert.strictEqual(sent.body.get('response'), 'tok');
  assert.strictEqual(sent.body.get('remoteip'), '1.2.3.4');
  assert.strictEqual((await verifyTurnstile('tok', null, { env: ON, fetchImpl: reply(200, { success: false }) })).ok, false);
});

test('Turnstile: a Cloudflare outage lets the sign-up through', async () => {
  assert.strictEqual((await verifyTurnstile('tok', null, { env: ON, fetchImpl: reply(503, {}) })).ok, true);
  const thrower = async () => { throw new Error('network down'); };
  assert.strictEqual((await verifyTurnstile('tok', null, { env: ON, fetchImpl: thrower })).ok, true);
});

test('signupBlockReason: disposable first, then Turnstile', async () => {
  const req = (body) => ({ body, ip: '1.2.3.4', get: () => undefined });
  let verifyCalls = 0;
  const pass = async () => { verifyCalls++; return { ok: true }; };
  const fail = async () => ({ ok: false });
  assert.strictEqual(await signupBlockReason(req({}), 'a@mailinator.com', { verifyTurnstile: pass }), DISPOSABLE_MESSAGE);
  assert.strictEqual(verifyCalls, 0, 'disposable check runs before Turnstile');
  assert.strictEqual(await signupBlockReason(req({}), 'a@gmail.com', { verifyTurnstile: pass }), null);
  assert.strictEqual(await signupBlockReason(req({}), 'a@gmail.com', { verifyTurnstile: fail }), CHECK_FAILED_MESSAGE);
  let seen;
  await signupBlockReason(req({ 'cf-turnstile-response': 'form-tok' }), 'a@gmail.com', { verifyTurnstile: async (t) => { seen = t; return { ok: true }; } });
  assert.strictEqual(seen, 'form-tok');
  await signupBlockReason(req({ turnstileToken: 'json-tok' }), 'a@gmail.com', { verifyTurnstile: async (t) => { seen = t; return { ok: true }; } });
  assert.strictEqual(seen, 'json-tok');
});
