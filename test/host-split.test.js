'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHostSplit, classifyPath, readConfig } = require('../lib/host-split');

const env = { APP_HOST: 'app.hellomaal.com', MARKETING_HOST: 'hellomaal.com' };

function run(split, { host, path, method = 'GET' }) {
  const [p] = path.split('?');
  const req = { method, path: p, originalUrl: path, get: (n) => (n.toLowerCase() === 'host' ? host : undefined) };
  const out = { passed: false };
  split(req, {
    redirect(code, url) { out.code = code; out.url = url; },
    status(code) { out.code = code; return this; },
    type() { return this; },
    send(body) { out.body = body; },
  }, () => { out.passed = true; });
  return out;
}

test('off when APP_HOST is unset or names the marketing host', () => {
  assert.equal(readConfig({}), null);
  assert.equal(readConfig({ APP_HOST: 'hellomaal.com', MARKETING_HOST: 'hellomaal.com' }), null);
  assert.deepEqual(run(createHostSplit({}), { host: 'hellomaal.com', path: '/app' }), { passed: true });
});

test('MARKETING_HOST defaults to APP_HOST without its first label', () => {
  const cfg = readConfig({ APP_HOST: 'https://App.HelloMaal.com/' });
  assert.equal(cfg.appHost, 'app.hellomaal.com');
  assert.equal(cfg.marketingHost, 'hellomaal.com');
  assert.deepEqual([...cfg.publicHosts].sort(), ['app.hellomaal.com', 'hellomaal.com', 'www.hellomaal.com']);
});

test('paths are sorted into public, app and shared', () => {
  for (const p of ['/', '/pricing', '/terms', '/api/waitlist', '/api/waitlist/status', '/waitlist/confirm', '/robots.txt']) {
    assert.equal(classifyPath(p), 'marketing', p);
  }
  for (const p of ['/app', '/app/home', '/login', '/signup', '/auth/google/callback', '/api/v1/me', '/billing/checkout', '/score', '/r/abc', '/admin', '/subscribe', '/welcome']) {
    assert.equal(classifyPath(p), 'app', p);
  }
  assert.equal(classifyPath('/health'), 'health');
  for (const p of ['/internal/health', '/billing/webhook', '/.well-known/security.txt']) {
    assert.equal(classifyPath(p), 'shared', p);
  }
});

test('app paths on the marketing host go to the app host, keeping the query', () => {
  const split = createHostSplit(env);
  assert.deepEqual(run(split, { host: 'hellomaal.com', path: '/login?next=%2Fapp' }), {
    passed: false, code: 307, url: 'https://app.hellomaal.com/login?next=%2Fapp',
  });
  assert.equal(run(split, { host: 'hellomaal.com', path: '/api/v1/me', method: 'POST' }).code, 307);
});

test('public pages on the app host go to the marketing host; / opens the app', () => {
  const split = createHostSplit(env);
  assert.deepEqual(run(split, { host: 'app.hellomaal.com', path: '/pricing' }), {
    passed: false, code: 307, url: 'https://hellomaal.com/pricing',
  });
  assert.deepEqual(run(split, { host: 'app.hellomaal.com', path: '/' }), { passed: false, code: 302, url: '/app' });
  assert.equal(run(split, { host: 'app.hellomaal.com', path: '/robots.txt' }).body, 'User-agent: *\nDisallow: /\n');
});

test('each host serves its own pages, shared paths and other hosts pass through', () => {
  const split = createHostSplit(env);
  assert.equal(run(split, { host: 'hellomaal.com', path: '/' }).passed, true);
  assert.equal(run(split, { host: 'app.hellomaal.com', path: '/app/home' }).passed, true);
  assert.equal(run(split, { host: 'hellomaal.com', path: '/billing/webhook', method: 'POST' }).passed, true);
  assert.equal(run(split, { host: 'maal-x1.ondigitalocean.app', path: '/app' }).passed, true);
  assert.equal(run(split, { host: 'www.hellomaal.com', path: '/login' }).passed, true);
  assert.equal(run(split, { host: 'app.hellomaal.com:443', path: '/pricing' }).code, 307);
});

test('/health is hidden on the public hostnames and kept for the platform probe', () => {
  const split = createHostSplit(env);
  for (const host of ['hellomaal.com', 'www.hellomaal.com', 'app.hellomaal.com']) {
    assert.equal(run(split, { host, path: '/health' }).body, 'Not found', host);
  }
  assert.equal(run(split, { host: 'maal-x1.ondigitalocean.app', path: '/health' }).passed, true);
  assert.equal(run(split, { host: '10.0.0.5:8080', path: '/health' }).passed, true);
  assert.equal(run(createHostSplit({}), { host: 'hellomaal.com', path: '/health' }).passed, true, 'off without APP_HOST');
});
