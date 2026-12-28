'use strict';
// Emails to the whole waitlist: approved wording, one email per person, only
// when an admin asks, and a clean stop when the mail provider says no.
const test = require('node:test');
const assert = require('node:assert/strict');
const sends = require('../db/waitlist-sends');
const email = require('../services/email');
const campaigns = require('../services/waitlist-campaigns');
const pages = require('../lib/admin-pages');

const pool = (locked = true) => ({
  connect: async () => ({ on() {}, removeListener() {}, release() {}, query: async () => ({ rows: [{ locked }] }) }),
});
const person = (id) => ({ id, email: `p${id}@example.com`, name: `Person${id} Test`, unsubscribe_token: `3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b9${id}` });

// A pretend list and mail provider. `answer(id)` returns a result or throws.
function fake(t, people, answer = () => ({ id: 'ok' })) {
  const log = { mails: [], sent: [], failed: [] };
  const queue = people.map(person);
  t.mock.method(sends, 'now', async () => new Date());
  t.mock.method(sends, 'memberIds', async () => []);
  t.mock.method(sends, 'claimNext', async () => queue.shift() || null);
  t.mock.method(sends, 'markSent', async (_c, id) => { log.sent.push(id); });
  t.mock.method(sends, 'markFailed', async (_c, id, o = {}) => { log.failed.push([id, o.countTry !== false]); });
  t.mock.method(email, 'sendEmail', async (m) => { log.mails.push(m); return answer(Number(m.to[1])); });
  t.mock.method(console, 'error', () => {});
  return log;
}
const refuse = (status, providerError) => { throw Object.assign(new Error('refused'), { status, providerError }); };
const runAll = async (limit, id = 'update') => {
  const { started, done } = await campaigns.start(id, limit, { pool: pool(), gapMs: 0 });
  assert.equal(started, true);
  await done;
  return campaigns.current();
};

test('each email has its approved subject, the disclaimer and an unsubscribe link', () => {
  const subjects = { update: 'HelloMaal opens in February', reminder: 'Your HelloMaal spot is still open', opening: 'HelloMaal is open' };
  for (const [id, subject] of Object.entries(subjects)) {
    const m = campaigns.sample(id, 'a@example.com');
    assert.equal(m.subject, subject);
    assert.match(m.headers['List-Unsubscribe'], /\/waitlist\/unsubscribe\?token=/);
    for (const part of [m.html, m.text]) {
      assert.match(part, /Hi Alex,/);
      assert.match(part, /\/waitlist\/unsubscribe\?token=/);
      assert.match(part, /HelloMaal does not provide financial advice\./);
      assert.doesNotMatch(part, /undefined|null|—|\bMaal\b/);
    }
  }
  assert.match(campaigns.sample('opening').text, /free for 14 days, with no card needed\. After that, membership is \$14\.99 a month or \$149\.90 a year\./);
  assert.match(campaigns.CAMPAIGNS.update.build({ unsubscribeUrl: 'x' }).text, /^Hi,\n/, 'no name');
});

test('sends one email each, up to the number typed, with a key that stops duplicates', async (t) => {
  const log = fake(t, [1, 2, 3]);
  const run = await runAll(2);
  assert.deepEqual(log.sent, [1, 2]);
  assert.deepEqual(log.mails.map((m) => m.idempotencyKey), ['waitlist-update-1', 'waitlist-update-2']);
  assert.equal(log.mails[0].to, 'p1@example.com');
  assert.ok(log.mails[0].text.includes(person(1).unsubscribe_token) && !log.mails[0].text.includes(person(2).unsubscribe_token));
  assert.deepEqual([run.sent, run.running, run.note], [2, false, null]);
});

test('a refused address is counted and the rest still go', async (t) => {
  const log = fake(t, [1, 2, 3], (id) => (id === 2 ? refuse(422, 'validation_error') : { id }));
  const run = await runAll(3);
  assert.deepEqual([log.sent, log.failed, run.failed], [[1, 3], [[2, true]], 1]);
});

test('the daily limit stops the run and doesn’t use up that person’s tries', async (t) => {
  const log = fake(t, [1, 2, 3], (id) => (id === 2 ? refuse(429, 'daily_quota_exceeded') : { id }));
  const run = await runAll(3);
  assert.deepEqual([log.sent, log.failed, log.mails.length], [[1], [[2, false]], 2]);
  assert.match(run.note, /daily limit/);
});

