'use strict';
// Server-Timing on signed-in API answers (db/query-metrics.js, HEL-470).
const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const { beginRequest, instrumentClient, instrumentPool } = require('../db/query-metrics');

class Client {
  query(sql, values, callback) {
    const done = typeof values === 'function' ? values : callback;
    if (done) { setTimeout(done, 5, null, { rows: [] }); return undefined; }
    return new Promise((resolve) => setTimeout(resolve, 5, { rows: [] }));
  }
}

async function ask(session, work, method = 'GET') {
  const server = http.createServer((req, res) => {
    req.session = session;
    beginRequest(req, res, async () => { await work(); res.end('ok'); });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/x`, { method });
  await res.text();
  server.close();
  return res.headers.get('server-timing');
}

test('a signed-in answer says how long it took and how often it waited for the database', async () => {
  const client = new (instrumentClient(Client))();
  const header = await ask({ userId: 42 }, async () => {
    await Promise.all([client.query('SELECT secret_one'), client.query('SELECT secret_two')]);
    await client.query('SELECT secret_three');
  });
  const [, total, db] = header.match(/^total;dur=([\d.]+), db;dur=([\d.]+);desc="3 statements, 2 waits"$/);
  assert.ok(Number(db) >= 9 && Number(total) >= Number(db), header);
});

test('a signed-out answer carries no timing, which could tell which emails have an account', async () => {
  const client = new (instrumentClient(Client))();
  assert.equal(await ask({}, () => client.query('SELECT 1')), null);
});

test('a form answer carries no timing either, even for someone signed in', async () => {
  // A member can post another person's email to /api/auth/login.
  const client = new (instrumentClient(Client))();
  assert.equal(await ask({ userId: 42 }, () => client.query('SELECT 1'), 'POST'), null);
});

test('a statement that waited for a free connection counts for the request that sent it', async () => {
  // One connection, two requests: the second's callback runs inside the first.
  const waiting = [];
  let free = true;
  const client = new (instrumentClient(Client))();
  const release = () => { const next = waiting.shift(); if (next) next(null, client, release); else free = true; };
  class OnePool {
    connect(callback) {
      if (free) { free = false; callback(null, client, release); } else waiting.push(callback);
    }
  }
  const pool = new (instrumentPool(OnePool))();
  const query = () => new Promise((done) => pool.connect((error, connection, give) => {
    connection.query('SELECT 1', () => { give(); done(); });
  }));
  const headers = await Promise.all([ask({ userId: 1 }, query), ask({ userId: 2 }, query)]);
  for (const header of headers) assert.match(header, /desc="1 statements, 1 waits"/);
});
