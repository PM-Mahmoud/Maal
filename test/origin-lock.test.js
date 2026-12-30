'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ORIGIN_HEADER, createOriginLock, clientIP } = require('../lib/origin-lock');

const fixtureSecret = 'dummy-value-used-only-in-tests';

function run(lock, { path = '/app', method = 'GET', secret, cloudIP } = {}) {
  const req = {
    path, method, ip: '192.0.2.10',
    get(name) {
      if (name === ORIGIN_HEADER) return secret;
      if (name === 'CF-Connecting-IP') return cloudIP;
    },
  };
  const outcome = { passed: false };
  lock(req, {
    status(code) { outcome.status = code; return this; },
    json(body) { outcome.body = body; },
  }, () => { outcome.passed = true; });
  return { ...outcome, ip: clientIP(req) };
}

test('the disabled origin lock keeps the existing rate-limit address', () => {
  assert.deepEqual(run(createOriginLock(''), { cloudIP: '198.51.100.10' }), {
    passed: true, ip: '192.0.2.10',
  });
});

test('the enabled lock refuses a missing or different secret', () => {
  const lock = createOriginLock(fixtureSecret);
  for (const secret of [undefined, 'invalid']) {
    assert.deepEqual(run(lock, { secret, cloudIP: '198.51.100.10' }), {
      passed: false, ip: '192.0.2.10', status: 403, body: { error: 'Forbidden' },
    });
  }
});

test('only authorised traffic with a valid Cloudflare address changes the key', () => {
  const lock = createOriginLock(fixtureSecret);
  for (const cloudIP of ['198.51.100.10', '2001:db8::5']) {
    assert.deepEqual(run(lock, { secret: fixtureSecret, cloudIP }), {
      passed: true, ip: cloudIP,
    });
  }
  for (const cloudIP of [undefined, 'unknown']) {
    assert.deepEqual(run(lock, { secret: fixtureSecret, cloudIP }), {
      passed: true, ip: '192.0.2.10',
    });
  }
});

test('only exact read-only health checks bypass an enabled lock', () => {
  const lock = createOriginLock(fixtureSecret);
  for (const method of ['GET', 'HEAD']) {
    assert.deepEqual(run(lock, { path: '/health', method, cloudIP: '198.51.100.10' }), {
      passed: true, ip: '192.0.2.10',
    });
  }
  assert.equal(run(lock, { path: '/health', method: 'POST' }).status, 403);
  assert.equal(run(lock, { path: '/health/other' }).status, 403);
});

test('the visitor host comes from Cloudflare only when the origin secret checks out', () => {
  const { visitorHost } = require('../lib/origin-lock');
  const make = (headers) => ({
    path: '/app', method: 'GET', ip: '192.0.2.10',
    get(name) { return headers[name.toLowerCase()]; },
  });
  const pass = (lock, req) => { let ok = false; lock(req, { status() { return this; }, json() {} }, () => { ok = true; }); return ok; };

  const locked = createOriginLock(fixtureSecret);
  const good = make({ host: 'maal-x1.ondigitalocean.app', 'x-maal-origin-secret': fixtureSecret, 'x-maal-host': 'App.HelloMaal.com' });
  assert.equal(pass(locked, good), true);
  assert.equal(visitorHost(good), 'app.hellomaal.com');

  const junk = make({ host: 'maal-x1.ondigitalocean.app', 'x-maal-origin-secret': fixtureSecret, 'x-maal-host': 'evil.com/<x>' });
  assert.equal(pass(locked, junk), true);
  assert.equal(visitorHost(junk), 'maal-x1.ondigitalocean.app');

  const open = make({ host: 'hellomaal.com', 'x-maal-host': 'app.hellomaal.com' });
  assert.equal(pass(createOriginLock(''), open), true);
  assert.equal(visitorHost(open), 'hellomaal.com', 'an unverified header is ignored');
});

test('VISITOR_IP_HEADER replaces CF-Connecting-IP, and only behind the origin secret', () => {
  const make = (secret) => ({
    path: '/app', method: 'GET', ip: '192.0.2.10',
    get(name) { return { [ORIGIN_HEADER]: secret, 'CF-Connecting-IP': '203.0.113.9', 'X-Maal-Client-IP': '198.51.100.10' }[name]; },
  });
  const res = { status() { return this; }, json() {} };
  const lock = createOriginLock(fixtureSecret, 'X-Maal-Client-IP');
  const good = make(fixtureSecret);
  lock(good, res, () => {});
  assert.equal(clientIP(good), '198.51.100.10');
  const forged = make('invalid');
  lock(forged, res, () => {});
  assert.equal(clientIP(forged), '192.0.2.10');
  const unset = make(fixtureSecret);
  createOriginLock(fixtureSecret, '')(unset, res, () => {});
  assert.equal(clientIP(unset), '203.0.113.9', 'unset: a visitor cannot send the header themselves');
});

test('/health through Cloudflare keeps the visitor hostname, so public hostnames can hide it', () => {
  const { visitorHost } = require('../lib/origin-lock');
  const make = (secret) => ({
    path: '/health', method: 'GET', ip: '192.0.2.10',
    get(name) { return { host: 'maal-x1.ondigitalocean.app', [ORIGIN_HEADER.toLowerCase()]: secret, 'x-maal-host': 'app.hellomaal.com' }[name.toLowerCase()]; },
  });
  for (const [secret, host] of [[fixtureSecret, 'app.hellomaal.com'], [undefined, 'maal-x1.ondigitalocean.app'], ['invalid', 'maal-x1.ondigitalocean.app']]) {
    const req = make(secret);
    let passed = false;
    createOriginLock(fixtureSecret)(req, {}, () => { passed = true; });
    assert.equal(passed, true);
    assert.equal(visitorHost(req), host);
  }
});
