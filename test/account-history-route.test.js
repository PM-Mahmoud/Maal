'use strict';
// POST /api/v1/snapshots/accounts: a connected account's key ("bankfeed-a:…")
// has a hyphen, and was refused, so its history chart stayed empty.
process.env.DATABASE_URL ||= 'postgresql://preview:preview@127.0.0.1:1/maal_test';
const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const express = require('express');

const asked = [];
const snapshots = require('../db/account-snapshots');
snapshots.listAccountSnapshotSeries = async (userId, keys) => { asked.push([userId, keys]); return [{ date: '2026-12-25', value: 1201 }]; };

let server;
before(async () => {
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.session = { userId: 7 }; next(); }, require('../routes/api'));
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
});
after(() => server.close());

const ask = (account_keys) => fetch(`http://127.0.0.1:${server.address().port}/v1/snapshots/accounts`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account_keys }),
});

test('a connected account has its history, for the signed-in member', async () => {
  const res = await ask(['bankfeed-a:3cce4SzhV_UT09', 'cash:12', 'cash:12']);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [{ date: '2026-12-25', value: 1201 }]);
  assert.deepEqual(asked, [[7, ['bankfeed-a:3cce4SzhV_UT09', 'cash:12']]]);
});

test('anything that is not an account key is refused', async () => {
  for (const keys of [[], 'cash:1', ['cash'], ['cash:'], ["cash:1' OR 1=1"], ['-a:1'], [12], [`cash:${'1'.repeat(201)}`]]) {
    assert.equal((await ask(keys)).status, 400, JSON.stringify(keys).slice(0, 40));
  }
});
