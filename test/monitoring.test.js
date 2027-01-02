'use strict';
// lib/monitoring.js with the real Sentry SDK pointed at a fake ingest server
// on 127.0.0.1, so these tests see exactly what would leave the app:
// - a crash while the app loads (the kind of bad deploy that once went
//   unnoticed) is reported, tagged phase=startup, before the process exits;
// - a caught error that ends a request in a 5xx is reported under the route
//   pattern; a 4xx is not;
// - no member data is in any report.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const zlib = require('zlib');
const path = require('path');
const { spawn } = require('child_process');
const express = require('express');

const ROOT = path.join(__dirname, '..');
const PII = ['fatima', 'Fatima', 'balance": ', '5,000', '5000', '062-000', '12345678', 'hunter2', 'Should I'];

function fakeIngest() {
  const events = [];
  const waiters = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = Buffer.concat(chunks);
      if (req.headers['content-encoding'] === 'gzip') body = zlib.gunzipSync(body);
      const lines = body.toString('utf8').split('\n').filter(Boolean);
      for (let i = 1; i < lines.length; i += 2) {
        const header = JSON.parse(lines[i]);
        if (header.type === 'event') {
          events.push({ raw: lines[i + 1], event: JSON.parse(lines[i + 1]) });
          while (waiters.length) waiters.shift()();
        }
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    resolve({
      dsn: `http://publickey@127.0.0.1:${port}/1`,
      events,
      next: () => new Promise((r) => { waiters.push(r); }),
      close: () => new Promise((r) => server.close(r)),
    });
  }));
}

// Values the SDK makes up for every report. By chance one can hold the digits of
// a PII entry, so they are blanked before the search (HEL-468). Only the exact
// field and shape is: a balance anywhere else, or in place of an id, still counts.
const MACHINE_MADE = [
  /("(?:event_id|trace_id)":)"[0-9a-f]{32}"/g,
  /("(?:span_id|parent_span_id)":)"[0-9a-f]{16}"/g,
  /("timestamp":)\d{10}(?:\.\d+)?(?=[,}])/g,
  /("app_memory":)\d{8,}(?=[,}])/g,
];

function assertNoPii(raw) {
  const text = MACHINE_MADE.reduce((out, pattern) => out.replace(pattern, '$1null'), raw);
  for (const leak of PII) assert.ok(!text.includes(leak), `report leaked ${leak}: ${text.slice(Math.max(0, text.indexOf(leak) - 200), text.indexOf(leak) + 100)}`);
}

test('random ids, times and sizes that hold the digits 5000 are not a leak (HEL-468)', () => {
  for (const field of [
    '"event_id":"7bf39fc48ba94481ad996981ad500081"',
    '"trace_id":"7bf39fc48ba94481ad996981ad500081"',
    '"span_id":"950003a3865fb92e"',
    '"parent_span_id":"950003a3865fb92e"',
    '"timestamp":1798950003.25',
    '"app_memory":105000960',
  ]) assert.doesNotThrow(() => assertNoPii(`{${field},"level":"error"}`), field);
});

test('member data anywhere else in a report is still a leak (HEL-468)', () => {
  const id = '7bf39fc48ba94481ad996981ad500081';
  const report = (over) => JSON.stringify({ event_id: id, timestamp: 1798950003.25, level: 'error', ...over });
  assert.doesNotThrow(() => assertNoPii(report({})));
  const places = (value) => [
    { message: `failed with ${value}` }, { tags: { amount: value } }, { extra: { amount: value } },
    { request: { data: value } }, { request: { url: `/x?q=${value}` } }, { contexts: { app: { app_memory: value } } },
    { event_id: value }, { contexts: { trace: { span_id: value } } }, { timestamp: value },
  ];
  // 'balance": ' has a quote, which JSON escapes, so it is checked as plain text.
  for (const leak of PII.filter((entry) => !entry.includes('"'))) {
    for (const over of places(leak)) assert.throws(() => assertNoPii(report(over)), /report leaked/, JSON.stringify(over));
  }
  assert.throws(() => assertNoPii('{"balance": 1}'), /report leaked/);
  for (const over of places(5000)) assert.throws(() => assertNoPii(report(over)), /report leaked 5000/, JSON.stringify(over));
});

