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

test('radarEvaluateLimiter caps manual evaluations per user (6), not across users', async () => {
  const a = await hit(limiters.radarEvaluateLimiter, 101);
  const b = await hit(limiters.radarEvaluateLimiter, 102);
  try {
    for (let i = 0; i < 6; i++) assert.equal(await a.call(), 200);
    assert.equal(await a.call(), 429);
    // same limiter store, different user: unaffected
    assert.equal(await b.call(), 200);
  } finally { a.close(); b.close(); }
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
