'use strict';
// routes/forecast.js with an in-memory store, plus the owner predicate in
// every db/forecast.js query (IDOR guard).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

// ─── db/forecast.js owner binding ────────────────────────────────────────────
const calls = [];
let result = { rows: [], rowCount: 0 };
const realPool = global.__maalPool;
global.__maalPool = { query: async (sql, params) => { calls.push({ sql, params }); return result; } };
const forecastDb = require('../db/forecast');

function assertOwner(owner) {
  const { sql, params } = calls.at(-1);
  const m = sql.match(/\buser_id\s*=\s*\$(\d+)/) || sql.match(/\(user_id,[^)]*\)\s*VALUES\s*\(\$(\d+)/);
  assert.ok(m, `SQL must bind user_id: ${sql}`);
  assert.equal(params[Number(m[1]) - 1], owner);
}

test('every scenario query binds the caller as owner', async () => {
  const owner = 17;
  result = { rows: [{ id: 3, name: 'Scenario 1', settings: {}, events: [], is_primary: true }], rowCount: 1 };
  await forecastDb.listScenarios(owner); assertOwner(owner);
  await forecastDb.getScenario(owner, 3); assertOwner(owner);
  await forecastDb.countScenarios(owner); assertOwner(owner);
  await forecastDb.createScenario(owner, { name: 'A', settings: {}, events: [] }); assertOwner(owner);
  assert.match(calls.at(-1).sql, /WHERE user_id = \$1/, 'primary flag looks only at the caller’s rows');
  await forecastDb.updateScenario(owner, 3, { name: 'B' }); assertOwner(owner);
  await forecastDb.deleteScenario(owner, 3); assertOwner(owner);
  global.__maalPool = realPool;
});

test('createScenarioIfUnder counts and inserts under one per-user advisory lock', async () => {
  const stmts = [];
  const client = {
    query: async (sql, params) => {
      stmts.push({ sql, params });
      if (/COUNT\(\*\)/.test(sql)) return { rows: [{ n: stmts.cap }], rowCount: 1 };
      return { rows: [{ id: 9, name: 'x', settings: {}, events: [], is_primary: false }], rowCount: 1 };
    },
    release() { stmts.released = true; },
  };
  const pool = require('../db/pool'); // the fake the db module captured
  pool.connect = async () => client;
  try {
    stmts.cap = 10;
    assert.equal(await forecastDb.createScenarioIfUnder(5, { name: '', settings: {}, events: [] }, 10), null);
    const sqls = stmts.map((s) => s.sql);
    assert.match(sqls[0], /BEGIN/);
    assert.match(sqls[1], /pg_advisory_xact_lock/);
    assert.ok(sqls.includes('ROLLBACK') && !sqls.includes('COMMIT'));
    assert.ok(!sqls.some((q) => /INSERT/.test(q)), 'no insert once at the cap');
    assert.equal(stmts[1].params[0], 5);
    stmts.length = 0; stmts.cap = 3;
    assert.ok(await forecastDb.createScenarioIfUnder(5, { name: '', settings: {}, events: [] }, 10));
    const ins = stmts.find((s) => /INSERT/.test(s.sql));
    assert.equal(ins.params[0], 5);
    assert.equal(ins.params[1], 'Scenario 4');
    assert.equal(ins.params[4], false);
    assert.ok(stmts.some((s) => s.sql === 'COMMIT'));
  } finally { delete pool.connect; }
});

// ─── Router ──────────────────────────────────────────────────────────────────
const express = require('express');
const { createForecastRouter } = require('../routes/forecast');

const RECORDS = {
  profile: { age: 32, annual_income: 95000, monthly_expenses: 3200, retirement_age: 67 },
  summary: { cashTotal: 21000, investmentsTotal: 20600, superTotal: 68500, propertyTotal: 0, propertyMortgageTotal: 0, debtsTotal: 34600, otherAssetsTotal: 0 },
  debts: [{ label: 'HECS-HELP', kind: 'hecs', balance: 23400 }, { label: 'Car loan', kind: 'car_loan', balance: 11200 }],
  accounts: { cash: [], investments: [], super: [], properties: [], other: [] },
};

