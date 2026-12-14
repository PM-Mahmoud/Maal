'use strict';
// Per-user caps for manual radar evaluation, phone-change SMS and Ask Maal
// chat (HEL-245), and that the routes actually carry them.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');
const limiters = require('../lib/rate-limiters');

async function hit(limiter, userId, statuses) {
  const app = express();
  app.set('trust proxy', true);
  app.use((req, _res, next) => { req.session = userId ? { userId } : {}; next(); });
  let i = 0;
  app.post('/x', limiter, (req, res) => res.status(statuses ? statuses[i++ % statuses.length] : 200).json({ ok: true }));
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const url = `http://127.0.0.1:${server.address().port}/x`;
  return { call: async () => (await fetch(url, { method: 'POST' })).status, close: () => { server.closeAllConnections(); server.close(); } };
}

test('radarEvaluateLimiter caps manual requests per user (6), not across users', async () => {
  const a = await hit(limiters.radarEvaluateLimiter, 101);
  const b = await hit(limiters.radarEvaluateLimiter, 102);
  try {
    for (let i = 0; i < 6; i++) assert.equal(await a.call(), 200);
    assert.equal(await a.call(), 429);
    // same limiter store, different user: unaffected
    assert.equal(await b.call(), 200);
  } finally { a.close(); b.close(); }
});

test('Radar batches reserve their full weight and share the budget with single runs', async (t) => {
  const radarDb = require('../db/radar');
  const radarService = require('../services/radar');
  const runs = [];
  t.mock.method(radarDb, 'listActiveRadarIds', async (userId, limit) => {
    assert.equal(limit, 7);
    return Array.from({ length: userId === 302 ? 7 : 4 }, (_, index) => index + 1);
  });
  t.mock.method(radarService, 'runRadar', async (id, userId, options) => {
    runs.push({ id, userId, options });
    return { alerted: true };
  });

  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.session = { userId: Number(req.get('Test-User')) };
    next();
  });
  app.use(require('../routes/api'));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const call = (userId, data = {}) => fetch(`http://127.0.0.1:${server.address().port}/v1/alerts/evaluate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Test-User': userId }, body: JSON.stringify({ data }),
  });

  assert.equal((await call(0)).status, 401);
  assert.equal((await call(302)).status, 422);
  assert.deepEqual(runs, []);

  const concurrent = await Promise.all([call(301), call(301)]);
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 429]);
  assert.deepEqual(await concurrent.find((r) => r.ok).json(), { fired: 4 });
  assert.ok(Number(concurrent.find((r) => r.status === 429).headers.get('Retry-After')) > 0);
  assert.deepEqual(runs, [1, 2, 3, 4].map((id) => ({ id, userId: 301, options: { activeOnly: true } })));

  assert.equal((await call(301, { alertId: 5 })).status, 200);
  assert.equal((await call(301, { alertId: 6 })).status, 200);
  assert.equal((await call(301, { alertId: 7 })).status, 429);
  assert.deepEqual(runs.slice(4), [5, 6].map((id) => ({ id, userId: 301, options: undefined })));
  assert.equal((await call(302, { alertId: 1 })).status, 200);
});

test('aiLimiter is a token bucket per user: a burst of 20, then refused, not across users', async () => {
  const a = await hit(limiters.aiLimiter, 201);
  const b = await hit(limiters.aiLimiter, 202);
  try {
    for (let i = 0; i < 20; i++) assert.equal(await a.call(), 200);
    assert.equal(await a.call(), 429);
    assert.equal(await a.call(), 429);
    assert.equal(await b.call(), 200);
  } finally { a.close(); b.close(); }
});

test('routes carry the limiters', () => {
  const find = (router, path) => router.stack.find(({ route }) => route?.path === path && route.methods.post).route.stack.map((l) => l.handle);
  assert.ok(find(require('../routes/api'), '/v1/alerts/evaluate').includes(limiters.radarEvaluateLimiter));
  for (const path of ['/v1/advisor/message', '/v1/advisor/stream']) {
    assert.equal(find(require('../routes/api'), path)[0], limiters.aiLimiter, `${path} must be rate limited before the handler runs`);
  }
});
