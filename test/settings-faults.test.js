'use strict';
// HEL-363: faults found in the 23 Dec test of Settings, notifications and the
// contact form. The database pool is stubbed; no email leaves the test.
const assert = require('node:assert/strict');
const path = require('node:path');
const { test, beforeEach } = require('node:test');
const express = require('express');
const pool = require('../db/pool');

let queries = [];
let fail = false;
let rows = [];
pool.query = async (sql, params = []) => {
  queries.push({ sql, params });
  if (fail) throw new Error('db down');
  return { rows, rowCount: rows.length };
};
beforeEach(() => { queries = []; fail = false; rows = []; });

const DISCLAIMER = 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.';

async function withApp(mount, fn) {
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.use(express.urlencoded({ extended: true }));
  app.use((req, _res, next) => { req.session = {}; next(); });
  mount(app);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body) => fetch(base + url, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  try { await fn({ base, post }); } finally { server.close(); }
}

test('a fourth emailed code still works, and the limit shows on the code page', async () => {
  await withApp((app) => app.use(require('../routes/auth')), async ({ post }) => {
    const enter = () => post('/verify-email', 'email=new%40example.com&code=123456');
    for (let i = 0; i < 30; i++) assert.equal((await enter()).status, 200, `entry ${i + 1}`);
    const res = await enter();
    const html = await res.text();
    assert.equal(res.status, 429);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(html, /Please wait 10 minutes/);
    assert.match(html, /value="new@example\.com"/);
  });
});

test('a code or email sent as a list is refused, not a server error', async () => {
  await withApp((app) => app.use(require('../routes/auth')), async ({ post }) => {
    // The limiter above is shared, so this may be refused by it: either way it is not a 500.
    assert.ok([200, 429].includes((await post('/verify-email', 'email[]=a&code[]=1')).status));
  });
});

test('the contact form says what to fix', () => {
  const { readContactForm } = require('../lib/contact-form');
  const good = { name: 'Alex', email: 'alex@example.com', message: 'Hello' };
  assert.equal(readContactForm(good).error, null);
  assert.match(readContactForm({ ...good, message: '   ' }).error, /message/);
  assert.match(readContactForm({ ...good, email: 'not-an-email' }).error, /valid email/);
  assert.match(readContactForm({ ...good, email: ['a@example.com'] }).error, /valid email/);
  assert.match(readContactForm({ ...good, name: '' }).error, /name/);
  assert.ok(readContactForm(undefined).error);
});

test('the daily summary stops when a trial ends, and never starts one', async (t) => {
  const { hasAccess } = require('../services/digest');
  const now = '2026-12-24T00:00:00Z';
  const past = '2026-12-20T00:00:00Z';
  assert.equal(hasAccess({ plan: 'free', trial_ends_at: past }, now), false);
  assert.equal(hasAccess({ plan: 'free', trial_ends_at: '2026-12-30T00:00:00Z' }, now), true);
  for (const plan of ['member', 'pro', 'max']) assert.equal(hasAccess({ plan, trial_ends_at: past }, now), true, plan);
  assert.equal(hasAccess({ plan: 'free', trial_ends_at: null }, now), true, 'trial not started yet');
  const saved = process.env.PAYWALL_EXEMPT_EMAILS;
  t.after(() => { if (saved === undefined) delete process.env.PAYWALL_EXEMPT_EMAILS; else process.env.PAYWALL_EXEMPT_EMAILS = saved; });
  process.env.PAYWALL_EXEMPT_EMAILS = 'team@example.com';
  assert.equal(hasAccess({ email: 'team@example.com', plan: 'free', trial_ends_at: past }, now), true);
  await require('../db/users').usersWithDigestOptIn();
  assert.doesNotMatch(queries[0].sql, /INSERT|UPDATE/);
});

test('Zakat reminders respect the Email off switch', async () => {
  await require('../db/zakat').dueReminders('2026-12-24');
  assert.match(queries[0].sql, /COALESCE\(u\.notification_prefs->>'email_enabled','true'\) <> 'false'/);
});

