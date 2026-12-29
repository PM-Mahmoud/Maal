'use strict';
// The admin dashboards: what they show, what they must never show, and that
// one broken tracker does not take the page down.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pool = require('../db/pool');
const metrics = require('../db/admin-metrics');
const ui = require('../lib/admin-ui');
const pages = require('../lib/admin-pages');

// A stand-in connection: `answer(sql)` returns rows or throws.
function fakeDb(answer = () => [{ n: 0 }]) {
  const sent = [];
  const client = { released: 0, query: async (sql) => { sent.push(sql); return { rows: /^(BEGIN|COMMIT|ROLLBACK)/.test(sql) ? [] : answer(sql) }; }, release() { this.released += 1; } };
  return { sent, client, connect: async () => client, query: client.query };
}

test('every dashboard read is read-only and time-limited, and one failure leaves the rest', async (t) => {
  t.mock.method(console, 'error', () => {});
  const db = fakeDb((sql) => { if (/bad/.test(sql)) throw new Error('no such table'); return [{ n: 3 }]; });
  const out = await metrics.readAll({ a: ['SELECT bad'], b: ['SELECT good', [], (r) => r[0].n] }, db);
  assert.deepEqual(out, { a: null, b: 3 });
  assert.equal(db.sent.filter((s) => /^BEGIN READ ONLY; SET LOCAL statement_timeout = \d+$/.test(s)).length, 2);
  assert.ok(db.sent.includes('ROLLBACK'));
  assert.equal(db.client.released, 1);
});

test('refreshing a page shares one read', async (t) => {
  let opened = 0;
  t.mock.method(pool, 'connect', async () => { opened += 1; return fakeDb().client; });
  await Promise.all([metrics.waitlist(7), metrics.waitlist(7)]);
  await metrics.waitlist(7);
  assert.equal(opened, 1);
  await metrics.waitlist(30);
  assert.equal(opened, 2);
});

test('no dashboard query reads balances, chat text, secrets or IP addresses', async () => {
  const db = fakeDb();
  for (const run of [() => metrics.overview(30, db), () => metrics.membership(30, db), () => metrics.ai(30, { period: '2026-12', heavyUse: 80 }, db),
    () => metrics.features(db), () => metrics.health(db), () => metrics.security(30, db), () => metrics.waitlist(30, db), () => metrics.listMembers('all', db)]) {
    await run();
  }
  const sql = db.sent.join('\n');
  assert.ok(db.sent.length > 40);
  for (const word of ['balance', 'amount', 'content', 'password', 'token', 'ip_hash', 'last_login_ip', 'details', 'payload', 'SELECT \\*']) {
    assert.ok(!new RegExp(`\\b${word}`, 'i').test(sql.replace(/COUNT\(\*\)/g, '')), word);
  }
});

test('an unknown member filter falls back to everyone', async () => {
  const db = fakeDb();
  for (const filter of ['nope', '__proto__', "1; DROP TABLE users"]) await metrics.listMembers(filter, db);
  const reads = db.sent.filter((s) => /FROM users/.test(s));
  assert.equal(reads.length, 3);
  assert.ok(reads.every((s) => /WHERE TRUE/.test(s)));
});

test('member and feedback text is escaped', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const html = pages.members([{ id: 1, name: evil, email: evil, plan: evil, provider: evil }], { show: 'all', limit: 1000 })
    + pages.feedback([{ message: evil, email: evil, page: evil }], { type: 'all' })
    + pages.features({ total: 1, interest: [{ key: evil, n: 1 }], adoption: [] })
    + ui.shell({ path: '/admin', title: evil, body: '', who: evil, nonce: 'n' });
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img'));
});

