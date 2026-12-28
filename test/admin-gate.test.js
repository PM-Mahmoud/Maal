'use strict';
// /admin off the public site and /health without integration detail.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createAdminGate } = require('../lib/admin-gate');

const ADMIN_PASSWORD = 'local-test-admin';

function run(gate, { path: p = '/admin', hostname = 'hellomaal.com', ip = '203.0.113.5' } = {}) {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, send() { this.sent = true; return this; } };
  let passed = false;
  gate({ path: p, hostname, ip, get: (n) => (n.toLowerCase() === 'host' ? hostname : undefined) }, res, () => { passed = true; });
  return passed ? 'next' : res.statusCode;
}

test('local work needs only the password; without it /admin is closed', () => {
  assert.equal(run(createAdminGate({ ADMIN_PASSWORD })), 'next');
  for (const p of ['/admin', '/ADMIN', '/admin/login', '/admin/operations', '/admin/waitlist.csv']) {
    assert.equal(run(createAdminGate({}), { path: p }), 404, p);
  }
  assert.equal(run(createAdminGate({}), { path: '/app' }), 'next');
});

test('every refusal is the site 404 page, whatever the reason', () => {
  const access = { CF_ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com', CF_ACCESS_AUD: 'a'.repeat(64) };
  for (const env of [{}, { ADMIN_PASSWORD, NODE_ENV: 'production' }, { ADMIN_PASSWORD, ...access },
    { ADMIN_PASSWORD, ADMIN_HOST: 'admin.hellomaal.com' }, { ADMIN_PASSWORD, ADMIN_ALLOWED_IPS: '192.0.2.1' }]) {
    const notFound = (_req, res) => { res.statusCode = 'site 404'; };
    assert.equal(run(createAdminGate(env, { notFound })), 'site 404', JSON.stringify(env));
  }
});

test('ADMIN_HOST serves /admin only on the admin host', () => {
  const gate = createAdminGate({ ADMIN_PASSWORD, ADMIN_HOST: 'Admin.HelloMaal.com' });
  assert.equal(run(gate, { hostname: 'admin.hellomaal.com' }), 'next');
  assert.equal(run(gate, { hostname: 'hellomaal.com' }), 404);
  assert.equal(run(gate, { path: '/admin/operations', hostname: 'www.hellomaal.com' }), 404);
  assert.equal(run(gate, { path: '/administrator', hostname: 'hellomaal.com' }), 'next', 'only /admin and /admin/*');
  assert.equal(run(gate, { path: '/app', hostname: 'hellomaal.com' }), 'next');
});

test('ADMIN_ALLOWED_IPS lets only listed IPs reach /admin', () => {
  const gate = createAdminGate({ ADMIN_PASSWORD, ADMIN_ALLOWED_IPS: '198.51.100.7, 203.0.113.5' });
  assert.equal(run(gate, { ip: '203.0.113.5' }), 'next');
  assert.equal(run(gate, { ip: '192.0.2.1' }), 404);
  assert.equal(run(gate, { path: '/admin/login', ip: '192.0.2.1' }), 404);
  assert.equal(run(gate, { path: '/', ip: '192.0.2.1' }), 'next');
});

test('upper- or mixed-case admin paths are gated too', () => {
  const gate = createAdminGate({ ADMIN_PASSWORD, ADMIN_HOST: 'admin.hellomaal.com', ADMIN_ALLOWED_IPS: '203.0.113.5' });
  for (const p of ['/ADMIN', '/Admin/login', '/aDmIn/operations']) {
    assert.equal(run(gate, { path: p, hostname: 'hellomaal.com' }), 404, p);
    assert.equal(run(gate, { path: p, hostname: 'admin.hellomaal.com', ip: '192.0.2.1' }), 404, p);
  }
});

test('the gate is mounted before the admin routes', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const gateAt = server.indexOf("require('./lib/admin-gate').createAdminGate(process.env, { notFound: sendNotFound })");
  assert.ok(gateAt > 0 && gateAt < server.indexOf("app.use(require('./routes/admin'))"));
});

test('public /health carries no integration flags; /internal/health needs a secret', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const start = server.indexOf("app.get('/health'");
  const publicHandler = server.slice(start, server.indexOf("app.get('/internal/health'"));
  assert.ok(start > 0 && publicHandler.length > 0);
  assert.ok(!/integrations|stripe|azure/i.test(publicHandler), 'public /health must not list integrations');
  const internal = server.slice(server.indexOf("app.get('/internal/health'"));
  assert.match(internal.slice(0, 300), /checkCronSecret\(req, 'HEALTH_CHECK_SECRET'\)\) return res\.status\(404\)/);
});
