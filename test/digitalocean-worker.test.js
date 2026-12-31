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
