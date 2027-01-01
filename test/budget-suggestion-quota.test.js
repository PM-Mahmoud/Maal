'use strict';

const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const express = require('express');
const { fetchMetadataGuard } = require('../lib/security-headers');
const { name: sessionCookieName } = require('../lib/session-cookie');

const appSignIn = require('../lib/app-sign-in');

const APP_KEY = `hmapp_${'a'.repeat(43)}`;
process.env.APP_SIGN_IN = 'on';
let underLimit = true;
const calls = [];
const now = new Date();
const previousMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
const postDate = `${previousMonth.getFullYear()}-${String(previousMonth.getMonth() + 1).padStart(2, '0')}-10`;

require('../db/transactions').getTransactionsWithCategory = async () =>
  Array.from({ length: 6 }, (_, i) => ({
    id: i + 1, post_date: postDate, amount: -25 - i,
    category_group: 'Groceries', description: 'Groceries',
  }));
require('../db/transactions').withRelationships = async (_userId, rows) => rows;
require('../db/transaction-detail').getEffectiveTransactions = async (_userId, rows) => rows;
require('../db/budgets').getSettings = async () => ({});
require('../db/users').findUserById = async (id) => ({ id });
require('../services/access').forUser = async () => ({ plan: 'member' });
require('../db/usage').incrementIfUnder = async (userId, feature) => {
  calls.push(['quota', userId, feature]);
  return underLimit ? 1 : null;
};
const gateway = require('../services/gateway');
gateway.hasRole = () => true;
gateway.completeAs = async (role) => {
  calls.push(['model', role]);
  return JSON.stringify({ summary: 'Keep spending steady.', why: ['Based on your recent spending.'] });
};

const app = express();
app.use(fetchMetadataGuard);
app.use(appSignIn.createAttachAppSignIn({
  db: { findByKey: async (hash) => (hash === appSignIn.hash(APP_KEY) ? { id: '1', userId: 8, credentialVersion: 0 } : null) },
}));
app.use((req, _res, next) => {
  if (!req.session) req.session = req.get('Cookie') === `${sessionCookieName}=test` ? { userId: 7 } : {};
  next();
});
app.use('/api', require('../routes/api'));

let server;
let origin;
before(async () => {
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const suggestion = (headers, { method = 'GET', query = '', authenticated = true } = {}) =>
  fetch(`${origin}/api/v1/budgets/suggestion${query}`, {
    method,
    headers: { ...(authenticated ? { Cookie: `${sessionCookieName}=test` } : {}), ...headers },
  });

test('requests without same-origin intent receive only the numeric suggestion', async () => {
  for (const headers of [
    { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' },
    { 'Sec-Fetch-Site': 'same-site' },
    { 'Sec-Fetch-Site': 'none' },
    {},
  ]) {
    const res = await suggestion(headers);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.suggestion.enoughData, true);
    assert.equal(body.wording, null);
    assert.equal(body.wording_status, 'skipped');
  }
  assert.deepEqual(calls, []);
});

test('authentication, HEAD and the wording opt-out do not spend credits', async () => {
  const headers = { 'Sec-Fetch-Site': 'same-origin' };
  assert.equal((await suggestion(headers, { authenticated: false })).status, 401);
  assert.equal((await suggestion(headers, { method: 'HEAD' })).status, 200);
  const res = await suggestion(headers, { query: '?wording=0' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).wording_status, 'skipped');
  assert.deepEqual(calls, []);
});

test('dashboard requests still spend one credit before generating wording', async () => {
  for (const headers of [{ 'Sec-Fetch-Site': 'same-origin' }, { Referer: origin + '/app/spending/budget' }]) {
    calls.length = 0;
    const res = await suggestion(headers);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.wording_status, 'ok');
    assert.equal(body.wording.summary, 'Keep spending steady.');
    assert.deepEqual(calls, [['quota', 7, 'advisor_messages'], ['model', 'cheap']]);
  }
});

const fromApp = (key, headers = {}) => suggestion({ Authorization: `Bearer ${key}`, ...headers }, { authenticated: false });

test('the iPhone app gets the wording for one credit of its own member', async () => {
  calls.length = 0;
  const body = await (await fromApp(APP_KEY)).json();
  assert.equal(body.wording_status, 'ok');
  assert.equal(body.wording.summary, 'Keep spending steady.');
  assert.deepEqual(calls, [['quota', 8, 'advisor_messages'], ['model', 'cheap']]);
});

test('at the monthly limit the app and the website both get the figures alone', async (t) => {
  t.after(() => { underLimit = true; });
  underLimit = false;
  for (const send of [() => fromApp(APP_KEY), () => suggestion({ 'Sec-Fetch-Site': 'same-origin' })]) {
    calls.length = 0;
    const body = await (await send()).json();
    assert.equal(body.suggestion.enoughData, true);
    assert.equal(body.wording, null);
    assert.equal(body.wording_status, 'limit');
    assert.deepEqual(calls.map((c) => c[0]), ['quota']);
  }
});

test('at the daily AI spend cap the figures come alone and no credit is spent (HEL-414)', async (t) => {
  t.after(() => { delete process.env.AI_DAILY_CAPS_USD; });
  process.env.AI_DAILY_CAPS_USD = 'budget_wording=0';
  calls.length = 0;
  const body = await (await suggestion({ 'Sec-Fetch-Site': 'same-origin' })).json();
  assert.equal(body.suggestion.enoughData, true);
  assert.deepEqual([body.wording, body.wording_status], [null, 'unavailable']);
  assert.deepEqual(calls, []);
});

test('a wrong key is refused, and another bearer token with a cookie does not get past the browser check', async () => {
  calls.length = 0;
  assert.equal((await fromApp(`hmapp_${'b'.repeat(43)}`)).status, 401);
  // Not an app key at all: the cookie is what signs this in, so the check applies.
  const res = await suggestion({ Authorization: 'Bearer something-else', 'Sec-Fetch-Site': 'cross-site' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).wording_status, 'skipped');
  assert.deepEqual(calls, []);
});
