'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const sub = require('../lib/estate-submission');
const { createRecipientThrottle } = require('../lib/recipient-throttle');
const pool = require('../db/pool');

test('estate webhook replay guard accepts a signature once', () => {
  const guard = sub.createReplayGuard();
  const header = sub.signPayload('{"id":"a"}', 'secret', 1000);
  assert.equal(guard.firstSeen(header, 1000), true);
  assert.equal(guard.firstSeen(header, 1001), false);
  assert.equal(guard.firstSeen(sub.signPayload('{"id":"b"}', 'secret', 1000), 1001), true);
  assert.equal(guard.firstSeen('garbage', 1001), false);
  // Entries expire after the TTL (by then the timestamp check rejects the replay anyway).
  assert.equal(guard.firstSeen(header, 1000 + 601), true);
});

test('recipient throttle caps sends per address per window', () => {
  let t = 0;
  const throttle = createRecipientThrottle({ max: 2, windowMs: 1000, now: () => t });
  assert.equal(throttle.allow('A@example.com'), true);
  assert.equal(throttle.allow('a@example.com'), true);
  assert.equal(throttle.allow('a@example.com'), false);
  assert.equal(throttle.allow('b@example.com'), true);
  t = 1500;
  assert.equal(throttle.allow('a@example.com'), true);
  assert.equal(throttle.allow(''), false);
});

test('admin invites only mark rows that gave contact consent', async () => {
  const calls = [];
  pool.query = async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; };
  await require('../db/waitlist').markInvited([1, 2]);
  assert.match(calls[0].sql, /consent_contact = TRUE/);
});