test('releaseFromEnv works on DigitalOcean, Render and with an explicit value', () => {
  const m = require('../lib/monitoring');
  assert.equal(m.releaseFromEnv({ COMMIT_HASH: 'do-sha' }), 'do-sha');
  assert.equal(m.releaseFromEnv({ RENDER_GIT_COMMIT: 'render-sha' }), 'render-sha');
  assert.equal(m.releaseFromEnv({ SENTRY_RELEASE: 'x', COMMIT_HASH: 'y' }), 'x');
  assert.equal(m.releaseFromEnv({}), undefined);
  assert.equal(m.environmentFromEnv({ NODE_ENV: 'production' }), 'production');
  assert.equal(m.environmentFromEnv({ SENTRY_ENVIRONMENT: 'staging', NODE_ENV: 'production' }), 'staging');
});

test('browser settings and CSP origin come only from an https DSN', () => {
  const m = require('../lib/monitoring');
  assert.equal(m.browserConfig({}), null);
  assert.equal(m.browserConfig({ SENTRY_DSN: 'http://k@127.0.0.1:1/1' }), null);
  const cfg = m.browserConfig({ SENTRY_DSN: 'https://k@o1.ingest.de.sentry.io/2', COMMIT_HASH: 'abc', NODE_ENV: 'production' });
  assert.deepEqual(cfg, { dsn: 'https://k@o1.ingest.de.sentry.io/2', release: 'abc', environment: 'production' });
  assert.equal(m.ingestOrigin(cfg.dsn), 'https://o1.ingest.de.sentry.io');
  const html = m.withMonitoringMeta('<html><head><title>x</title></head><body></body></html>', cfg);
  assert.match(html, /<meta name="hm-monitoring" content="\{&quot;dsn&quot;:&quot;https:\/\/k@o1\.ingest\.de\.sentry\.io\/2&quot;/);
  assert.equal(m.withMonitoringMeta('<html></html>', null), '<html></html>');
});

test('the CSP allows the ingest origin only when monitoring is on', () => {
  const sec = require('../lib/security-headers');
  assert.deepEqual(sec.enforcedDirectives(null).connectSrc, ["'self'", 'https://api.stripe.com']);
  assert.deepEqual(sec.enforcedDirectives('https://o1.ingest.de.sentry.io').connectSrc,
    ["'self'", 'https://api.stripe.com', 'https://o1.ingest.de.sentry.io']);
});

test('off without SENTRY_DSN: every call is a no-op', async () => {
  const m = require('../lib/monitoring');
  m._resetForTests();
  assert.equal(m.init({ env: {} }), false);
  assert.equal(m.enabled(), false);
  m.captureException(new Error('x'));
  assert.equal(await m.flush(), true);
  let called = false;
  m.requestMiddleware({}, {}, () => { called = true; });
  assert.equal(called, true);
});

test('a broken SDK never stops the app from starting', () => {
  const m = require('../lib/monitoring');
  m._resetForTests();
  const warn = console.warn;
  const lines = [];
  console.warn = (...a) => lines.push(a.join(' '));
  try {
    const ok = m.init({ env: { SENTRY_DSN: 'https://k@example.invalid/1' }, sdk: { init() { throw new TypeError('boom'); } } });
    assert.equal(ok, false);
    assert.equal(m.enabled(), false);
    assert.match(lines.join('\n'), /Sentry did not start \(TypeError\)/);
  } finally {
    console.warn = warn;
  }
});

test('a crash while the app loads is reported before the process exits', async () => {
  const ingest = await fakeIngest();
  try {
    const script = `
      const m = require('./lib/monitoring');
      m.init({ service: 'web' });
      m.installProcessHandlers();
      const e = new Error('require() of ES Module /app/shared/x.mjs failed for fatima@example.com with balance $5,000.00');
      e.code = 'ERR_REQUIRE_ESM';
      throw e;
    `;
    const child = spawn(process.execPath, ['-e', script], {
      cwd: ROOT,
      env: { PATH: process.env.PATH, SENTRY_DSN: ingest.dsn, COMMIT_HASH: 'abc123', NODE_ENV: 'production' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    const code = await new Promise((r) => child.on('exit', r));
    assert.equal(code, 1, stderr);
    assert.equal(ingest.events.length, 1, `expected one report, got ${ingest.events.length}. ${stderr}`);
    const { raw, event } = ingest.events[0];
    assert.equal(event.release, 'abc123');
    assert.equal(event.environment, 'production');
    assert.equal(event.level, 'fatal');
    assert.equal(event.tags.phase, 'startup');
    assert.equal(event.tags.service, 'web');
    assert.match(event.exception.values[0].value, /require\(\) of ES Module/);
    assert.equal(event.user, undefined);
    assertNoPii(raw);
    // The crash log line itself carries no message text either (safeError).
    assert.ok(!stderr.includes('fatima'));
  } finally {
    await ingest.close();
  }
});

test('a crash after start-up is reported once, as phase=running, without raw text in the log', async () => {
  const ingest = await fakeIngest();
  try {
    const script = `
      const m = require('./lib/monitoring');
      m.init({ service: 'web' });
      m.installProcessHandlers();
      m.markReady();
      setTimeout(() => { Promise.reject(new Error('rejected for fatima@example.com')); }, 10);
      setTimeout(() => { throw new Error('later crash for fatima@example.com'); }, 300);
    `;
    const child = spawn(process.execPath, ['-e', script], {
      cwd: ROOT,
      env: { PATH: process.env.PATH, SENTRY_DSN: ingest.dsn, NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const code = await new Promise((r) => child.on('exit', r));
    assert.equal(code, 1, out);
    assert.equal(ingest.events.length, 2, `expected 2 reports, got ${ingest.events.length}`);
    const kinds = ingest.events.map((e) => e.event.tags.kind).sort();
    assert.deepEqual(kinds, ['uncaughtException', 'unhandledRejection']);
    for (const { raw, event } of ingest.events) {
      assert.equal(event.tags.phase, 'running');
      assertNoPii(raw);
    }
    assert.ok(!out.includes('fatima'), `raw error text in the log: ${out}`);
  } finally {
    await ingest.close();
  }
});

test('every repeat of the same error is reported, but one error object only once', async () => {
  const ingest = await fakeIngest();
  const m = require('../lib/monitoring');
  m._resetForTests();
  m.init({ service: 'web', env: { SENTRY_DSN: ingest.dsn, NODE_ENV: 'test' } });
  const attempt = () => new Error('The operation was aborted due to timeout');
  try {
    let last;
    for (let i = 0; i < 3; i += 1) {
      last = attempt();
      m.captureException(last, { tags: { job_type: 'bank_import' } });
    }
    m.captureException(last); // caught again further up
    await m.flush(2000);
    assert.equal(ingest.events.length, 3);
  } finally {
    m._resetForTests();
    await ingest.close();
  }
});

test('a caught error that ends a request in a 5xx is reported under its route; a 4xx is not', async () => {
  const ingest = await fakeIngest();
  const m = require('../lib/monitoring');
  const { safeError } = require('../lib/safe-log');
  m._resetForTests();
  assert.equal(m.init({ service: 'web', env: { SENTRY_DSN: ingest.dsn, NODE_ENV: 'test' } }), true);
  m.markReady();
  const app = express();
  app.use(m.requestMiddleware);
  app.use(express.json());
  const router = express.Router();
  router.post('/goals/:id', async (req, res) => {
    try {
      await Promise.resolve();
      throw new Error(`insert failed: Key (account)=(062-000 12345678) for ${req.body.email}`);
    } catch (e) {
      console.error('goal error:', safeError(e));
      res.status(500).json({ error: 'An internal error occurred' });
    }
  });
  router.get('/missing', (req, res) => {
    try { throw new Error('not found'); } catch (e) { safeError(e); res.status(404).end(); }
  });
  app.use('/api/v1', router);
  app.use((err, req, res, next) => { // the shape of server.js's global handler
    safeError(err);
    m.captureRequestError(err, req);
    res.status(500).end();
  });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const error = console.error;
  console.error = () => {};
  try {
    const got = ingest.next();
    await fetch(`${base}/api/v1/missing`);
    // Malformed JSON: the parser's message quotes the body. A 4xx, never reported.
    await fetch(`${base}/api/v1/goals/1`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"balance": Fatima 12' });
    const res = await fetch(`${base}/api/v1/goals/987654?email=fatima@example.com`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'hm.sid=hunter2' },
      body: JSON.stringify({ email: 'fatima@example.com', message: 'Should I salary sacrifice $5,000?', amount: 5000 }),
    });
    assert.equal(res.status, 500);
    await Promise.race([got, new Promise((_, no) => setTimeout(() => no(new Error('no report within 5s')), 5000))]);
    await m.flush(2000);
    assert.equal(ingest.events.length, 1, 'the 404 and the bad JSON must not be reported');
    const { raw, event } = ingest.events[0];
    assert.equal(event.transaction, 'POST /api/v1/goals/:id');
    assert.equal(event.tags.status, '500');
    assert.equal(event.tags.phase, 'running');
    assert.equal(event.request && event.request.data, undefined);
    assert.equal(event.request && event.request.cookies, undefined);
    assert.equal(event.request && event.request.headers, undefined);
    assertNoPii(raw);
    assert.match(event.exception.values[0].value, /^insert failed: Key \(account\)=\(\[redacted\]\) for \[email\]$/);
  } finally {
    console.error = error;
    await new Promise((r) => server.close(r));
    await ingest.close();
  }
});
