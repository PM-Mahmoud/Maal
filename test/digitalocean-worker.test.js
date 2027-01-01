'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

async function send(request) {
  const { default: worker } = await import('../infra/cloudflare/digitalocean-worker.mjs');
  const realFetch = globalThis.fetch;
  let seen;
  globalThis.fetch = async (req, init) => { seen = { req, init }; return new Response('ok'); };
  try { await worker.fetch(request); } finally { globalThis.fetch = realFetch; }
  return seen;
}

test('sends the visitor to DigitalOcean by its own name, keeping path, method, body and rule headers', async () => {
  const { req, init } = await send(new Request('https://app.hellomaal.com/api/v1/x?y=1', {
    method: 'POST', body: 'hello',
    headers: { 'X-Maal-Host': 'app.hellomaal.com', 'X-Maal-Origin-Secret': 'made-up', Cookie: 'a=b' },
  }));
  assert.equal(req.url, 'https://maal-3yw39.ondigitalocean.app/api/v1/x?y=1');
  assert.equal(req.method, 'POST');
  assert.equal(await req.text(), 'hello');
  assert.equal(req.headers.get('X-Maal-Host'), 'app.hellomaal.com');
  assert.equal(req.headers.get('X-Maal-Origin-Secret'), 'made-up');
  assert.equal(req.headers.get('Cookie'), 'a=b');
  assert.equal(init.redirect, 'manual');
});

test("replaces a visitor's own X-Maal-Client-IP with the address Cloudflare saw", async () => {
  const forged = { 'X-Maal-Client-IP': '203.0.113.9' };
  const known = await send(new Request('https://app.hellomaal.com/', { headers: { ...forged, 'CF-Connecting-IP': '198.51.100.7' } }));
  assert.equal(known.req.headers.get('X-Maal-Client-IP'), '198.51.100.7');
  const unknown = await send(new Request('https://app.hellomaal.com/', { headers: forged }));
  assert.equal(unknown.req.headers.get('X-Maal-Client-IP'), '');
});

test("sends the Access token under our own name, and never a visitor's own", async () => {
  const forged = { 'X-Maal-Access-Jwt': 'forged' };
  const signedIn = await send(new Request('https://admin.hellomaal.com/admin', { headers: { ...forged, 'Cf-Access-Jwt-Assertion': 'from-access' } }));
  assert.equal(signedIn.req.headers.get('X-Maal-Access-Jwt'), 'from-access');
  const signedOut = await send(new Request('https://app.hellomaal.com/', { headers: forged }));
  assert.equal(signedOut.req.headers.get('X-Maal-Access-Jwt'), null);
});

// Behind the Worker the app's Host is DigitalOcean's own, so the sign-in check
// must compare a browser's Origin with the verified visitor hostname.
test('sign-in works through the Worker in a browser that sends no Sec-Fetch-Site', async () => {
  const express = require('express');
  const { createOriginLock } = require('../lib/origin-lock');
  const { applySecurityHeaders } = require('../lib/security-headers');
  const app = express();
  app.set('trust proxy', 1);
  app.use(createOriginLock('made-up'));
  applySecurityHeaders(app);
  app.post('/login', (req, res) => res.sendStatus(204));
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  const post = async (Origin) => (await fetch(`http://127.0.0.1:${server.address().port}/login`, {
    method: 'POST',
    headers: { Origin, 'X-Maal-Origin-Secret': 'made-up', 'X-Maal-Host': 'app.hellomaal.com', 'X-Forwarded-Proto': 'https' },
  })).status;
  try {
    assert.equal(await post('https://app.hellomaal.com'), 204);
    assert.equal(await post('https://evil.example'), 403);
    assert.equal(await post(`https://127.0.0.1:${server.address().port}`), 403);
  } finally { server.close(); }
});
