'use strict';
// Direct-call ownership sweep (HEL-314).
//
// Assume someone points an "API client generator" at HelloMaal and calls every
// endpoint by hand, with no React app in front. signed-out-api-routes.test.js
// already proves each route refuses a signed-out caller, and
// cross-user-access.test.js attacks a hand-picked list of by-ID routes. This
// suite closes the gap for routes added later: it mounts every router that
// server.js mounts under /api, signs in as an ATTACKER, and calls every route
// with the VICTIM's id in each path parameter, query string and body id field.
//
// Only the pg pool is faked. It behaves like a database holding one row per
// per-user table (any table created with a user_id column), owned by the
// victim:
//   - a statement that binds `user_id = $n` to the attacker gets nothing;
//   - a statement bound to the victim's id gets the victim's row (the route
//     trusted an id from the request instead of the session);
//   - a read, update or delete on a per-user table with no owner predicate
//     gets the victim's row (the route forgot the filter).
// Either of the last two is a finding, and so is the victim's data in a
// response. A new route that leaks fails here until it is fixed or listed
// below with the reason it is safe.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const VICTIM = 41;
const ATTACKER = 77;
const SECRET = 'VICTIM-SECRET';

// Per-user tables: every table whose CREATE TABLE (or a later ALTER TABLE)
// gives it a user_id column.
function perUserTables() {
  const dir = path.join(__dirname, '..', 'migrations');
  const tables = new Set();
  for (const file of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const m of src.matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+"?(\w+)"?\s*\(([\s\S]*?)\n\s*\)/gi)) {
      if (/\buser_id\b/.test(m[2])) tables.add(m[1].toLowerCase());
    }
    for (const m of src.matchAll(/ALTER TABLE(?: IF EXISTS)?\s+"?(\w+)"?\s+ADD COLUMN(?: IF NOT EXISTS)?\s+user_id\b/gi)) {
      tables.add(m[1].toLowerCase());
    }
  }
  return tables;
}
const TABLES = perUserTables();
const TABLE_RE = new RegExp(`\\b(${[...TABLES].join('|')})\\b`, 'i');

const VICTIM_ROW = {
  id: String(VICTIM), user_id: VICTIM, name: `${SECRET} name`, description: `${SECRET} PHARMACY`,
  filename: `${SECRET}.pdf`, email: `${SECRET}@example.com`, title: `${SECRET} title`,
  content: `${SECRET} content`, notes: `${SECRET} notes`, merchant: `${SECRET} merchant`,
  amount: '-42.10', balance: '1234.56', status: 'active', created_at: '2026-12-01T00:00:00Z',
};

let findings = [];   // { kind, sql } for the route being called
let statementCount = 0;

// For `INSERT INTO t (..., user_id, ...) VALUES (..., $n, ...)` return the
// value bound to user_id. An upsert counts only when its conflict target
// includes user_id, so the update can only land on that owner's row. Anything
// else (INSERT ... SELECT, no user_id column) returns undefined and is judged
// by its WHERE clause like any other statement.
function insertedOwner(sql, params) {
  const m = sql.match(/^\s*INSERT\s+INTO\s+"?\w+"?\s*\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)/i);
  if (!m) return undefined;
  const cols = m[1].split(',').map((c) => c.trim().replace(/"/g, '').toLowerCase());
  const vals = m[2].split(',').map((v) => v.trim());
  const i = cols.indexOf('user_id');
  const ref = i >= 0 && vals[i] && vals[i].match(/^\$(\d+)/);
  if (!ref) return undefined;
  if (/\bDO\s+UPDATE\b/i.test(sql)) {
    const target = sql.match(/ON\s+CONFLICT\s*\(([^)]*)\)/i);
    if (!target || !/\buser_id\b/i.test(target[1])) return undefined;
  }
  return Number(params[Number(ref[1]) - 1]);
}

