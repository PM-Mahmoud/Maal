'use strict';
// routes/estate-planning.js: session guard, webhook signature path (no session), consent gate.
// db/estate is stubbed through the require cache, so no database is needed.
const assert = require('assert');
const path = require('path');
const express = require('express');
const sub = require('../lib/estate-submission');

const calls = [];
const stub = {
  findSubmissionByReference: async (ref) => (ref === 'ref_1' ? { id: 5, user_id: 42, status: 'in_review' } : null),
  updateSubmissionStatus: async (...args) => { calls.push(['update', ...args]); return {}; },
  addConsent: async () => { calls.push(['consent']); return { id: 1 }; },
  getPlan: async () => null,
};
require.cache[path.resolve(__dirname, '../db/estate.js')] = { id: 'db/estate', filename: 'db/estate', loaded: true, exports: stub };

process.env.WILL_PROVIDER_WEBHOOK_SECRET = 'whsec_router_test';
const router = require('../routes/estate-planning');

function makeApp(session) {
  const app = express();
  // Mirrors server.js: JSON is parsed globally before the router.
  app.use(express.json());
  app.use((req, _res, next) => { req.session = session; next(); });
  app.use('/api', router);
  return app;
}

async function request(app, method, url, { body, headers = {} } = {}) {
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method, headers: body instanceof FormData ? headers : { 'Content-Type': 'application/json', ...headers },
      body: body == null ? undefined : body,
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  } finally {
    server.close();
  }
}

function signedForm(fields) {
  const body = new FormData();
  body.append('file', new Blob(['test'], { type: 'application/pdf' }), 'signed.pdf');
  for (const [name, value] of fields) body.append(name, value);
  return { body };
}

(async () => {
  const anon = makeApp(null);
  assert.strictEqual((await request(anon, 'GET', '/api/v1/estate-planning')).status, 401);
  assert.strictEqual((await request(anon, 'PUT', '/api/v1/estate-planning/basic', { body: '{}' })).status, 401);

  // Webhook: no session needed, but the signature must verify.
  const body = JSON.stringify({ id: 'ref_1', status: 'approved' });
  let r = await request(anon, 'POST', '/api/v1/estate-planning/provider-webhook', { body, headers: { 'X-Signature': 't=1,v1=' + '0'.repeat(64) } });
  assert.strictEqual(r.status, 401);
  r = await request(anon, 'POST', '/api/v1/estate-planning/provider-webhook', { body });
  assert.strictEqual(r.status, 401, 'missing signature');
  assert.strictEqual(calls.length, 0);
  const sig = sub.signPayload(body, 'whsec_router_test', Math.floor(Date.now() / 1000));
  r = await request(anon, 'POST', '/api/v1/estate-planning/provider-webhook', { body, headers: { 'X-Signature': sig } });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(calls[0], ['update', 42, 5, 'ready_to_sign', null, 'webhook'], 'update scoped by owner and id');

  // An illegal transition (in_review → submitted) is acknowledged but not applied.
  calls.length = 0;
  const back = JSON.stringify({ id: 'ref_1', status: 'received' });
  r = await request(anon, 'POST', '/api/v1/estate-planning/provider-webhook', { body: back, headers: { 'X-Signature': sub.signPayload(back, 'whsec_router_test', Math.floor(Date.now() / 1000)) } });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(calls.length, 0);

  // Consent gate: nothing happens without consent: true and the current version.
  const authed = makeApp({ userId: 42 });
  r = await request(authed, 'POST', '/api/v1/estate-planning/submit', { body: JSON.stringify({ consent: false }) });
  assert.strictEqual(r.status, 400);
  assert.match(r.json.error, /Tick the box/);
  r = await request(authed, 'POST', '/api/v1/estate-planning/submit', { body: JSON.stringify({ consent: true, consentVersion: 'old' }) });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(calls.filter((c) => c[0] === 'consent').length, 0, 'no consent row without the box ticked');

  const signedPath = '/api/v1/estate-planning/documents/signed';
  const signedFields = [['witnessed', 'true'], ['signed_on', '07/03/2020']];
  r = await request(authed, 'POST', signedPath, signedForm(signedFields));
  assert.strictEqual(r.status, 404, 'valid flat form reaches the plan lookup');
  assert.strictEqual(r.json.error, 'Start your estate plan first.');
  r = await request(authed, 'POST', signedPath, signedForm([...signedFields, ['extra[0]', 'test']]));
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.json.error, 'Upload fields must not be nested.');
  r = await request(authed, 'POST', signedPath, signedForm([...signedFields, ['signed_on', '08/03/2020']]));
  assert.strictEqual(r.status, 400);
  assert.match(r.json.error, /Enter the date you signed/);

  // Validation errors never reach the database.
  r = await request(authed, 'PUT', '/api/v1/estate-planning/distributions', { body: JSON.stringify({ mode: 'custom', beneficiaries: [{ name: 'A', percent: '60' }, { name: 'B', percent: '30' }] }) });
  assert.strictEqual(r.status, 400);
  assert.match(r.json.error, /10% is still unallocated/);
  r = await request(authed, 'PATCH', '/api/v1/estate-planning/people/7/contact', { body: JSON.stringify({ email: 'nope' }) });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.json.errors.email, 'Enter a valid email address.');

  console.log('estate-router tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
