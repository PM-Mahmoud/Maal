'use strict';
// HEL-228: memory watchdog logs heap size and masked in-flight paths over threshold.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { createWatchdog, maskPath } = require('../lib/memory-watchdog');

const MB = 1024 * 1024;

test('maskPath drops the query and masks ids, emails and tokens', () => {
  assert.equal(maskPath('/api/v1/advisor/threads/17?x=secret'), '/api/v1/advisor/threads/:n');
  assert.equal(maskPath('/api/v1/vault/3f2b1c9a-8d7e-4f6a-9b2c-1d2e3f4a5b6c'), '/api/v1/vault/:id');
  assert.equal(maskPath('/unsubscribe/someone@example.test'), '/unsubscribe/:id');
  assert.equal(maskPath('/api/v1/score/compute'), '/api/v1/score/compute');
});

function fakeReqRes(url) {
  const res = new EventEmitter();
  return { req: { method: 'GET', originalUrl: url }, res };
}

test('below threshold: no log', () => {
  const logs = [];
  const w = createWatchdog({ thresholdMb: 600, memoryUsage: () => ({ heapUsed: 100 * MB, rss: 150 * MB }), log: (...a) => logs.push(a) });
  assert.equal(w.check(), null);
  assert.equal(logs.length, 0);
});

test('above threshold: logs heap and in-flight paths, oldest first', () => {
  const logs = [];
  let t = 1000;
  const w = createWatchdog({ thresholdMb: 600, memoryUsage: () => ({ heapUsed: 900 * MB, rss: 1100 * MB }), log: (...a) => logs.push(a), now: () => t });
  const a = fakeReqRes('/api/v1/transactions?q=x');
  w.middleware(a.req, a.res, () => {});
  t = 5000;
  const b = fakeReqRes('/api/v1/score/compute');
  w.middleware(b.req, b.res, () => {});
  t = 11000;
  const payload = w.check();
  assert.equal(payload.heapUsedMb, 900);
  assert.equal(payload.inFlight, 2);
  assert.deepEqual(payload.requests, ['GET /api/v1/transactions (10s)', 'GET /api/v1/score/compute (6s)']);
  assert.equal(logs.length, 1);
});

test('finished and closed requests leave the in-flight list', () => {
  const w = createWatchdog({ memoryUsage: () => ({ heapUsed: 0, rss: 0 }) });
  const a = fakeReqRes('/a');
  const b = fakeReqRes('/b');
  w.middleware(a.req, a.res, () => {});
  w.middleware(b.req, b.res, () => {});
  a.res.emit('finish');
  b.res.emit('close');
  b.res.emit('finish');
  assert.equal(w._inFlight.size, 0);
});