function run(sql, params = []) {
  sql = String(sql);
  if (/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|SET)\b/i.test(sql)) return { rows: [], rowCount: 0 };
  statementCount += 1;
  if (!TABLE_RE.test(sql)) return { rows: [], rowCount: 0 };
  const owners = [...sql.matchAll(/\buser_id\s*=\s*\$(\d+)/gi)].map((m) => Number(params[Number(m[1]) - 1]));
  const insertOwner = insertedOwner(sql, params);
  if (insertOwner === VICTIM) {
    findings.push({ kind: 'row written for an owner taken from the request', sql });
    return { rows: [], rowCount: 0 };
  }
  // A statement may name two members, as when a household owner (the caller)
  // changes another member's share. It is scoped when one owner predicate is
  // the caller; one naming only the victim trusted an id from the request.
  if (owners.includes(VICTIM) && !owners.includes(ATTACKER)) {
    findings.push({ kind: 'owner taken from the request', sql });
    return { rows: [{ ...VICTIM_ROW }], rowCount: 1 };
  }
  if (!owners.length && insertOwner !== ATTACKER) {
    findings.push({ kind: 'no owner predicate', sql });
    return { rows: [{ ...VICTIM_ROW }], rowCount: 1 };
  }
  // The caller's stored facts are up to date, so the reads that use them go on.
  if (/\bAS ready\b/.test(sql)) return { rows: [{ ready: true }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
}

global.__maalPool = {
  query: async (sql, params) => run(sql, params),
  connect: async () => ({ query: async (sql, params) => run(sql, params), release() {} }),
  on() {},
};

// Statements that look unscoped to the regex but are safe, with the reason.
// Match on a distinctive fragment of the SQL; keep each entry narrow.
const SAFE_STATEMENTS = [
];

// No network from a test: model, market data and payment calls fail fast.
const realFetch = global.fetch;
global.fetch = async () => { throw new Error('network disabled in direct-call sweep'); };

const express = require('express');

const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const mounts = [...serverSource.matchAll(/^app\.use\('(\/api[^']*)', require\('\.\/routes\/([\w-]+)'\)\);/gm)]
  .map((m) => ({ prefix: m[1], name: m[2] }));

const fill = (p) => String(p).replace(/:(\w+)\??/g, () => String(VICTIM)).replace(/\{\*\w+\}/g, String(VICTIM));
const VICTIM_BODY = {
  id: VICTIM, user_id: VICTIM, userId: VICTIM, owner_id: VICTIM, account_id: VICTIM, accountId: VICTIM,
  goal_id: VICTIM, transaction_id: VICTIM, file_id: VICTIM, fileId: VICTIM, folder_id: VICTIM, folderId: VICTIM,
  session_id: VICTIM, sessionId: VICTIM, thread_id: VICTIM, threadId: VICTIM, ids: [VICTIM], tag_ids: [VICTIM],
};
const VICTIM_QUERY = '?id=41&user_id=41&userId=41&account_id=41&accountId=41&sessionId=41';

function build() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = {
      userId: ATTACKER, email: 'attacker@example.com', credentialVersion: 0,
      save(cb) { if (cb) cb(); }, regenerate(cb) { if (cb) cb(); }, destroy(cb) { if (cb) cb(); },
    };
    next();
  });
  const routes = [];
  for (const { prefix, name } of mounts) {
    const router = require(`../routes/${name}`);
    app.use(prefix, router);
    for (const layer of router.stack) {
      if (!layer.route) continue;
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const method of Object.keys(layer.route.methods)) {
        const verbs = method === '_all' ? ['GET', 'POST'] : [method.toUpperCase()];
        for (const p of paths) for (const verb of verbs) routes.push({ verb, pattern: prefix + p, url: prefix + fill(p) });
      }
    }
  }
  // Errors from handlers end the request without crashing the sweep.
  app.use((err, _req, res, _next) => { if (!res.headersSent) res.status(500).json({ error: 'x' }); });
  return { app, routes };
}

