'use strict';

// Double opt-in for the waitlist: an address only counts once its owner clicks
// the emailed link. Stubs the pool (small in-memory waitlist_emails) and the
// email service; drives the real route handlers.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const pool = require('../db/pool');
const emailService = require('../services/email');

// ── Stubs (installed before the routes destructure the email functions) ─────
const sent = { confirm: [], score: [] };
emailService.sendWaitlistConfirmation = async (to, opts) => { sent.confirm.push({ to, ...opts }); };
emailService.sendScoreReport = async (to, opts) => { sent.score.push({ to, ...opts }); };

let rows = [];
let queries = [];
pool.query = async (sql, params = []) => {
  queries.push({ sql, params });
  if (/INSERT INTO waitlist_emails/.test(sql)) {
    const [email, name, source, score, hash, expires] = params;
    let row = rows.find((r) => r.email.toLowerCase() === email.toLowerCase());
    if (!row) {
      row = { email, name, consent_contact: false, consent_at: null, source, score, confirmed_at: null, confirm_token_hash: hash, confirm_expires_at: expires };
      rows.push(row);
      return { rows: [{ inserted: true, confirmed: false }] };
    }
    if (!row.confirmed_at) {
      row.confirm_token_hash = hash || row.confirm_token_hash;
      row.confirm_expires_at = expires || row.confirm_expires_at;
    }
    return { rows: [{ inserted: false, confirmed: !!row.confirmed_at }] };
  }
  if (/UPDATE waitlist_emails\s+SET confirmed_at/.test(sql)) {
    const row = rows.find((r) => r.confirm_token_hash && r.confirm_token_hash === params[0]
      && !r.confirmed_at && r.confirm_expires_at > new Date());
    if (!row) return { rows: [] };
    row.confirmed_at = new Date();
    if (/consent_contact = TRUE/.test(sql)) { row.consent_contact = true; row.consent_at = row.consent_at || new Date(); }
    row.confirm_token_hash = null;
    row.confirm_expires_at = null;
    return { rows: [{ id: 1, status: row.status || 'pending' }] };
  }
  return { rows: [] };
};

const waitlistRouter = require('../routes/waitlist');
const scoreRouter = require('../routes/score');
const confirmRouter = require('../routes/waitlist-confirm');
const { hashToken, newConfirmToken, TOKEN_TTL_MS } = require('../lib/waitlist-confirm');

beforeEach(() => { rows = []; queries = []; sent.confirm = []; sent.score = []; });

function handler(router, method, path) {
  const layer = router.stack.find(({ route }) => route && route.path === path && route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  const stack = layer.route.stack;
  return stack[stack.length - 1].handle; // last = the real handler, after limiters
}

async function call(h, { body, query } = {}) {
  const out = { status: 200, json: null, view: null, locals: null, headers: {} };
  const res = {
    status(c) { out.status = c; return this; },
    json(b) { out.json = b; return this; },
    set(h2) { Object.assign(out.headers, h2); return this; },
    render(v, l) { out.view = v; out.locals = l; return this; },
  };
  await h({ body, query: query || {} }, res);
  return out;
}

const tokenFromUrl = (url) => new URL(url).searchParams.get('token');
const flush = () => new Promise((r) => setImmediate(r));

const scoreBody = (extra) => ({ age: 35, income: 95000, assets: 250000, debts: 80000, superBalance: 90000, ...extra });

test('signup stores an unconfirmed row and emails a confirm link', async () => {
  const r = await call(handler(waitlistRouter, 'post', '/'), { body: { email: 'new1@example.com', consent: true } });
  await flush();
  assert.equal(r.json.ok, true);
  assert.equal('confirmed' in r.json, false);
  assert.match(r.json.message, /inbox/i);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].confirmed_at, null);
  assert.equal(sent.confirm.length, 1);
  assert.match(sent.confirm[0].confirmUrl, /\/waitlist\/confirm\?token=[a-f0-9]{64}$/);
});

