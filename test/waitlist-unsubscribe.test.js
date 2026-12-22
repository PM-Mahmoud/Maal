'use strict';

// The unsubscribe link in waitlist emails: works without logging in, never on a
// plain page load, and from the one-click button in mail apps. Stubs the pool.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const express = require('express');
const pool = require('../db/pool');

const TOKEN = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';
const OTHER = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b91';
let queries = [];
let fail = false;
pool.query = async (sql, params = []) => {
  queries.push({ sql, params });
  if (fail) throw new Error('db down');
  return { rows: params[0] === TOKEN ? [{ id: 1 }] : [] };
};

const { unsubscribeUrl, unsubscribeHeaders, isUnsubscribeToken } = require('../lib/waitlist-unsubscribe');
const db = require('../db/waitlist');

const app = express();
app.set('view engine', 'ejs');
app.set('views', require('node:path').join(__dirname, '..', 'views'));
app.use(express.urlencoded({ extended: false }));
app.use('/waitlist/unsubscribe', require('../routes/waitlist-unsubscribe'));

async function request(path, body) {
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/waitlist/unsubscribe${path}`, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
    });
    return { status: res.status, headers: res.headers, html: await res.text() };
  } finally { server.close(); }
}

beforeEach(() => { queries = []; fail = false; });

test('opening the link shows a button and changes nothing', async () => {
  const r = await request(`?token=${TOKEN}`);
  assert.equal(r.status, 200);
  assert.match(r.html, /Unsubscribe from waitlist emails\?/);
  assert.match(r.html, new RegExp(`name="token" value="${TOKEN}"`));
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(queries.length, 0);
});

test('the page button unsubscribes, and pressing it twice still works', async () => {
  for (let i = 0; i < 2; i++) {
    const r = await request('', `token=${TOKEN}`);
    assert.equal(r.status, 200);
    assert.match(r.html, /You’re unsubscribed/);
  }
  assert.equal(queries.length, 2);
});

test('the one-click request from a mail app unsubscribes with the token in the link', async () => {
  const r = await request(`?token=${TOKEN}`, 'List-Unsubscribe=One-Click');
  assert.equal(r.status, 200);
  assert.deepEqual(queries[0].params, [TOKEN]);
});

test('bad tokens never reach the database; unknown ones are refused', async () => {
  for (const bad of ['', '?token=nope', '?token[]=a', `?token=${TOKEN}'--`]) {
    assert.equal((await request(bad)).status, 400, bad);
    assert.equal((await request(bad, 'List-Unsubscribe=One-Click')).status, 400, bad);
  }
  assert.equal(queries.length, 0);
  assert.equal((await request('', `token=${OTHER}`)).status, 400);
});

test('a database fault keeps the button so the person can try again', async () => {
  fail = true;
  const r = await request('', `token=${TOKEN}`);
  assert.equal(r.status, 500);
  assert.match(r.html, /Try again/);
  assert.match(r.html, new RegExp(TOKEN));
});

test('unsubscribing removes consent and confirmation, so the row cannot be invited', async () => {
  await db.unsubscribeByToken(TOKEN);
  const { sql } = queries[0];
  assert.match(sql, /consent_contact = FALSE/);
  assert.match(sql, /confirmed_at = NULL/);
  assert.match(sql, /WHERE unsubscribe_token = \$1/);
  await db.markInvited([1]);
  assert.match(queries[1].sql, /consent_contact = TRUE[\s\S]*confirmed_at IS NOT NULL[\s\S]*unsubscribe_token/);
  await db.confirmByTokenHash('x');
  assert.match(queries[2].sql, /unsubscribed_at = NULL/);
});

test('live links use the public site, never a host that redirects, and carry no email address', () => {
  const url = unsubscribeUrl(TOKEN, { NODE_ENV: 'production', BASE_URL: 'https://app.hellomaal.com' });
  assert.equal(url, `https://www.hellomaal.com/waitlist/unsubscribe?token=${TOKEN}`);
  assert.equal(unsubscribeUrl(TOKEN, { BASE_URL: 'http://localhost:3000/' }), `http://localhost:3000/waitlist/unsubscribe?token=${TOKEN}`);
  assert.deepEqual(unsubscribeHeaders(url), { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  assert.equal(isUnsubscribeToken(['a']), false);
});