function memoryDb() {
  const rows = [];
  let next = 1;
  const seen = [];
  return {
    seen,
    rows,
    async listScenarios(u) { seen.push(u); return rows.filter((r) => r.userId === u); },
    async getScenario(u, id) { seen.push(u); return rows.find((r) => r.userId === u && r.id === String(id)) || null; },
    async countScenarios(u) { seen.push(u); return rows.filter((r) => r.userId === u).length; },
    async createScenario(u, data) { seen.push(u); const r = { id: String(next++), userId: u, isPrimary: !rows.some((x) => x.userId === u), ...data }; rows.push(r); return r; },
    async createScenarioIfUnder(u, data, max) {
      seen.push(u);
      const n = rows.filter((r) => r.userId === u).length;
      if (n >= max) return null;
      return this.createScenario(u, { ...data, name: data.name || `Scenario ${n + 1}` });
    },
    async updateScenario(u, id, data) {
      seen.push(u);
      const r = rows.find((x) => x.userId === u && x.id === String(id));
      if (!r) return null;
      for (const k of ['name', 'settings', 'events']) if (data[k] !== undefined) r[k] = data[k];
      return r;
    },
    async deleteScenario(u, id) { seen.push(u); const i = rows.findIndex((x) => x.userId === u && x.id === String(id)); if (i < 0) return false; rows.splice(i, 1); return true; },
    async loadRecords(u) { seen.push(u); return RECORDS; },
  };
}

async function withServer(deps, userId, fn) {
  const app = express();
  app.use((req, _res, next) => { req.session = userId ? { userId } : {}; next(); });
  app.use('/api', createForecastRouter({ now: () => '2026-11-30', hasAdvisor: () => false, ...deps }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json() };
  };
  try { await fn(call); } finally { server.close(); }
}

const SETTINGS = { annualIncome: 95000, monthlyExpenses: 3200, lifestyle: 'reasonable', retirementAge: 67 };

test('unauthenticated requests get 401', async () => {
  await withServer({ db: memoryDb() }, null, async (call) => {
    assert.equal((await call('GET', '/v1/forecast')).status, 401);
    assert.equal((await call('POST', '/v1/forecast/project', { settings: SETTINGS })).status, 401);
  });
});

test('GET /v1/forecast returns scenarios and wizard setup', async () => {
  const db = memoryDb();
  await withServer({ db }, 7, async (call) => {
    const { status, data } = await call('GET', '/v1/forecast');
    assert.equal(status, 200);
    assert.deepEqual(data.scenarios, []);
    assert.equal(data.setup.defaults.annualIncome, 95000);
    assert.ok(db.seen.every((u) => u === 7));
  });
});

test('project validates input and returns an engine projection', async () => {
  await withServer({ db: memoryDb() }, 7, async (call) => {
    const bad = await call('POST', '/v1/forecast/project', { settings: { annualIncome: -1 }, events: [{ type: 'nope', year: 2030 }] });
    assert.equal(bad.status, 400);
    assert.ok(bad.data.fields.settings.annualIncome);
    assert.ok(bad.data.fields.events[0]);
    const ok = await call('POST', '/v1/forecast/project', { settings: SETTINGS, events: [] });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.current.netWorth, 21000 + 20600 + 68500 - 34600);
    assert.equal(ok.data.rows.at(-1).age, 92);
    assert.equal(typeof ok.data.success.probability, 'number');
  });
});