test('the raw token is never stored, only its sha256 hash', async () => {
  await call(handler(waitlistRouter, 'post', '/'), { body: { email: 'new2@example.com', consent: true } });
  await flush();
  const token = tokenFromUrl(sent.confirm[0].confirmUrl);
  assert.equal(rows[0].confirm_token_hash, hashToken(token));
  assert.notEqual(rows[0].confirm_token_hash, token);
  for (const q of queries) assert.ok(!q.params.includes(token), 'raw token reached the database');
  assert.equal(token.length, 64); // 32 random bytes
  assert.ok(rows[0].confirm_expires_at > new Date());
  assert.ok(rows[0].confirm_expires_at - Date.now() <= TOKEN_TTL_MS + 1000);
});

test('confirming marks the row confirmed and the link is single use', async () => {
  await call(handler(waitlistRouter, 'post', '/'), { body: { email: 'new3@example.com', consent: true } });
  await flush();
  const token = tokenFromUrl(sent.confirm[0].confirmUrl);
  const confirm = handler(confirmRouter, 'post', '/');

  const first = await call(confirm, { body: { token } });
  assert.equal(first.status, 200);
  assert.equal(first.view, 'waitlist-confirm');
  assert.equal(first.locals.success, true);
  assert.ok(rows[0].confirmed_at instanceof Date);
  assert.equal(rows[0].confirm_token_hash, null);

  const second = await call(confirm, { body: { token } });
  assert.equal(second.status, 400);
  assert.equal(second.locals.success, false);
});

test('expired, unknown and malformed tokens are refused', async () => {
  await call(handler(waitlistRouter, 'post', '/'), { body: { email: 'new4@example.com', consent: true } });
  await flush();
  const token = tokenFromUrl(sent.confirm[0].confirmUrl);
  const confirm = handler(confirmRouter, 'post', '/');

  rows[0].confirm_expires_at = new Date(Date.now() - 1000);
  const expired = await call(confirm, { body: { token } });
  assert.equal(expired.locals.success, false);
  assert.equal(rows[0].confirmed_at, null);

  for (const bad of [newConfirmToken().token, 'nope', '', undefined, ['a'], 'x'.repeat(64)]) {
    const r = await call(confirm, { body: { token: bad } });
    assert.equal(r.locals.success, false, String(bad));
  }
  assert.equal(rows[0].confirmed_at, null);
});

test('re-submitting an unconfirmed address resends a fresh link; the old one stops working', async () => {
  const post = handler(waitlistRouter, 'post', '/');
  await call(post, { body: { email: 'new5@example.com', consent: true } });
  await call(post, { body: { email: 'new5@example.com', consent: true } });
  await flush();
  assert.equal(rows.length, 1);
  assert.equal(sent.confirm.length, 2);
  const [t1, t2] = sent.confirm.map((c) => tokenFromUrl(c.confirmUrl));
  assert.notEqual(t1, t2);
  const confirm = handler(confirmRouter, 'post', '/');
  assert.equal((await call(confirm, { body: { token: t1 } })).locals.success, false);
  assert.equal((await call(confirm, { body: { token: t2 } })).locals.success, true);
});

test('the per-recipient throttle still caps confirm emails, without rotating the live token', async () => {
  const post = handler(waitlistRouter, 'post', '/');
  for (let i = 0; i < 3; i++) await call(post, { body: { email: 'new6@example.com', consent: true } });
  await flush();
  assert.equal(sent.confirm.length, 2); // default cap is 2 per address per day
  const lastSent = tokenFromUrl(sent.confirm[1].confirmUrl);
  assert.equal(rows[0].confirm_token_hash, hashToken(lastSent));
});