test('a member who joined the list with another form of their address is found', async (t) => {
  t.mock.method(require('../db/pool'), 'query', async (sql, params) => ({
    rows: /FROM users/.test(sql)
      ? ['johnsmith@gmail.com'].filter((e) => params[0].includes(e)).map((e) => ({ email: e }))
      : [{ id: 1, email: 'John.Smith@gmail.com' }, { id: 2, email: 'other@example.com' }],
  }));
  assert.deepEqual(await sends.memberIds(), [1]);
});

test('email not set up is never counted as sent', async (t) => {
  const log = fake(t, [1, 2], () => undefined);
  const run = await runAll(2);
  assert.deepEqual([log.sent, log.failed], [[], [[1, false]]]);
  assert.match(run.note, /not set up/);
  await assert.rejects(campaigns.sendTest('update', 'a@example.com'), /not set up/);
});

test('no answer leaves the person as unsure, and five in a row stop the run', async (t) => {
  const log = fake(t, [1, 2, 3, 4, 5, 6], () => { throw new Error('Request timeout'); });
  const run = await runAll(6);
  assert.deepEqual([log.sent, log.failed, log.mails.length], [[], [], 5]);
  assert.match(run.note, /in a row/);
});

test('one send at a time, here and across servers, and it can be stopped', async (t) => {
  const log = fake(t, [1, 2, 3], (id) => { if (id === 1) campaigns.stop(); return { id }; });
  assert.deepEqual(await campaigns.start('update', 3, { pool: pool(false) }), { started: false });
  const first = await campaigns.start('update', 3, { pool: pool(), gapMs: 0 });
  assert.deepEqual(await campaigns.start('opening', 3, { pool: pool() }), { started: false });
  await first.done;
  assert.deepEqual(log.sent, [1]);
  assert.equal(campaigns.current().note, 'Stopped.');
});

test('the opening email waits until sign-ups are open, and the update until they aren’t', (t) => {
  const before = process.env.WAITLIST_GATE;
  t.after(() => { if (before === undefined) delete process.env.WAITLIST_GATE; else process.env.WAITLIST_GATE = before; });
  delete process.env.WAITLIST_GATE;
  assert.match(campaigns.CAMPAIGNS.opening.blocked(), /invite-only/);
  assert.equal(campaigns.CAMPAIGNS.update.blocked(), null);
  process.env.WAITLIST_GATE = 'off';
  assert.equal(campaigns.CAMPAIGNS.opening.blocked(), null);
  assert.match(campaigns.CAMPAIGNS.update.blocked(), /open to everyone/);
});

test('the page offers Send only when there is somebody to email and nothing is blocking it', () => {
  const show = (over) => pages.waitlistEmails([{ id: 'update', title: 'Update', who: 'x', subject: 'S', blocked: null, run: null, counts: { waiting: 4, sent: 0, failed: 0, unsure: 0 }, ...over }], { flash: '', path: '/p', testTo: 'a@example.com', busy: Boolean(over.run) });
  assert.match(show({}), /action="\/p\/update\/send"/);
  for (const over of [{ blocked: 'Not yet' }, { counts: { waiting: 0, sent: 4, failed: 0, unsure: 0 } }, { run: { running: true, sent: 1, limit: 4 } }]) {
    assert.doesNotMatch(show(over), /\/send"/);
  }
});

test('the mail provider gets the key as a header, and its refusal reason comes back', async (t) => {
  const before = { RESEND_API_KEY: process.env.RESEND_API_KEY, EMAIL_CATCHER_URL: process.env.EMAIL_CATCHER_URL, EMAIL_FROM: process.env.EMAIL_FROM };
  t.after(() => { for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  Object.assign(process.env, { RESEND_API_KEY: 'test-key', EMAIL_FROM: 'HelloMaal <hello@example.com>' });
  delete process.env.EMAIL_CATCHER_URL;
  t.mock.method(console, 'error', () => {});
  const { EventEmitter } = require('node:events');
  let sentHeaders;
  t.mock.method(require('node:https'), 'request', (options, onResponse) => {
    sentHeaders = options.headers;
    const req = Object.assign(new EventEmitter(), { setTimeout() {}, write() {}, end() {
      const res = Object.assign(new EventEmitter(), { statusCode: 429 });
      onResponse(res);
      res.emit('data', '{"name":"daily_quota_exceeded"}');
      res.emit('end');
    } });
    return req;
  });
  await assert.rejects(email.sendEmail({ to: 'a@example.com', subject: 's', idempotencyKey: 'k-1' }), { status: 429, providerError: 'daily_quota_exceeded' });
  assert.equal(sentHeaders['Idempotency-Key'], 'k-1');
});
