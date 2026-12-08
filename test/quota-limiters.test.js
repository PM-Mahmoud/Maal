'use strict';
// Per-user caps for manual radar evaluation and phone-change SMS, and that the
// routes actually carry them.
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

test('phoneChangeDailyLimiter allows 5 sent texts per user a day, ignores failed attempts', async () => {
  const failing = await hit(limiters.phoneChangeDailyLimiter, 201, [400]);
  try { for (let i = 0; i < 8; i++) assert.equal(await failing.call(), 400); } finally { failing.close(); }
  const ok = await hit(limiters.phoneChangeDailyLimiter, 202);
  try {
    for (let i = 0; i < 5; i++) assert.equal(await ok.call(), 200);
    assert.equal(await ok.call(), 429);
  } finally { ok.close(); }
});

test('routes carry the limiters', () => {
  const find = (router, path) => router.stack.find(({ route }) => route?.path === path && route.methods.post).route.stack.map((l) => l.handle);
  assert.ok(find(require('../routes/api'), '/v1/alerts/evaluate').includes(limiters.radarEvaluateLimiter));
  const send = find(require('../routes/auth'), '/api/account/phone/send-code');
  assert.ok(send.includes(limiters.otpLimiter) && send.includes(limiters.phoneChangeDailyLimiter));
});