test('per-user tables are found in the migrations', () => {
  for (const t of ['goals', 'vault_files', 'transactions', 'linked_accounts', 'advisor_sessions', 'recurring_items']) {
    assert.ok(TABLES.has(t), `${t} is a per-user table`);
  }
  assert.ok(TABLES.size > 50, `expected the per-user tables, found ${TABLES.size}`);
});

test('every API route, called directly as another member, never reaches the victim\'s rows', { timeout: 600000 }, async (t) => {
  const { app, routes } = build();
  assert.ok(routes.length > 200, `expected the full API surface, found ${routes.length} routes`);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const leaks = [];
  const usedSafe = new Set();
  let reachedDb = 0;
  try {
    let n = 0;
    for (const { verb, pattern, url } of routes) {
      findings = []; statementCount = 0;
      let body = '';
      try {
        const res = await realFetch(base + url + (verb === 'GET' || verb === 'DELETE' ? VICTIM_QUERY : ''), {
          method: verb, redirect: 'manual', signal: AbortSignal.timeout(4000),
          headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.8.${n >> 8}.${n++ & 255}` },
          body: verb === 'GET' || verb === 'HEAD' ? undefined : JSON.stringify(VICTIM_BODY),
        });
        body = await res.text();
      } catch {
        // A streaming route that never ends is cut off; its statements still count.
      }
      // Let fire-and-forget statements from the handler land before judging.
      await new Promise((r) => setImmediate(r));
      if (statementCount) reachedDb += 1;
      for (const f of findings) {
        const safe = SAFE_STATEMENTS.find((s) => f.sql.includes(s.fragment));
        if (safe) { usedSafe.add(safe.fragment); continue; }
        leaks.push(`${verb} ${pattern}: ${f.kind}: ${f.sql.replace(/\s+/g, ' ').trim().slice(0, 160)}`);
      }
      if (body.includes(SECRET)) leaks.push(`${verb} ${pattern}: response contains the victim's data`);
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
  t.diagnostic(`${routes.length} routes called, ${reachedDb} reached the database, ${TABLES.size} per-user tables`);
  assert.ok(reachedDb > 100, `the sweep reached the database on ${reachedDb} routes; expected most of the signed-in API`);
  assert.deepEqual([...new Set(leaks)], [], 'routes that reach another member\'s rows when called directly');
  assert.deepEqual(SAFE_STATEMENTS.map((s) => s.fragment).filter((f) => !usedSafe.has(f)), [],
    'SAFE_STATEMENTS lists a statement no route runs any more');
});

test('control: the fake hands over the victim row to an unscoped or victim-bound statement', async () => {
  findings = [];
  const a = await global.__maalPool.query('SELECT name FROM goals WHERE id = $1', [VICTIM]);
  assert.equal(a.rows[0].user_id, VICTIM);
  const b = await global.__maalPool.query('SELECT name FROM goals WHERE id = $1 AND user_id = $2', [VICTIM, VICTIM]);
  assert.equal(b.rows.length, 1);
  const c = await global.__maalPool.query('SELECT name FROM goals WHERE id = $1 AND user_id = $2', [VICTIM, ATTACKER]);
  assert.equal(c.rows.length, 0);
  const d = await global.__maalPool.query('INSERT INTO goals (user_id, name) VALUES ($1, $2)', [ATTACKER, 'x']);
  assert.equal(d.rows.length, 0);
  await global.__maalPool.query('INSERT INTO goals (user_id, name) VALUES ($1, $2)', [VICTIM, 'x']);
  await global.__maalPool.query('INSERT INTO goals (id, user_id) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET name = $3', [VICTIM, ATTACKER, 'x']);
  const e = await global.__maalPool.query('UPDATE household_members SET share = $3 WHERE user_id = $1 AND EXISTS (SELECT 1 FROM household_members o WHERE o.user_id = $2)', [VICTIM, ATTACKER, 1]);
  assert.equal(e.rows.length, 0);
  assert.deepEqual(findings.map((f) => f.kind), [
    'no owner predicate', 'owner taken from the request',
    'row written for an owner taken from the request', 'no owner predicate',
  ]);
});
