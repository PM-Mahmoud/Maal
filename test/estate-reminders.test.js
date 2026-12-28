'use strict';
// Yearly will review emails: services/estate-reminders.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sendDueReviews, reviewEmail, start, stop } = require('../services/estate-reminders');

const due = { user_id: 42, signed_on: '2026-12-23', next_review: '2027-12-23', email: 'alex@example.com', name: 'Alex <b>Morgan' };

function fakeDb(rows) {
  const moves = [];
  return { moves, dueReviews: async (today) => rows.filter((r) => r.next_review <= today).map((r) => ({ ...r })),
    moveReview: async (id, from, to) => {
      const row = rows.find((r) => r.user_id === id && r.next_review === from);
      if (!row) return false;
      moves.push([id, from, to]);
      row.next_review = to;
      return true;
    } };
}

test('a due review is emailed once, then moves to next year', async () => {
  const sent = [];
  const db = fakeDb([{ ...due }]);
  const run = (today) => sendDueReviews({ db, today, send: async (m) => { sent.push(m); } });
  assert.deepEqual(await run('2027-12-22'), { sent: 0, failed: 0 });
  assert.deepEqual(await run('2027-12-23'), { sent: 1, failed: 0 });
  assert.deepEqual(await run('2027-12-23'), { sent: 0, failed: 0 });
  assert.equal(sent[0].to, 'alex@example.com');
  assert.equal(sent[0].idempotencyKey, 'will-review-42-2027-12-23');
  assert.deepEqual(db.moves, [[42, '2027-12-23', '2028-12-23']]);
});

test('a server that dies mid-send leaves the review due, and the repeat has the same key', async () => {
  const db = fakeDb([{ ...due }]);
  const keys = [];
  sendDueReviews({ db, today: '2027-12-23', send: (m) => { keys.push(m.idempotencyKey); return new Promise(() => {}); } });
  while (!keys.length) await new Promise(setImmediate);
  assert.deepEqual(db.moves, []);
  assert.deepEqual(await sendDueReviews({ db, today: '2027-12-23', send: async (m) => { keys.push(m.idempotencyKey); } }), { sent: 1, failed: 0 });
  assert.equal(keys[0], keys[1]);
});

test('a repeat the provider refuses as already sent moves the date on', async () => {
  const db = fakeDb([{ ...due }]);
  const send = async () => { throw Object.assign(new Error('used'), { status: 409, providerError: 'invalid_idempotent_request' }); };
  assert.deepEqual(await sendDueReviews({ db, today: '2027-12-23', send }), { sent: 1, failed: 0 });
  assert.equal(db.moves.length, 1);
});

test('a failed email is tried again next time, and a stopping server starts none', async (t) => {
  t.mock.method(console, 'error', () => {});
  const db = fakeDb([{ ...due }]);
  assert.deepEqual(await sendDueReviews({ db, today: '2027-12-23', send: async () => { throw new Error('down'); } }), { sent: 0, failed: 1 });
  assert.deepEqual(await sendDueReviews({ db, today: '2027-12-23', send: async () => {}, shouldStop: () => true }), { sent: 0, failed: 0 });
  assert.deepEqual(await sendDueReviews({ db, today: '2027-12-23', send: async () => {} }), { sent: 1, failed: 0 });
});

test('the email holds the disclaimer, a link and no raw HTML from the name', () => {
  const m = reviewEmail({ name: due.name, signedOn: due.signed_on });
  assert.match(m.text, /23 December 2026/);
  assert.match(m.text, /\/app\/services\/estate-planning/);
  assert.match(m.text, /HelloMaal does not provide financial advice/);
  const odd = reviewEmail({ name: '<img/src=x> Lee', signedOn: due.signed_on });
  assert.ok(!odd.html.includes('<img/src=x>'));
});

test('the schedule only runs in production, unless it is switched on or off', () => {
  assert.equal(start({ env: {} }), false);
  assert.equal(start({ env: { NODE_ENV: 'production', WILL_REVIEW_REMINDERS: 'off' } }), false);
  assert.equal(start({ env: { NODE_ENV: 'production' } }), true);
  stop();
});