test('both public email flows count Gmail aliases together and send to the submitted addresses', async () => {
  const join = handler(waitlistRouter, 'post', '/');
  const save = handler(scoreRouter, 'post', '/save');
  const addresses = ['alias.check+first@gmail.com', 'aliascheck+second@googlemail.com', 'aliascheck@gmail.com'];

  for (const email of addresses) {
    assert.equal((await call(join, { body: { email, consent: true } })).json.ok, true);
  }
  await flush();
  assert.deepEqual(sent.confirm.map(({ to }) => to), addresses.slice(0, 2));
  assert.equal(rows.find((row) => row.email === addresses[2]).confirm_token_hash, null);

  for (const [i, email] of addresses.entries()) {
    const result = await call(save, { body: scoreBody({ email }) });
    assert.equal(result.json.emailed, i < 2);
  }
  assert.deepEqual(sent.score.map(({ to }) => to), addresses.slice(0, 2));
});

test('an already confirmed address gets the identical response and no email', async () => {
  const post = handler(waitlistRouter, 'post', '/');
  const first = await call(post, { body: { email: 'new7@example.com', consent: true } });
  await flush();
  rows[0].confirmed_at = new Date();
  sent.confirm = [];
  const r = await call(post, { body: { email: 'new7@example.com', consent: true } });
  await flush();
  assert.equal(r.json.ok, true);
  assert.equal(r.status, first.status);
  assert.deepStrictEqual(r.json, first.json, 'confirmed and unconfirmed responses must not differ');
  assert.equal(sent.confirm.length, 0);
});

test('signup still needs a valid email and ticked consent', async () => {
  const post = handler(waitlistRouter, 'post', '/');
  assert.equal((await call(post, { body: { email: 'bad', consent: true } })).status, 400);
  assert.equal((await call(post, { body: { email: 'ok@example.com' } })).status, 400);
  assert.equal(rows.length, 0);
});

test('markInvited only invites rows that gave consent and confirmed their email', async () => {
  await require('../db/waitlist').markInvited([1, 2]);
  const sql = queries[queries.length - 1].sql;
  assert.match(sql, /consent_contact = TRUE/);
  assert.match(sql, /confirmed_at IS NOT NULL/);
});

test('admin listings expose confirmed_at', async () => {
  const db = require('../db/waitlist');
  await db.listWaitlist();
  assert.match(queries[queries.length - 1].sql, /confirmed_at/);
  await db.listByDomains(['example.com']);
  assert.match(queries[queries.length - 1].sql, /confirmed_at/);
  assert.ok(require('../lib/waitlist-gate').toCsv([{ email: 'a@b.co', confirmed_at: new Date(0) }]).includes('confirmed_at'));
});

test('score/save with consent puts the confirm link in the one score email', async () => {
  const r = await call(handler(scoreRouter, 'post', '/save'), { body: scoreBody({ email: 'score1@example.com', consent: true }) });
  assert.equal(r.json.ok, true);
  assert.equal(r.json.emailed, true);
  assert.equal('confirmationPending' in r.json, false);
  assert.equal(sent.score.length, 1);
  assert.equal(sent.confirm.length, 0, 'no second email');
  const token = tokenFromUrl(sent.score[0].confirmUrl);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].confirmed_at, null);
  assert.equal(rows[0].confirm_token_hash, hashToken(token));
  assert.equal(r.json.score > 0, true);
});

test('score/save without consent emails the score only and saves no waitlist row', async () => {
  const r = await call(handler(scoreRouter, 'post', '/save'), { body: scoreBody({ email: 'score2@example.com' }) });
  assert.equal(r.json.emailed, true);
  assert.equal(r.json.waitlisted, false);
  assert.equal('confirmationPending' in r.json, false);
  assert.equal(sent.score.length, 1);
  assert.equal(sent.score[0].confirmUrl, null);
  assert.equal(rows.length, 0);
  assert.equal(queries.some((q) => /waitlist_emails/.test(q.sql)), false);
});

test('score/save for an already confirmed address sends no link', async () => {
  const save = handler(scoreRouter, 'post', '/save');
  const first = await call(save, { body: scoreBody({ email: 'score3@example.com', consent: true }) });
  rows[0].confirmed_at = new Date();
  sent.score = [];
  const r = await call(save, { body: scoreBody({ email: 'score3@example.com', consent: true }) });
  assert.deepStrictEqual(r.json, first.json, 'confirmed and unconfirmed responses must not differ');
  assert.equal('confirmed' in r.json, false);
  assert.equal(sent.score[0].confirmUrl, null);
  assert.equal(sent.score[0].waitlisted, true);
});

