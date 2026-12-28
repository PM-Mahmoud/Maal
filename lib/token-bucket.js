'use strict';
// lib/token-bucket.js
// Token-bucket rate limiting (HEL-243). Each key holds up to `capacity` tokens
// and earns `refillPerSec` back continuously, so a caller can burst up to the
// capacity and then proceeds at the refill rate. Unlike a fixed window there is
// no boundary where two full bursts can land back to back.
//
// State is in this process's memory: it resets on deploy and each instance
// keeps its own buckets. That is enough to stop a burst of model calls; the
// monthly plan quota in the database is what caps total spend.

const SWEEP_INTERVAL_MS = 60 * 1000;

function createTokenBucket({ capacity, refillPerSec, now = Date.now }) {
  if (!(capacity >= 1) || !(refillPerSec > 0)) {
    throw new Error('token bucket needs capacity >= 1 and refillPerSec > 0');
  }
  const buckets = new Map(); // key -> { tokens, at }
  let lastSweep = now();

  const refilled = (bucket, t) =>
    Math.min(capacity, bucket.tokens + (Math.max(0, t - bucket.at) / 1000) * refillPerSec);

  // A bucket that has refilled to capacity is the same as no bucket at all.
  function sweep(t) {
    if (t - lastSweep < SWEEP_INTERVAL_MS) return;
    lastSweep = t;
    for (const [key, bucket] of buckets) {
      if (refilled(bucket, t) >= capacity) buckets.delete(key);
    }
  }

  function take(key) {
    const t = now();
    sweep(t);
    const bucket = buckets.get(key);
    const tokens = bucket ? refilled(bucket, t) : capacity;
    if (tokens >= 1) {
      buckets.set(key, { tokens: tokens - 1, at: t });
      return { allowed: true, remaining: Math.floor(tokens - 1), retryAfterSec: 0 };
    }
    buckets.set(key, { tokens, at: t });
    return { allowed: false, remaining: 0, retryAfterSec: Math.ceil((1 - tokens) / refillPerSec) };
  }

  return { take, size: () => buckets.size };
}

// Express middleware. A refused request gets 429 with Retry-After and does not
// spend a token, so hammering the endpoint does not push the caller's next
// allowed request further out.
function tokenBucketLimiter({ capacity, refillPerSec, keyGenerator, message, now }) {
  const bucket = createTokenBucket({ capacity, refillPerSec, now });
  return function tokenBucketMiddleware(req, res, next) {
    const result = bucket.take(keyGenerator(req));
    res.set('RateLimit-Limit', String(capacity));
    res.set('RateLimit-Remaining', String(result.remaining));
    if (result.allowed) return next();
    res.set('Retry-After', String(result.retryAfterSec));
    return res.status(429).json(message);
  };
}

module.exports = { createTokenBucket, tokenBucketLimiter };
