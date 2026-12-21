'use strict';
// A client must not be able to pick the address it is rate limited by.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const express = require('express');
const { ORIGIN_HEADER, createOriginLock, trustProxySetting, clientIP } = require('../lib/origin-lock');

const SECRET = 'dummy-value-used-only-in-tests';

// A fresh limiter per server, so counts never carry over between tests.
async function start(t, { env, secret = '' }) {
  delete require.cache[require.resolve('../lib/rate-limiters')];
  const { authLimiter } = require('../lib/rate-limiters');
  const app = express();
  app.use(createOriginLock(secret));
  app.set('trust proxy', trustProxySetting(env));
  app.post('/login', authLimiter, (req, res) => res.json({ ip: clientIP(req), secure: req.secure }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  return (headers) => fetch(`http://127.0.0.1:${server.address().port}/login`, { method: 'POST', headers });
}

async function statuses(call, headersFor) {
  const out = [];
  for (let i = 1; i <= 12; i++) out.push((await call(headersFor(i))).status);
  return out;
}
const TEN_THEN_REFUSED = [...Array(10).fill(200), 429, 429];

test('with no proxy in front, changing X-Forwarded-For does not reset the limit', async (t) => {
  const call = await start(t, { env: { NODE_ENV: 'development' } });
  assert.deepEqual(await statuses(call, (i) => ({ 'x-forwarded-for': `10.0.0.${i}` })), TEN_THEN_REFUSED);
});

test('behind the production proxy, only the address it appended counts', async (t) => {
  const call = await start(t, { env: { NODE_ENV: 'production' } });
  const first = await (await call({ 'x-forwarded-for': '10.0.0.99, 203.0.113.7', 'x-forwarded-proto': 'https' })).json();
  assert.deepEqual(first, { ip: '203.0.113.7', secure: true });
  const rest = await statuses(call, (i) => ({ 'x-forwarded-for': `10.0.0.${i}, 203.0.113.7` }));
  assert.deepEqual(rest, [...Array(9).fill(200), 429, 429, 429]);
  assert.equal((await call({ 'x-forwarded-for': '203.0.113.8' })).status, 200, 'another visitor has their own limit');
});

test('with the origin lock on, the limit follows the address Cloudflare verified', async (t) => {
  const call = await start(t, { env: { NODE_ENV: 'production' }, secret: SECRET });
  const via = (ip, i) => ({ [ORIGIN_HEADER]: SECRET, 'cf-connecting-ip': ip, 'x-forwarded-for': `10.0.0.${i}` });
  assert.deepEqual(await statuses(call, (i) => via('198.51.100.7', i)), TEN_THEN_REFUSED);
  assert.equal((await call(via('198.51.100.8', 1))).status, 200);
  assert.equal((await call({ 'cf-connecting-ip': '198.51.100.9' })).status, 403, 'skipping Cloudflare is refused');
});

test('the server uses this setting, and no code reads X-Forwarded-For itself', () => {
  const root = path.join(__dirname, '..');
  assert.match(fs.readFileSync(path.join(root, 'server.js'), 'utf8'), /app\.set\('trust proxy', require\('\.\/lib\/origin-lock'\)\.trustProxySetting\(\)\)/);
  for (const dir of ['routes', 'lib', 'services']) {
    for (const file of fs.readdirSync(path.join(root, dir), { recursive: true }).filter((f) => f.endsWith('.js'))) {
      assert.doesNotMatch(fs.readFileSync(path.join(root, dir, file), 'utf8'), /['"`]x-forwarded-for['"`]/i, `${dir}/${file}: use clientIP(req)`);
    }
  }
});
