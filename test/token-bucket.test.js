'use strict';
// Token bucket behind the Ask Maal chat limit (HEL-243). The clock is injected,
// so every case is deterministic.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createTokenBucket, tokenBucketLimiter } = require('../lib/token-bucket');

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

test('allows a burst up to capacity, then refuses', () => {
  const c = clock();
  const bucket = createTokenBucket({ capacity: 20, refillPerSec: 20 / 60, now: c.now });
  for (let i = 0; i < 20; i++) {
    const r = bucket.take('user:1');
    assert.equal(r.allowed, true);
    assert.equal(r.remaining, 19 - i);
  }
  const refused = bucket.take('user:1');
  assert.equal(refused.allowed, false);
  assert.equal(refused.remaining, 0);
  assert.equal(refused.retryAfterSec, 3);
});

test('refills continuously: one token every 3 seconds at 20 a minute', () => {
  const c = clock();
  const bucket = createTokenBucket({ capacity: 20, refillPerSec: 20 / 60, now: c.now });
  for (let i = 0; i < 20; i++) bucket.take('user:1');
  c.advance(2999);
  assert.equal(bucket.take('user:1').allowed, false);
  c.advance(1);
  assert.equal(bucket.take('user:1').allowed, true);
  assert.equal(bucket.take('user:1').allowed, false);
});

test('retryAfterSec counts down as the next token gets closer', () => {
  const c = clock();
  const bucket = createTokenBucket({ capacity: 2, refillPerSec: 0.1, now: c.now });
  bucket.take('k'); bucket.take('k');
  assert.equal(bucket.take('k').retryAfterSec, 10);
  c.advance(4000);
  assert.equal(bucket.take('k').retryAfterSec, 6);
});

test('refused requests do not spend tokens or delay the refill', () => {
  const c = clock();
  const bucket = createTokenBucket({ capacity: 1, refillPerSec: 1, now: c.now });
  assert.equal(bucket.take('k').allowed, true);
  for (let i = 0; i < 50; i++) { c.advance(10); assert.equal(bucket.take('k').allowed, false); }
  c.advance(500);
  assert.equal(bucket.take('k').allowed, true);
});

test('never holds more than capacity, however long the user is idle', () => {
  const c = clock();
  const bucket = createTokenBucket({ capacity: 3, refillPerSec: 1, now: c.now });
  bucket.take('k');
  c.advance(24 * 60 * 60 * 1000);
  for (let i = 0; i < 3; i++) assert.equal(bucket.take('k').allowed, true);
  assert.equal(bucket.take('k').allowed, false);
});

test('no double burst across a minute boundary (the fixed-window gap)', () => {
  const c = clock(59_000); // 1s before a wall-clock minute boundary
  const bucket = createTokenBucket({ capacity: 20, refillPerSec: 20 / 60, now: c.now });
  let allowed = 0;
  for (let i = 0; i < 20; i++) if (bucket.take('k').allowed) allowed++;
  c.advance(2000); // now past the boundary
  for (let i = 0; i < 20; i++) if (bucket.take('k').allowed) allowed++;
  assert.equal(allowed, 20);
});

test('keys are independent', () => {
  const c = clock();
  const bucket = createTokenBucket({ capacity: 1, refillPerSec: 1, now: c.now });
  assert.equal(bucket.take('user:1').allowed, true);
  assert.equal(bucket.take('user:1').allowed, false);
  assert.equal(bucket.take('user:2').allowed, true);
});

test('refilled buckets are swept so memory does not grow with every user seen', () => {
  const c = clock();
  const bucket = createTokenBucket({ capacity: 2, refillPerSec: 1, now: c.now });
  for (let i = 0; i < 100; i++) bucket.take(`user:${i}`);
  assert.equal(bucket.size(), 100);
  c.advance(61_000);
  bucket.take('user:new');
  assert.equal(bucket.size(), 1);
});

test('rejects a nonsensical configuration', () => {
  assert.throws(() => createTokenBucket({ capacity: 0, refillPerSec: 1 }));
  assert.throws(() => createTokenBucket({ capacity: 5, refillPerSec: 0 }));
});

test('middleware: passes with RateLimit headers, then 429 with Retry-After', () => {
  const c = clock();
  const limiter = tokenBucketLimiter({
    capacity: 1, refillPerSec: 0.5, now: c.now,
    keyGenerator: (req) => `user:${req.session.userId}`,
    message: { error: 'Too many requests. Please slow down.' },
  });
  const run = (userId) => {
    const out = { headers: {}, nexted: false };
    const res = {
      set: (k, v) => { out.headers[k] = v; return res; },
      status: (s) => { out.status = s; return res; },
      json: (b) => { out.body = b; return res; },
    };
    limiter({ session: { userId } }, res, () => { out.nexted = true; });
    return out;
  };
  const first = run(7);
  assert.equal(first.nexted, true);
  assert.deepEqual(first.headers, { 'RateLimit-Limit': '1', 'RateLimit-Remaining': '0' });
  const second = run(7);
  assert.equal(second.nexted, false);
  assert.equal(second.status, 429);
  assert.equal(second.headers['Retry-After'], '2');
  assert.deepEqual(second.body, { error: 'Too many requests. Please slow down.' });
  assert.equal(run(8).nexted, true);
});
