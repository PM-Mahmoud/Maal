'use strict';
// Unprotected-route check for the pre-launch security checklist (HEL-244).
//
// There is no app-wide auth gate on /api: each handler checks the session
// itself, so one forgotten check is an open endpoint. This test mounts every
// router that server.js mounts under /api, calls every route signed out, and
// requires 401 with no database query. The few routes meant to be public are
// listed below with what they may do. A new route that answers a signed-out
// caller fails here until it is either protected or added to that list on
// purpose.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const queries = [];
const run = async (sql) => { queries.push(String(sql).replace(/\s+/g, ' ').slice(0, 90)); return { rows: [], rowCount: 0 }; };
global.__maalPool = { query: run, connect: async () => ({ query: run, release() {} }), on() {} };

const express = require('express');

// Public on purpose. `db: true` means the route may query while signed out.
const PUBLIC = new Map([
  ['POST /api/auth/login', { db: true }],      // sign-in
  ['POST /api/auth/signup', { db: true }],     // sign-up
  ['POST /api/app-sign-in/token', { db: true }], // iPhone app: swaps a single-use code (404 while switched off)
  ['POST /api/auth/logout', { db: false }],    // ends the session, nothing to protect
  ['POST /api/waitlist/', { db: true }],       // public waitlist form (rate limited)
  ['GET /api/waitlist/status', { db: true }],  // whether the waitlist gate is on
  ['GET /api/v1/advisor/status', { db: false }], // whether the advisor is configured
  ['GET /api/v1/markets/indices', { db: false }], // public market data (rate limited)
  ['GET /api/v1/markets/news', { db: false }],    // public market data (rate limited)
  ['GET /api/v1/markets/earnings', { db: false, emptyBody: '[]' }], // empty list when signed out
  ['GET /api/v1/zakat/metal-prices', { db: false }], // public gold and silver prices (rate limited)
]);

const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const mounts = [...serverSource.matchAll(/^app\.use\('(\/api[^']*)', require\('\.\/routes\/([\w-]+)'\)\);/gm)]
  .map((m) => ({ prefix: m[1], name: m[2] }));

// Values that reach the handler's own checks instead of an early 404.
const PARAM_VALUES = { scope: 'overview' };
const fill = (p) => String(p).replace(/:(\w+)\??/g, (_m, name) => PARAM_VALUES[name] || '1').replace(/\{\*\w+\}/g, 'x');

function build() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { destroy(cb) { if (cb) cb(); } }; next(); });
  const routes = [];
  for (const { prefix, name } of mounts) {
    const router = require(`../routes/${name}`);
    app.use(prefix, router);
    for (const layer of router.stack) {
      if (!layer.route) continue;
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const method of Object.keys(layer.route.methods)) {
        // router.all() registers as `_all`: probe it with GET and POST.
        const verbs = method === '_all' ? ['GET', 'POST'] : [method.toUpperCase()];
        for (const p of paths) for (const verb of verbs) routes.push({ verb, pattern: prefix + p, url: prefix + fill(p) });
      }
    }
  }
  return { app, routes };
}

test('server.js mounts under /api are all covered', () => {
  // Every `app.use('/api…', …)` line must be a plain router mount this test
  // can load, apart from the query-metrics middleware.
  const all = serverSource.split('\n').filter((l) => /^app\.use\('\/api/.test(l.trim()));
  const others = all.filter((l) => !/require\('\.\/routes\/[\w-]+'\)\);/.test(l));
  assert.deepEqual(others, [], 'an /api mount this test does not understand');
  assert.ok(mounts.length >= 10, `expected the API routers, found ${mounts.length}`);
});

test('every API route refuses a signed-out caller, except the listed public ones', async () => {
  const { app, routes } = build();
  assert.ok(routes.length > 200, `expected the full API surface, found ${routes.length} routes`);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const open = [];
  const seenPublic = new Set();
  try {
    let n = 0;
    for (const { verb, pattern, url } of routes) {
      queries.length = 0;
      // A fresh client address per request, so shared rate limiters never
      // answer 429 in place of the handler's own decision.
      const res = await fetch(base + url, {
        method: verb, redirect: 'manual', signal: AbortSignal.timeout(5000),
        headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.${n >> 8}.${n++ & 255}` },
        body: verb === 'GET' ? undefined : '{}',
      });
      const body = await res.text();
      const key = `${verb} ${pattern}`;
      const rule = PUBLIC.get(key);
      if (rule) {
        seenPublic.add(key);
        if (!rule.db && queries.length) open.push(`${key}: public route queried the database signed out (${queries[0]})`);
        if (rule.emptyBody !== undefined && body !== rule.emptyBody) open.push(`${key}: expected ${rule.emptyBody} signed out, got ${body.slice(0, 80)}`);
        continue;
      }
      if (res.status !== 401) open.push(`${key}: answered ${res.status} signed out`);
      else if (queries.length) open.push(`${key}: queried the database before refusing (${queries[0]})`);
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
  assert.deepEqual(open, [], 'routes reachable without signing in');
  assert.deepEqual([...PUBLIC.keys()].filter((k) => !seenPublic.has(k)), [], 'public list names a route that no longer exists');
});