test('forecast writes reject structured values in scalar fields before using records or AI', async () => {
  const db = memoryDb();
  let aiCalls = 0;
  const cases = [
    ['POST', '/v1/forecast/project', { settings: { annualIncome: [95000], state: ['NSW'] } },
      (fields) => fields.settings, ['annualIncome', 'state']],
    ['POST', '/v1/forecast/scenarios', { name: ['My scenario'] }, (fields) => fields, ['name']],
    ['PUT', '/v1/forecast/scenarios/1', { name: {} }, (fields) => fields, ['name']],
    ['POST', '/v1/forecast/summary', { events: [{ type: 'equity', year: [2030], title: {}, company: [],
      grants: [{ number: [100], grantDate: '2026-01-01' }], saleDate: '2030-01-01', sharesToSell: 10, salePrice: 20 }] },
      (fields) => fields.events?.[0], ['year', 'title', 'company', 'grants.0.number']],
  ];
  await withServer({ db, hasAdvisor: () => { aiCalls++; return false; } }, 7, async (call) => {
    for (const [method, path, body, selectFields, expected] of cases) {
      const result = await call(method, path, body);
      assert.equal(result.status, 400, `${method} ${path}`);
      const fields = selectFields(result.data.fields);
      for (const key of expected) assert.ok(fields?.[key], `${path}: ${key}`);
    }
  });
  assert.deepEqual(db.seen, []);
  assert.equal(aiCalls, 0);
});

test('scenario CRUD is scoped to the signed-in user', async () => {
  const db = memoryDb();
  await withServer({ db }, 7, async (call) => {
    const created = await call('POST', '/v1/forecast/scenarios', { settings: SETTINGS, events: [] });
    assert.equal(created.status, 201);
    assert.equal(created.data.scenario.name, 'Scenario 1');
    const id = created.data.scenario.id;
    const put = await call('PUT', `/v1/forecast/scenarios/${id}`, { events: [{ type: 'windfall', year: 2030, amount: 50000 }] });
    assert.equal(put.status, 200);
    assert.ok(put.data.projection.future.netWorth > created.data.projection.future.netWorth);
    assert.equal((await call('GET', `/v1/forecast/scenarios/${id}`)).status, 200);
    assert.equal((await call('GET', '/v1/forecast/scenarios/abc')).status, 404);
  });
  // Another user cannot read, change or delete it.
  await withServer({ db }, 8, async (call) => {
    assert.equal((await call('GET', '/v1/forecast/scenarios/1')).status, 404);
    assert.equal((await call('PUT', '/v1/forecast/scenarios/1', { name: 'Mine' })).status, 404);
    assert.equal((await call('DELETE', '/v1/forecast/scenarios/1')).status, 404);
  });
  await withServer({ db }, 7, async (call) => {
    assert.equal((await call('DELETE', '/v1/forecast/scenarios/1')).status, 200);
    assert.equal(db.rows.length, 0);
  });
});

test('scenario count is capped', async () => {
  const db = memoryDb();
  await withServer({ db }, 7, async (call) => {
    for (let i = 0; i < 10; i++) assert.equal((await call('POST', '/v1/forecast/scenarios', { settings: SETTINGS })).status, 201);
    assert.equal((await call('POST', '/v1/forecast/scenarios', { settings: SETTINGS })).status, 409);
  });
});

test('summary: engine text without a model, AI text only when it passes the guard, 402 when over the limit', async () => {
  await withServer({ db: memoryDb() }, 7, async (call) => {
    const r = await call('POST', '/v1/forecast/summary', { settings: SETTINGS });
    assert.equal(r.data.source, 'engine');
    assert.match(r.data.text, /\$75,500/);
  });
  await withServer({ db: memoryDb(), hasAdvisor: () => true, gateAi: async () => true, complete: async () => 'Your net worth reaches $99,999,999.' }, 7, async (call) => {
    assert.equal((await call('POST', '/v1/forecast/summary', { settings: SETTINGS })).data.source, 'engine', 'invented number rejected');
  });
  await withServer({ db: memoryDb(), hasAdvisor: () => true, gateAi: async () => true, complete: async () => 'Starting from $75,500 today, your savings last to age 92.' }, 7, async (call) => {
    assert.equal((await call('POST', '/v1/forecast/summary', { settings: SETTINGS })).data.source, 'ai');
  });
  const gateAi = async (_req, res) => { res.status(402).json({ code: 'usage_limit', error: 'Limit reached.' }); return false; };
  await withServer({ db: memoryDb(), hasAdvisor: () => true, gateAi }, 7, async (call) => {
    const r = await call('POST', '/v1/forecast/summary', { settings: SETTINGS });
    assert.equal(r.status, 402);
    assert.equal(r.data.code, 'usage_limit');
  });
});
