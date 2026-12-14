'use strict';
// Local Docker (launch Stage 0): the seed and the email catcher must never
// reach production data or real inboxes.

const assert = require('node:assert/strict');
const https = require('node:https');
const { test } = require('node:test');
const { allowed, buildTransactions } = require('../scripts/seed-local');
const { sendEmail } = require('../services/email');
const { databaseSsl } = require('../db/ssl');

const LOCAL = 'postgres://hellomaal:hellomaal@db:5432/hellomaal';

test('seed runs only when asked, outside production, on a local database', () => {
  assert.equal(allowed({ SEED_SAMPLE_MEMBER: 'true', NODE_ENV: 'development', DATABASE_URL: LOCAL }).ok, true);
  assert.equal(allowed({ NODE_ENV: 'development', DATABASE_URL: LOCAL }).ok, false);
  assert.equal(allowed({ SEED_SAMPLE_MEMBER: 'true', NODE_ENV: 'production', DATABASE_URL: LOCAL }).ok, false);
  assert.equal(allowed({ SEED_SAMPLE_MEMBER: 'true', NODE_ENV: 'development', DATABASE_URL: 'postgres://u:p@ep-x.neon.example/db' }).ok, false);
  assert.equal(allowed({ SEED_SAMPLE_MEMBER: 'true', NODE_ENV: 'development', DATABASE_URL: 'not a url' }).ok, false);
});

test('sample transactions are deterministic for a given day', () => {
  const day = new Date('2026-12-14T00:00:00Z');
  assert.deepEqual(buildTransactions(day), buildTransactions(day));
  assert.ok(buildTransactions(day).length > 50);
});

test('the catcher gets the email outside production', async (t) => {
  const old = { url: process.env.EMAIL_CATCHER_URL, env: process.env.NODE_ENV };
  t.after(() => {
    if (old.url === undefined) delete process.env.EMAIL_CATCHER_URL; else process.env.EMAIL_CATCHER_URL = old.url;
    if (old.env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = old.env;
  });
  process.env.EMAIL_CATCHER_URL = 'http://mail:8025';
  process.env.NODE_ENV = 'development';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); return { ok: true, json: async () => ({ ID: 'x' }) }; });
  const request = t.mock.method(https, 'request', () => { throw new Error('Real email transport used'); });
  await sendEmail({ to: 'Alex Morgan <alex.morgan@example.com>', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' });
  assert.equal(request.mock.callCount(), 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://mail:8025/api/v1/send');
  assert.deepEqual(calls[0].body.To, [{ Name: 'Alex Morgan', Email: 'alex.morgan@example.com' }]);
});

test('production ignores the catcher variable', async (t) => {
  const old = { url: process.env.EMAIL_CATCHER_URL, env: process.env.NODE_ENV, key: process.env.RESEND_API_KEY };
  t.after(() => {
    for (const [k, v] of [['EMAIL_CATCHER_URL', old.url], ['NODE_ENV', old.env], ['RESEND_API_KEY', old.key]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
  process.env.EMAIL_CATCHER_URL = 'http://mail:8025';
  process.env.NODE_ENV = 'production';
  delete process.env.RESEND_API_KEY;
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Catcher used in production'); });
  t.mock.method(console, 'error', () => {});
  await sendEmail({ to: 'alex.morgan@example.com', subject: 'Hi', html: '<p>Hi</p>' });
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('DATABASE_SSL=disable works locally and never in production', (t) => {
  const old = { ssl: process.env.DATABASE_SSL, env: process.env.NODE_ENV };
  t.after(() => {
    if (old.ssl === undefined) delete process.env.DATABASE_SSL; else process.env.DATABASE_SSL = old.ssl;
    if (old.env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = old.env;
  });
  process.env.DATABASE_SSL = 'disable';
  process.env.NODE_ENV = 'development';
  assert.equal(databaseSsl(LOCAL), false);
  process.env.NODE_ENV = 'production';
  assert.deepEqual(databaseSsl(LOCAL), { rejectUnauthorized: true });
});
