'use strict';
// A request with no body must never reach a handler as `req.body === undefined`
// (HEL-401). Express 5 stopped filling it in; lib/empty-body.js does it instead.
//
// This mounts every routes/ file server.js mounts, signs in, and sends each of
// their POST, PUT, PATCH and DELETE routes a request with no body at all.
// (server.js's own /contact and the CSP report route sit behind the same
// middleware; the first test checks the order.) A route must give
// the answer it gives to an empty JSON object, and never a crash on
// `req.body.x`. The last test takes the middleware away and expects crashes, so
// the sweep is known to catch them.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');
const { test } = require('node:test');

const USER = 77;
process.env.PARTNER_ADMIN_USER_IDS = String(USER);
process.env.ADMIN_PASSWORD = 'test-only';
// No live service from a test, even when a developer's shell has keys set.
for (const key of ['STRIPE_SECRET_KEY', 'ANTHROPIC_API_KEY', 'AZURE_OPENAI_API_KEY']) delete process.env[key];

const query = async () => ({ rows: [], rowCount: 0 });
global.__maalPool = { query, connect: async () => ({ query, release() {} }), on() {} };
const realFetch = global.fetch;
global.fetch = async () => { throw new Error('network disabled in the empty-body sweep'); };

const express = require('express');
const { emptyBody } = require('../lib/empty-body');

const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const mounts = [...serverSource.matchAll(/^app\.use\((?:'([^']*)', )?require\('\.\/routes\/([\w-]+)'\)\);/gm)]
  .map((m) => ({ prefix: m[1] || '', name: m[2] }));
const WRITES = ['post', 'put', 'patch', 'delete'];
const fill = (p) => p.replace(/:(\w+)\??/g, '1').replace(/\{\*\w+\}/g, 'x');

function build({ withEmptyBody }) {
  const app = express();
  app.set('trust proxy', true);
  if (withEmptyBody) app.use(emptyBody);
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use((req, res, next) => {
    const now = Date.now();
    req.session = {
      userId: USER, email: 'member@example.com', credentialVersion: 0,
      admin: { email: null, startedAt: now, seenAt: now },
      save(cb) { if (cb) cb(); }, regenerate(cb) { if (cb) cb(); }, destroy(cb) { if (cb) cb(); },
    };
    // Which page a form answers with is not this test's concern.
    res.render = (_view, _locals, cb) => (typeof cb === 'function' ? cb(null, '') : res.send('page'));
    next();
  });
  const routes = [];
  for (const { prefix, name } of mounts) {
    const router = require(`../routes/${name}`);
    app.use(prefix || '/', router);
    for (const { route } of router.stack || []) { // dashboard-redirect is a plain function
      if (!route) continue;
      for (const p of [route.path].flat()) {
        for (const method of WRITES) {
          if (route.methods[method] || route.methods._all) routes.push({ method: method.toUpperCase(), url: prefix + fill(p) });
        }
      }
    }
  }
  app.use((err, _req, res, _next) => {
    console.error(err);
    if (!res.headersSent) res.status(500).send('error');
  });
  return { app, routes };
}

// Calls every route and returns [{ route, bare, empty }]: the status for no
// body and for `{}`. `crashes` collects reads of a missing body, including the
// ones a handler caught and logged.
async function sweep(options) {
  const { app, routes } = build(options);
  const crashes = [];
  const realError = console.error;
  console.error = (...args) => {
    const line = util.format(...args);
    if (/Cannot (?:read properties of|destructure)[^\n]*undefined|convert undefined or null to object/.test(line)) crashes.push(line.split('\n')[0]);
  };
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let n = 0;
  const call = async ({ method, url }, body) => {
    n += 1; // a fresh address each time, so no rate limiter answers instead
    const res = await realFetch(base + url, {
      method, body, redirect: 'manual', signal: AbortSignal.timeout(10_000),
      headers: { 'x-forwarded-for': `10.7.${n >> 8}.${n & 255}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    });
    await res.arrayBuffer();
    return res.status;
  };
  const results = [];
  try {
    for (const route of routes) {
      const before = crashes.length;
      const bare = await call(route);
      results.push({ route: `${route.method} ${route.url}`, bare, crashed: crashes.slice(before), empty: await call(route, '{}') });
    }
  } finally {
    console.error = realError;
    server.closeAllConnections();
    server.close();
  }
  return results;
}

test('server.js fills in req.body before anything reads it', () => {
  const at = serverSource.indexOf("app.use(require('./lib/empty-body').emptyBody);");
  assert.ok(at > 0, 'server.js mounts lib/empty-body.js');
  for (const later of ['express.json(', 'express.urlencoded(', 'applySecurityHeaders(app', "require('./routes/"]) {
    assert.ok(serverSource.indexOf(later) > at, `${later} comes after it`);
  }
});

test('every write route answers a request with no body as it answers {}', { timeout: 120_000 }, async (t) => {
  const results = await sweep({ withEmptyBody: true });
  t.diagnostic(`${results.length} write routes called`);
  assert.ok(results.length > 150, `expected every write route, found ${results.length}`);
  assert.deepEqual(results.filter((r) => r.crashed.length || r.bare !== r.empty), []);
});

test('control: without the middleware the sweep finds the crashes', { timeout: 120_000 }, async (t) => {
  const crashed = (await sweep({ withEmptyBody: false })).filter((r) => r.crashed.length);
  t.diagnostic(`${crashed.length} routes crash without it`);
  const login = crashed.find((r) => r.route === 'POST /login');
  assert.ok(login && login.bare === 500 && login.empty !== 500, 'POST /login crashes on a missing body');
});