test('a tracker that failed says so and is never shown as zero', () => {
  const none = new Proxy({}, { get: () => null });
  const html = pages.overview(none, { days: 30 }) + pages.membership(none, { days: 30, stripeMode: 'test' })
    + pages.ai(none, { days: 30, heavyUse: 80 }) + pages.security(none, null, { days: 30 })
    + pages.health(none, { services: {}, uptimeSeconds: 5, memoryBytes: 1 });
  assert.match(html, /could not load/);
  const all = { plans: null, trials: [], ending: [], stripeEvents: [], stripeStuck: 0, referrals: null };
  const stripeCard = (m) => pages.membership(m, { days: 30, stripeMode: 'test' }).split('Stripe events in')[1];
  assert.ok(!/could not load/.test(stripeCard(all)));
  assert.match(stripeCard({ ...all, stripeStuck: null }), /could not load/);
  const jobs = { alerts: [], connections: [], database: 1, backup: {}, jobs: { queued: 0, running: 0, succeeded: 0, dead: 0 }, failedJobs: [] };
  const healthPage = (m) => pages.health(m, { services: {}, uptimeSeconds: 5, memoryBytes: 1 });
  assert.ok(!/could not load/.test(healthPage(jobs)));
  assert.match(healthPage({ ...jobs, failedJobs: null }), /could not load/);
  assert.ok(!html.includes('Nothing needs you right now'));
  assert.ok(!/stat-val">0</.test(html));
  assert.ok(!/NaN|undefined/.test(html));
});

test('set up in first week counts only trials that have had their full week', async () => {
  const db = fakeDb((sql) => [/set_up/.test(sql) ? { trials: 8, set_up: 3 } : { n: 0 }]);
  assert.deepEqual((await metrics.membership(30, db)).firstWeek, { trials: 8, set_up: 3 });
  const sql = db.sent.find((s) => /set_up/.test(s));
  assert.match(sql, /WHERE t\.started_at <= NOW\(\) - INTERVAL '7 days'/);
  assert.match(sql, /FILTER \(WHERE \(EXISTS \([^)]*\)(?: OR EXISTS \([^)]*\)){4}\)\s+AND EXISTS \(SELECT 1 FROM budgets [^)]*\)\)/);
  for (const table of ['cash_accounts', 'investments', 'properties', 'debts', 'super_accounts', 'budgets']) {
    assert.match(sql, new RegExp(`FROM ${table} x WHERE x\\.user_id = t\\.user_id AND x\\.created_at < t\\.started_at \\+ INTERVAL '7 days'`), table);
  }
});

test('the first week tile shows a share, None yet, or that it failed', () => {
  const tile = (firstWeek) => pages.membership({ plans: null, trials: [], ending: [], stripeEvents: [], stripeStuck: 0, referrals: null, firstWeek }, { days: 30, stripeMode: 'test' })
    .split('Set up in first week')[1].split('Referrals')[0];
  assert.match(tile({ trials: 8, set_up: 3 }), /38%[\s\S]*3 of 8 trials/);
  assert.match(tile({ trials: 8, set_up: 0 }), /0%[\s\S]*0 of 8 trials/);
  assert.match(tile({ trials: 0, set_up: 0 }), /None yet/);
  assert.match(tile(null), /Could not load/);
});

test('charts draw one column per day on a whole-number scale, with a table', () => {
  const rows = [{ day: '2026-12-20', n: 0 }, { day: '2026-12-21', n: 3 }];
  const html = ui.dayChart(rows, [{ key: 'n', name: 'New members', tone: 'c1' }], 'New members per day');
  assert.equal(html.match(/class="col"/g).length, 2);
  assert.match(html, /Show as table/);
  assert.match(html, /21 Dec/);
  for (const max of [0, 1, 3, 4, 7, 10, 26, 99, 140, 2500]) {
    const ticks = ui.axis(max);
    assert.ok(ticks.every(Number.isInteger) && ticks[0] === 0 && ticks.at(-1) >= max && ticks.length <= 6, `${max}: ${ticks}`);
  }
});

test('Stripe mode comes from the key prefix', (t) => {
  const before = process.env.STRIPE_SECRET_KEY;
  t.after(() => { if (before === undefined) delete process.env.STRIPE_SECRET_KEY; else process.env.STRIPE_SECRET_KEY = before; });
  const { stripeMode } = require('../lib/integration-status');
  for (const [prefix, mode] of [['', 'off'], ['sk_test_', 'test'], ['sk_live_', 'live'], ['rk_live_', 'live']]) {
    process.env.STRIPE_SECRET_KEY = prefix && `${prefix}placeholder`;
    assert.equal(stripeMode(), mode);
  }
});

test('every admin page asks for the password first', () => {
  const source = fs.readFileSync(path.join(__dirname, '../routes/admin.js'), 'utf8');
  assert.match(source, /const page = \(path, build\) => router\.get\(path, requireAdmin,/);
  const direct = [...source.matchAll(/^router\.(get|post)\('([^']+)',(.*)$/gm)].filter((m) => !m[3].includes('requireAdmin')).map((m) => m[2]);
  assert.deepEqual(direct.sort(), ['/admin/login', '/admin/logout']);
  for (const [href] of ui.NAV) assert.ok(source.includes(`page('${href}'`), href);
});

test('the style and script addresses change with the file content', () => {
  const html = ui.shell({ title: 'Overview', active: '/admin', body: '', nonce: 'n' });
  for (const url of ['/css/v2-admin.css', '/js/admin.js']) {
    const hash = require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(__dirname, '../public', url))).digest('hex').slice(0, 12);
    assert.ok(html.includes(`"${url}?v=${hash}"`), url);
  }
});

test.after(() => pool.end().catch(() => {}));
