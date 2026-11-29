'use strict';
// Deterministic tests for lib/estate-submission.js and services/will-provider.js.
const assert = require('assert');
const sub = require('../lib/estate-submission');

(async () => {
  // ─── Transitions ─────────────────────────────────────────────────────────
  assert.ok(sub.canTransition('draft', 'submitted'));
  assert.ok(sub.canTransition('submitted', 'in_review'));
  assert.ok(sub.canTransition('in_review', 'changes_requested'));
  assert.ok(sub.canTransition('changes_requested', 'submitted'));
  assert.ok(sub.canTransition('in_review', 'ready_to_sign'));
  assert.ok(sub.canTransition('ready_to_sign', 'signed'));
  assert.ok(!sub.canTransition('draft', 'signed'));
  assert.ok(!sub.canTransition('signed', 'in_review'));
  assert.ok(!sub.canTransition('ready_to_sign', 'in_review'));
  assert.ok(!sub.canTransition('submitted', 'bogus'));
  for (const s of sub.STATUSES) assert.ok(sub.STATUS_COPY[s].next, `copy for ${s}`);

  // ─── Provider vocabulary ─────────────────────────────────────────────────
  assert.strictEqual(sub.mapProviderStatus('Under Review'), 'in_review');
  assert.strictEqual(sub.mapProviderStatus('approved'), 'ready_to_sign');
  assert.strictEqual(sub.mapProviderStatus('needs-changes'), 'changes_requested');
  assert.strictEqual(sub.mapProviderStatus('executed'), 'signed');
  assert.strictEqual(sub.mapProviderStatus('archived'), null);

  // ─── Timeline ────────────────────────────────────────────────────────────
  assert.deepStrictEqual(sub.timeline('in_review').map((s) => s.state), ['done', 'done', 'current', 'upcoming', 'upcoming']);
  assert.deepStrictEqual(sub.timeline('changes_requested').map((s) => s.state), ['done', 'done', 'attention', 'upcoming', 'upcoming']);
  assert.deepStrictEqual(sub.timeline('signed').map((s) => s.state), ['done', 'done', 'done', 'done', 'current']);

  // ─── Sandbox simulation ──────────────────────────────────────────────────
  const t0 = Date.parse('2026-11-30T00:00:00Z');
  assert.strictEqual(sub.sandboxStatusFor('2026-11-30T00:00:00Z', t0 + 30e3), 'submitted');
  assert.strictEqual(sub.sandboxStatusFor('2026-11-30T00:00:00Z', t0 + 2 * 60e3), 'in_review');
  assert.strictEqual(sub.sandboxStatusFor('2026-11-30T00:00:00Z', t0 + 60 * 60e3), 'ready_to_sign');
  assert.strictEqual(sub.sandboxStatusFor('nonsense', t0), 'submitted');

  // ─── Webhook signature verification ──────────────────────────────────────
  const secret = 'whsec_test_only';
  const body = JSON.stringify({ id: 'ref_1', status: 'approved' });
  const now = 1764460800;
  const header = sub.signPayload(body, secret, now);
  assert.match(header, /^t=1764460800,v1=[0-9a-f]{64}$/);
  assert.deepStrictEqual(sub.verifySignature(body, header, secret, now), { ok: true, reason: null });
  assert.deepStrictEqual(sub.verifySignature(Buffer.from(body), header, secret, now + 299), { ok: true, reason: null });
  assert.strictEqual(sub.verifySignature(body, header, secret, now + 301).reason, 'stale');
  assert.strictEqual(sub.verifySignature(body, header, 'wrong', now).reason, 'mismatch');
  assert.strictEqual(sub.verifySignature(body.replace('approved', 'signed'), header, secret, now).reason, 'mismatch');
  assert.strictEqual(sub.verifySignature(body, '', secret, now).reason, 'missing');
  assert.strictEqual(sub.verifySignature(body, 't=abc,v1=zz', secret, now).reason, 'malformed');
  assert.strictEqual(sub.verifySignature(body, header, '', now).reason, 'no_secret');

  // ─── Adapter: sandbox mode ───────────────────────────────────────────────
  delete process.env.WILL_PROVIDER_BASE_URL;
  delete process.env.WILL_PROVIDER_API_KEY;
  const provider = require('../services/will-provider');
  const origLog = console.log;
  const logs = [];
  console.log = (...a) => logs.push(a.join(' '));
  const payload = { willmaker: { legalName: 'Mahmoud Abumarzouq', dateOfBirth: '1990-03-07' } };
  const s1 = await provider.submitDraft(1, payload);
  await provider.submitDraft(1, payload);
  console.log = origLog;
  assert.strictEqual(provider.isConfigured(), false);
  assert.match(s1.referenceId, /^sbx_[0-9a-f-]{36}$/);
  assert.strictEqual(s1.status, 'submitted');
  assert.strictEqual(s1.sandbox, true);
  assert.strictEqual(logs.length, 1, 'sandbox notice logged once');
  assert.ok(!logs.join('').includes('Mahmoud'), 'payload never logged');
  const st = await provider.getStatus(s1.referenceId, { submittedAt: new Date(Date.now() - 10 * 60e3).toISOString() });
  assert.strictEqual(st.status, 'ready_to_sign');

  // ─── Adapter: live mode with stubbed fetch ───────────────────────────────
  process.env.WILL_PROVIDER_BASE_URL = 'https://provider.test/v1/';
  process.env.WILL_PROVIDER_API_KEY = 'test_key';
  const calls = [];
  provider._setFetchForTests(async (url, init) => {
    calls.push({ url, init });
    if (init.method === 'POST') return { ok: true, json: async () => ({ id: 'ref_9', status: 'received' }) };
    return { ok: true, json: async () => ({ status: 'action_required', note: 'Please confirm the spelling of a beneficiary name.' }) };
  });
  const live = await provider.submitDraft(1, payload);
  assert.deepStrictEqual(live, { referenceId: 'ref_9', status: 'submitted', sandbox: false });
  assert.strictEqual(calls[0].url, 'https://provider.test/v1/submissions');
  assert.strictEqual(calls[0].init.headers.Authorization, 'Bearer test_key');
  const ls = await provider.getStatus('ref_9');
  assert.deepStrictEqual(ls, { status: 'changes_requested', note: 'Please confirm the spelling of a beneficiary name.' });

  const errs = [];
  const origErr = console.error;
  console.error = (...a) => errs.push(a.join(' '));
  provider._setFetchForTests(async () => ({ ok: false, status: 500, json: async () => ({ echo: payload }) }));
  await assert.rejects(provider.submitDraft(1, payload), /could not reach our will provider/);
  assert.strictEqual(await provider.getStatus('ref_9'), null);
  console.error = origErr;
  assert.ok(!errs.join('').includes('Mahmoud'), 'errors never carry the payload');
  provider._setFetchForTests(null);

  // ─── Adapter: webhook handling ───────────────────────────────────────────
  process.env.WILL_PROVIDER_WEBHOOK_SECRET = secret;
  const nowS = Math.floor(Date.now() / 1000);
  const okHeader = sub.signPayload(body, secret, nowS);
  assert.deepStrictEqual(provider.handleWebhook(Buffer.from(body), okHeader), { ok: true, reason: null, event: { referenceId: 'ref_1', status: 'ready_to_sign', note: null } });
  assert.strictEqual(provider.handleWebhook(body, sub.signPayload(body, 'other', nowS)).ok, false);
  const unknown = JSON.stringify({ id: 'ref_1', status: 'archived' });
  assert.deepStrictEqual(provider.handleWebhook(unknown, sub.signPayload(unknown, secret, nowS)), { ok: true, reason: null, event: null });

  console.log('estate-submission tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
