'use strict';
// HEL-174: GET /api/v1/usage runs on every page load, so it must only read.
// A trial is written once, on the first access check, and never restarted.
// Only the pg pool is faked: it keeps the user_trials rows and logs statements.

const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const express = require('express');

const DAY_MS = 24 * 60 * 60 * 1000;
let user;
let trials;
let statements;
let missNextRead;
let trialsDown;
let payers;

global.__maalPool = {
  on() {},
  async query(sql, params) {
    statements.push(sql.trim());
    if (trialsDown && /user_trials/.test(sql)) throw new Error('user_trials is unavailable');
    if (/FROM users WHERE id/.test(sql)) return { rows: [user] };
    if (/^\s*INSERT INTO user_trials/.test(sql)) {
      const [id, days] = params;
      if (!trials.has(id)) {
        trials.set(id, { user_id: id, started_at: new Date(), ends_at: new Date(Date.now() + Number(days) * DAY_MS) });
      }
      return { rows: [trials.get(id)] };
    }
    if (/FROM users u LEFT JOIN user_trials/.test(sql)) {
      const trial = trials.get(params[0]);
      return { rows: [{ ...user, payers, started_at: trial?.started_at ?? null, ends_at: trial?.ends_at ?? null }] };
    }
    if (/^SELECT \(\s*SELECT json_agg[\s\S]*FROM household_members me/.test(sql)) return { rows: [{ payers }] };
    if (/FROM user_trials/.test(sql)) {
      const row = missNextRead ? null : trials.get(params[0]);
      missNextRead = false;
      return { rows: row ? [row] : [] };
    }
    if (/FROM usage_counters/.test(sql)) return { rows: [{ feature: 'advisor_messages', used: '5' }] };
    if (/FROM radars/.test(sql)) return { rows: [{ n: 2 }] };
    throw new Error(`unexpected statement: ${sql}`);
  },
};

const access = require('../services/access');
const { getOrStartTrial } = require('../db/trials');

const writes = () => statements.filter((sql) => !/^SELECT/i.test(sql));
const trialEnding = (days) => ({ user_id: 7, started_at: new Date(Date.now() + (days - 14) * DAY_MS), ends_at: new Date(Date.now() + days * DAY_MS) });

let server;
let origin;
before(async () => {
  const app = express();
  app.use((req, _res, next) => { req.session = { userId: 7 }; next(); });
  app.use('/api', require('../routes/api'));
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => { server.close(resolve); }));
beforeEach(() => {
  user = { id: 7, email: 'member@example.com', plan: 'free' };
  trials = new Map();
  statements = [];
  missNextRead = false;
  trialsDown = false;
  payers = null;
});

async function usage() {
  const res = await fetch(`${origin}/api/v1/usage`);
  assert.equal(res.status, 200);
  return res.json();
}

test('a member on trial is answered with three reads and no write', async () => {
  trials.set(7, trialEnding(9));
  const body = await usage();
  assert.deepEqual(writes(), []);
  assert.equal(statements.length, 3);
  assert.equal(body.plan, 'member');
  assert.equal(body.paywalled, false);
  assert.equal(body.trial.daysLeft, 9);
  assert.equal(body.trial.endsAt, trials.get(7).ends_at.toISOString());
  assert.equal(body.features.advisor_messages.used, 5);
  assert.equal(body.features.active_radars.used, 2);
});

test('the first check starts a 14-day trial, and the next one only reads it', async () => {
  const first = await usage();
  assert.equal(first.trial.daysLeft, 14);
  assert.equal(writes().length, 1);
  statements = [];
  const second = await usage();
  assert.deepEqual(writes(), []);
  assert.equal(second.trial.endsAt, first.trial.endsAt);
});

test('an ended trial is not restarted', async () => {
  trials.set(7, trialEnding(-1));
  const body = await usage();
  assert.deepEqual(writes(), []);
  assert.equal(body.plan, 'free');
  assert.equal(body.paywalled, true);
});

test('a paid member is never given a trial', async () => {
  user.plan = 'member';
  const body = await usage();
  assert.deepEqual(writes(), []);
  assert.equal(body.paid, true);
  assert.equal(body.trial, null);
});

test('the AI and forecast checks, which pass a plain user row, only read too', async () => {
  trials.set(7, trialEnding(3));
  const acc = await access.forUser(user);
  assert.equal(acc.trial.daysLeft, 3);
  assert.deepEqual(writes(), []);
});

test('a member someone else pays for sees that membership and its shared allowance, with no write', async () => {
  trials.set(7, trialEnding(-1));
  payers = [{ id: 3, email: 'first@example.com', plan: 'member', trial: null }];
  const body = await usage();
  assert.deepEqual([body.plan, body.paywalled, body.coveredByFamily], ['member', false, true]);
  assert.equal(access.usageOwner(await access.forUser(user), 7), 3);
  assert.deepEqual(writes(), []);
  payers = null;
  assert.equal((await usage()).coveredByFamily, false);
  assert.equal(access.usageOwner(await access.forUser(user), 7), 7);
});

test('two first requests at once share one trial', async () => {
  const winner = trialEnding(14);
  trials.set(7, winner);
  missNextRead = true; // this request read before the other one's insert landed
  assert.deepEqual(await getOrStartTrial(7), winner);
  // The fake pool can't run the conflict clause, so pin it: DO NOTHING would
  // return no row to the loser, and touching the dates would restart the trial.
  assert.match(writes()[0], /ON CONFLICT \(user_id\) DO UPDATE SET user_id = EXCLUDED\.user_id\s+RETURNING/);
});

test('if trials cannot be read, nobody is locked out', async () => {
  trialsDown = true;
  assert.equal((await usage()).paywalled, false);
  user.plan = 'member';
  assert.equal((await usage()).paid, true);
});