test('opening the link (GET) only shows the confirm button and never confirms', async () => {
  await call(handler(waitlistRouter, 'post', '/'), { body: { email: 'scanner@example.com', consent: true } });
  await flush();
  const token = tokenFromUrl(sent.confirm.at(-1).confirmUrl);
  const row = rows.find((r) => r.email === 'scanner@example.com');
  const view = await call(handler(confirmRouter, 'get', '/'), { query: { token } });
  assert.equal(view.locals.pending, true);
  assert.equal(view.locals.token, token);
  assert.equal(row.confirmed_at, null);
  const bad = await call(handler(confirmRouter, 'get', '/'), { query: { token: 'nope' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.locals.success, false);
});

// Aikido "Insufficient Verification of Data Authenticity" (db/waitlist.js):
// a public request can name any address, so it must not set or overwrite the
// score of someone else's entry.
test('the waitlist form ignores a client-supplied score', async () => {
  await call(handler(waitlistRouter, 'post', '/'), { body: { email: 'score1@example.com', consent: true, score: 3 } });
  await flush();
  const insert = queries.find((q) => /INSERT INTO waitlist_emails/.test(q.sql));
  assert.ok(insert);
  assert.equal(insert.params[3], null);
  assert.equal(rows[0].score, null);
});

test('a confirmed entry keeps its score when the address is submitted again', async () => {
  await call(handler(waitlistRouter, 'post', '/'), { body: { email: 'score2@example.com', consent: true } });
  const insert = queries.find((q) => /INSERT INTO waitlist_emails/.test(q.sql));
  const scoreSet = insert.sql.match(/score\s*=\s*([\s\S]*?),\s*\n\s*confirm_token_hash/);
  assert.ok(scoreSet, 'score is set in the ON CONFLICT clause');
  assert.match(scoreSet[1], /CASE WHEN waitlist_emails\.confirmed_at IS NULL/);
  assert.match(scoreSet[1], /ELSE waitlist_emails\.score END/);
});

// Same finding, consent half: a public request can name any address, so ticking
// the box must not record consent until the mailbox owner confirms.
test('a public signup never records consent; confirming the emailed link does', async () => {
  for (const [router, path, body] of [
    [waitlistRouter, '/', { email: 'consent1@example.com', consent: true }],
    [scoreRouter, '/save', scoreBody({ email: 'consent2@example.com', consent: true })],
  ]) {
    await call(handler(router, 'post', path), { body });
    await flush();
    const row = rows.find((r) => r.email === body.email);
    assert.equal(row.consent_contact, false, path);
    const { sql } = queries.findLast((q) => /INSERT INTO waitlist_emails/.test(q.sql));
    assert.doesNotMatch(sql, /consent_/, 'neither the insert nor the conflict update touches consent');

    const { confirmUrl } = path === '/' ? sent.confirm.at(-1) : sent.score.at(-1);
    const confirmed = await call(handler(confirmRouter, 'post', '/'), { body: { token: tokenFromUrl(confirmUrl) } });
    assert.equal(confirmed.locals.success, true);
    assert.equal(row.consent_contact, true, path);
    assert.ok(row.consent_at instanceof Date);
  }
});

test('confirming again after an earlier invite sends the person to sign up, not to wait', async () => {
  for (const [status, invited] of [['pending', false], ['invited', true]]) {
    await call(handler(waitlistRouter, 'post', '/'), { body: { email: `again-${status}@example.com`, consent: true } });
    await flush();
    rows.at(-1).status = status;
    const r = await call(handler(confirmRouter, 'post', '/'), { body: { token: tokenFromUrl(sent.confirm.at(-1).confirmUrl) } });
    assert.equal(r.locals.success, true);
    assert.equal(r.locals.invited, invited, status);
  }
});