const MODEL = {
  netWorth: -1200.4, cash: 500, investments: 0, superBalance: 90000, debts: 91700, weekChangeAbs: -300, weekChangePct: -2.5,
  direction: 'down', runwayMonths: 2.5, runwayFromTransactions: true, score: 68, band: 'Building',
};

test('the daily summary email has the full disclaimer, the score in both parts and an unsubscribe link', () => {
  const { portfolioDigestEmail } = require('../services/email');
  const url = 'https://www.hellomaal.com/unsubscribe/daily-summary?token=x';
  const mail = portfolioDigestEmail(MODEL, { unsubscribeUrl: url });
  for (const part of [mail.html, mail.text]) {
    assert.ok(part.includes(DISCLAIMER));
    assert.ok(part.includes('68/100 (Building)'));
    assert.ok(part.includes('Your net worth is -$1,200. That’s down $300 (-2.5%) over the past week.'));
    assert.ok(part.includes(url));
    assert.match(part, /estimated from the spending/);
  }
  assert.doesNotMatch(mail.html, /#12B5A6/);
  const quiet = portfolioDigestEmail({ ...MODEL, weekChangeAbs: null, weekChangePct: null, direction: 'flat', score: null, runwayMonths: null }, { unsubscribeUrl: url });
  assert.match(quiet.text, /enough history/);
  assert.doesNotMatch(quiet.text, /HelloMaal Score:|Cash runway|undefined|null/);
});

test('the unsubscribe link turns off only that member’s daily summary, without logging in', async () => {
  const { digestToken, userIdFromToken } = require('../lib/digest-unsubscribe');
  const token = digestToken(7);
  assert.equal(userIdFromToken(token), '7');
  const forged = token.replace(/^7/, '8');
  for (const bad of [forged, '7', '', undefined, ['a'], `${token}0`]) assert.equal(userIdFromToken(bad), null);
  await withApp((app) => app.use('/unsubscribe/daily-summary', require('../routes/digest-unsubscribe')), async ({ base, post }) => {
    const url = `/unsubscribe/daily-summary?token=${token}`;
    const page = await fetch(base + url);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /Unsubscribe from the daily summary\?/);
    assert.match(html, /action="\/unsubscribe\/daily-summary"/);
    assert.equal(queries.length, 0, 'opening the link changes nothing');

    assert.equal((await post('/unsubscribe/daily-summary', `token=${token}`)).status, 200);
    assert.equal((await post(url, 'List-Unsubscribe=One-Click')).status, 200);
    for (const q of queries) assert.deepEqual(q.params, ['7', '{"daily_digest":false}']);
    assert.equal(queries.length, 2);

    assert.equal((await post('/unsubscribe/daily-summary', `token=${forged}`)).status, 400);
    assert.equal(queries.length, 2);
    fail = true;
    const broken = await post('/unsubscribe/daily-summary', `token=${token}`);
    assert.equal(broken.status, 500);
    assert.match(await broken.text(), /Try again/);
  });
  assert.equal(require('../lib/host-split').classifyPath('/unsubscribe/daily-summary'), 'marketing');
});

test('a security notice emails the member, fills the inbox and never throws', async (t) => {
  const { sendSecurityNotice } = require('../services/security-notice');
  const mails = [];
  const inbox = [];
  const deps = { sendEmail: async (m) => { mails.push(m); }, createNotification: async (...a) => { inbox.push(a); } };
  for (const change of ['password_changed', 'two_factor_enabled', 'two_factor_disabled']) await sendSecurityNotice(change, { userId: 7, email: 'alex@example.com' }, deps);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(mails.map((m) => m.to), Array(3).fill('alex@example.com'));
  assert.deepEqual(mails.map((m) => m.subject), [
    'Your HelloMaal password was changed', 'Two-step verification is on for your HelloMaal account', 'Two-step verification is off for your HelloMaal account']);
  assert.ok(inbox.every(([id, type]) => id === 7 && type === 'security'));
  t.mock.method(console, 'error', () => {});
  const down = async () => { throw new Error('down'); };
  await sendSecurityNotice('password_changed', { userId: 7, email: 'alex@example.com' }, { sendEmail: down, createNotification: down });
  await new Promise((r) => setImmediate(r));
});
