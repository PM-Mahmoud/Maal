'use strict';
// Connecting, importing and disconnecting share accounts, with SnapTrade faked.
const assert = require('node:assert');
const { test, beforeEach, afterEach } = require('node:test');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');
const snaptrade = require('../services/snaptrade');
const shareAccounts = require('../lib/share-accounts');
const { createShareAccountsSync } = require('../services/share-accounts-sync');
const { createRouter } = require('../routes/share-accounts');

const ENV = { SNAPTRADE_ENABLED: 'true', SNAPTRADE_CLIENT_ID: 'client', SNAPTRADE_CONSUMER_KEY: 'test key', SNAPTRADE_TEST_EMAILS: 'tester@example.test', SNAPTRADE_BROKERS: '' };
const saved = {};
const realFetch = globalThis.fetch;
beforeEach(() => { for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; } });
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of Object.keys(ENV)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

const answer = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

test('requests are signed over the body, path and exact query, with keys in order', async () => {
  let sent;
  globalThis.fetch = async (url, options) => { sent = { url: new URL(url), options }; return answer(200, { redirectURI: 'https://app.snaptrade.com/x' }); };
  await snaptrade.startConnection({ provider_user_id: 'u', access_token: 's' }, { slug: 'STAKE', returnUrl: 'https://app.test/cb' });
  const query = sent.url.search.slice(1);
  assert.match(query, /^clientId=client&timestamp=\d{10}&userId=u&userSecret=s$/);
  const expected = `{"content":{"broker":"STAKE","connectionType":"read","customRedirect":"https://app.test/cb","immediateRedirect":true},"path":"/snapTrade/login","query":"${query}"}`;
  assert.equal(sent.options.headers.Signature, crypto.createHmac('sha256', 'test%20key').update(expected).digest('base64'));
});

test('errors hold no account details, and our own key being refused is not taken for the member leaving', async () => {
  globalThis.fetch = async () => answer(401, { detail: 'secret detail' });
  await assert.rejects(snaptrade.listAccounts({ provider_user_id: 'u', access_token: 's' }), (error) => {
    assert.doesNotMatch(`${error.status || ''} ${error.message}`, /reauthor|revoked|401|secret detail/i);
    return true;
  });
});

test('the sign-in page has to be SnapTrade’s', async () => {
  for (const redirectURI of ['https://snaptrade.com.evil.test/', 'http://app.snaptrade.com/', 'javascript:alert(1)', undefined]) {
    globalThis.fetch = async () => answer(200, { redirectURI });
    await assert.rejects(snaptrade.startConnection({}, { slug: 'S', returnUrl: 'x' }), /unexpected address/);
  }
});

test('deleting someone SnapTrade no longer knows counts as done; any other failure does not', async () => {
  globalThis.fetch = async () => answer(404, {});
  assert.equal(await snaptrade.revokeConsent({ provider_user_id: 'u' }), 1);
  globalThis.fetch = async () => answer(500, {});
  await assert.rejects(snaptrade.revokeConsent({ provider_user_id: 'u' }));
});

const LIST = ['Stake UK', 'Stake Australia', 'Kraken', 'CommSec', 'AJ Bell', 'Trading212 Practice', 'SnapTrade Sandbox', 'Alpaca Paper'].map((name) => ({ name, slug: name.toUpperCase().replace(/ /g, '-') }));

test('everything SnapTrade can connect is offered: Australian brokers first, CommSec with a warning, no practice money', () => {
  const offered = shareAccounts.offeredBrokers(LIST);
  assert.deepEqual(offered.map((b) => [b.id, b.slug]), [
    ['commsec', 'COMMSEC'], ['stake', 'STAKE-AUSTRALIA'], ['slug:AJ-BELL', 'AJ-BELL'], ['slug:KRAKEN', 'KRAKEN'], ['slug:STAKE-UK', 'STAKE-UK'],
  ], 'Interactive Brokers is not in the list today, so it is not offered');
  assert.deepEqual(offered.filter((b) => b.caution).map((b) => b.id), ['commsec']);
  const more = shareAccounts.offeredBrokers([...LIST, { name: 'CommSec International', slug: 'CI' }, { name: 'Commonwealth Securities', slug: 'CS' }]);
  assert.deepEqual(more.filter((b) => b.caution).map((b) => b.slug), ['COMMSEC', 'CS', 'CI'], 'every CommSec entry warns');
  assert.equal(shareAccounts.brokerNamed('Stake UK'), null);
  assert.deepEqual(shareAccounts.offeredBrokers(null).map((b) => b.id), ['commsec', 'stake', 'interactive-brokers'], 'when SnapTrade cannot be asked');
  process.env.SNAPTRADE_BROKERS = 'sandbox, nope, stake, stake';
  assert.deepEqual(shareAccounts.offeredBrokers(LIST).map((b) => b.id), ['sandbox', 'stake']);
  // SnapTrade's guide calls its practice broker plain 'Sandbox'. It shows only when named, also beside `all`.
  const practice = [...LIST.filter((b) => b.name !== 'SnapTrade Sandbox'), { name: 'Sandbox', slug: 'SANDBOX' }];
  process.env.SNAPTRADE_BROKERS = 'stake,all,sandbox';
  assert.equal(shareAccounts.offeredBrokers(practice).find((b) => b.id === 'sandbox')?.slug, 'SANDBOX');
  process.env.SNAPTRADE_BROKERS = 'stake,all';
  assert.ok(!shareAccounts.offeredBrokers(practice).some((b) => b.slug === 'SANDBOX'));
  process.env.SNAPTRADE_ENABLED = 'TRUE';
  assert.equal(shareAccounts.isEnabled(), false);
});

test('a stopped broker is found again by its short code, not by a name it shares', () => {
  const offered = shareAccounts.offeredBrokers([{ name: 'IBKR', slug: 'IBKR' }, { name: 'IBKR Flex', slug: 'FLEX' }]);
  const again = (broker, list = offered) => shareAccounts.findOffered(offered, shareAccounts.reconnectId(list, broker))?.slug;
  assert.equal(again({ name: 'Interactive Brokers', slug: 'FLEX' }), 'FLEX');
  assert.equal(again({ name: 'Interactive Brokers', slug: 'IBKR' }), 'IBKR');
  assert.equal(again({ name: 'Interactive Brokers', slug: 'FLEX' }, shareAccounts.offeredBrokers(null)), 'FLEX', 'also when the list could not be read');
  assert.equal(again({ name: 'Interactive Brokers' }), 'IBKR');
});

test('the broker list outlives an outage, and SnapTrade is asked once a minute at most', async () => {
  let asked = 0;
  let up = false;
  globalThis.fetch = async () => { asked += 1; return up ? answer(200, [{ slug: 'KRAKEN', name: 'Kraken' }, { slug: 'OFF', name: 'Off', enabled: false }]) : answer(500, {}); };
  const [hour, minute, t] = [3600e3, 60e3, 1e12];
  await Promise.all([1, 2].map(() => assert.rejects(snaptrade.listBrokers(t))));
  await assert.rejects(snaptrade.listBrokers(t + minute - 1));
  assert.equal(asked, 1);
  up = true;
  assert.deepEqual(await snaptrade.listBrokers(t + minute), [{ slug: 'KRAKEN', name: 'Kraken' }]);
  up = false;
  for (const late of [0, 1]) assert.equal((await snaptrade.listBrokers(t + minute + hour + late)).length, 1);
  assert.equal(asked, 3);
});

// ── Import ────────────────────────────────────────────────────────────────
const NOW = Date.parse('2027-01-02T00:00:00Z');
const link = (extra = {}) => ({ id: 'l1', brokerage: { name: 'Stake Australia', slug: 'STAKE' }, disabled: false, created_date: '2027-01-01T23:59:00Z', ...extra });
const account = (extra = {}) => ({ kind: 'investment', id: 'a1', connection_id: 'l1', sync_status: { positions: 'T', balances: 'T' }, ...extra });
function syncWith({ links = [link()], accounts = [account()], getRates = async () => ({ AUD: 1 }), listPositions } = {}) {
  const log = { saved: [], details: [], waits: 0 };
  const sync = createShareAccountsSync({
    adapter: {
      listConnections: async () => links, listAccounts: async () => accounts, listCash: async () => [{ currency: 'AUD', amount: 50 }],
      listPositions: listPositions || (async () => [{ instrument: { kind: 'etf', id: 'i', symbol: 'VAS.AX', raw_symbol: 'VAS', exchange: 'XASX' }, units: '2', price: '100', cost_basis: '90', currency: 'AUD' }]),
    },
    store: { replaceHoldings: async (...args) => { log.saved.push(args); return { kept: 0 }; } },
    connectionStore: { getConnection: async () => ({ id: 5, provider_user_id: 'u', access_token: 's' }) },
    healthStore: { mergeDetails: async (_u, _p, details) => { log.details.push(details); } },
    getRates, now: () => NOW, wait: async () => { log.waits += 1; },
  });
  return { sync, log };
}

test('an import saves every account in one step, for the connection it started with', async () => {
  const { sync, log } = syncWith();
  assert.deepEqual(await sync(7), { accounts: 1, holdings: 1, left_out: 0 });
  const [[userId, { holdings, cash }, options]] = log.saved;
  assert.deepEqual([userId, holdings[0].value, holdings[0].account_name, cash[0].balance, options], [7, 200, 'Stake', 50, { connectionId: 5 }]);
  assert.deepEqual(log.details[0], { brokers: [{ name: 'Stake', slug: 'STAKE', accounts: 1, stopped: false }], left_out: 0, other_accounts: 0 });
});

test('a bank with no investments is connected at once, and its other accounts are counted, not read', async () => {
  const { sync, log } = syncWith({ accounts: [account({ kind: 'deposit' }), account({ id: 'a2', kind: 'line_of_credit' })] });
  await sync(7);
  assert.deepEqual([log.waits, log.saved[0][1].holdings.length, log.details[0].other_accounts], [0, 0, 2]);
});

test('nothing is saved while SnapTrade is still reading, or when part of it fails', async () => {
  const unread = syncWith({ accounts: [account({ sync_status: { positions: null, balances: null } })] });
  await assert.rejects(unread.sync(7), /still reading/);
  assert.equal(unread.log.waits, 3);
  const noRates = syncWith({ getRates: async () => { throw new Error('Exchange rates are unavailable'); } });
  await assert.rejects(noRates.sync(7), /rates/);
  const busy = syncWith({ listPositions: async () => { throw new Error('snaptrade 503 on positions'); } });
  await assert.rejects(busy.sync(7), /503/);
  for (const { log } of [unread, noRates, busy]) assert.equal(log.saved.length, 0);
});

test('an account whose broker never says when it was read is still read, once it is no longer new', async () => {
  const { sync, log } = syncWith({ links: [link({ created_date: '2026-12-01T00:00:00Z' })], accounts: [account({ sync_status: {} })] });
  assert.equal((await sync(7)).holdings, 1);
  assert.equal(log.waits, 0);
});

test('an old connection with nothing to read does not hold up the rest', async () => {
  const { sync, log } = syncWith({ links: [link(), link({ id: 'l2', disabled: true, created_date: '2026-01-01T00:00:00Z' })] });
  await sync(7);
  assert.deepEqual(log.details[0].brokers.map((b) => b.stopped), [false, true]);
});

// ── Routes ────────────────────────────────────────────────────────────────
async function harness({ email = 'tester@example.test', existing = null, links = [], leftover = null, revoke = async () => 1, last = null, health = null, session = { userId: 7 }, adapter = {} } = {}) {
  const calls = [];
  let connection = existing;
  const router = createRouter({
    adapter: {
      isConfigured: () => true, listBrokers: async () => [{ slug: 'STAKE', name: 'Stake Australia' }, { slug: 'KRAKEN', name: 'Kraken' }],
      registerUser: async (id) => { calls.push(['register', id]); return 'their-secret'; },
      listConnections: async () => links,
      startConnection: async (_c, options) => { calls.push(['start', options]); return 'https://app.snaptrade.com/portal'; },
      revokeConsent: async (user) => { calls.push(['revoke', user.provider_user_id]); return revoke(); },
      ...adapter,
    },
    store: {
      withMemberLock: async (_u, work) => work(), getLastImport: async () => last, listDuplicates: async (u) => { calls.push(['duplicates', u]); return []; },
      removeConnection: async (u) => { calls.push(['remove', u]); connection = null; },
    },
    connectionStore: {
      getConnection: async () => connection, getConnectionMetadata: async () => connection, getProviderUserId: async () => connection?.provider_user_id || leftover,
      saveProviderUserId: async (_u, _p, id) => { calls.push(['save', id]); },
      upsertConnection: async (_u, _p, tokens) => { calls.push(['upsert', tokens]); connection = tokens; },
      recordEvent: async (_u, _p, type) => { calls.push(['event', type]); },
    },
    userStore: { findUserById: async (id) => ({ id, email }) },
    imports: { enqueueImportRun: async (u, o) => { calls.push(['enqueue', u, o.jobType]); return { run: {} }; } },
    healthStore: { getHealth: async () => health, upsertHealth: async () => {} },
    tokenProtection: { isConfigured: () => true }, wakeImports: () => {}, recordSecurityEvent: (_req, type) => { calls.push(['security', type]); },
  });
  const app = express();
  app.use((req, _res, next) => { req.session = session; next(); });
  app.use(router);
  const server = await new Promise((resolve) => { const s = http.createServer(app).listen(0, () => resolve(s)); });
  const get = (path, options) => realFetch(`http://127.0.0.1:${server.address().port}${path}`, { redirect: 'manual', ...options });
  return { get, calls, session, names: () => calls.map((c) => c[0]), close: () => server.close() };
}

test('connecting registers a random id, saved before SnapTrade is asked, then leaves for one broker read-only', async () => {
  const h = await harness();
  const res = await h.get('/share-accounts/connect?broker=stake');
  assert.equal(res.headers.get('location'), 'https://app.snaptrade.com/portal');
  assert.deepEqual(h.names(), ['save', 'register', 'upsert', 'start']);
  assert.match(h.calls[0][1], /^[0-9a-f-]{36}$/);
  assert.equal(h.calls[2][1].access_token, 'their-secret');
  assert.equal(h.calls[3][1].slug, 'STAKE');

  const { state } = h.session.shareAccounts;
  const back = await h.get(`/share-accounts/callback/${state}?status=SUCCESS&connection_id=x`);
  assert.equal(back.headers.get('location'), '/app/accounts/connect?shares=connected');
  assert.deepEqual(h.calls.find((c) => c[0] === 'enqueue'), ['enqueue', 7, 'snaptrade_import']);
  // From a second tab, or too late: still looks for the new connection, but isn't recorded as a new one.
  assert.equal((await h.get('/share-accounts/callback/wrong?status=SUCCESS')).headers.get('location'), '/app/accounts/connect?shares=connected');
  assert.equal(h.names().filter((n) => n === 'enqueue').length, 2);
  assert.equal(h.names().filter((n) => n === 'security').length, 1);
  assert.equal((await h.get('/share-accounts/callback/x?status=ERROR')).headers.get('location'), '/app/accounts/connect?shares=error');
  h.close();
  const nobody = await harness();
  assert.equal((await nobody.get('/share-accounts/callback/x?status=SUCCESS')).headers.get('location'), '/app/accounts/connect?shares=error');
  nobody.close();
});

test('leaving SnapTrade without finishing is not shown as a failure', async () => {
  const h = await harness();
  // Its page sends people back with no status; its guide says ABANDONED. Both mean they left.
  for (const query of ['', '?status=ABANDONED']) {
    assert.equal((await h.get(`/share-accounts/callback/x${query}`)).headers.get('location'), '/app/accounts/connect?shares=cancelled');
  }
  assert.equal(h.names().includes('enqueue'), false);
  h.close();
});

test('a half-made SnapTrade user is deleted before a new one is made', async () => {
  const h = await harness({ leftover: 'old-id' });
  await h.get('/share-accounts/connect?broker=stake');
  assert.deepEqual(h.calls.slice(0, 2).map((c) => c[0]), ['revoke', 'save']);
  assert.equal(h.calls[0][1], 'old-id');
  h.close();
});

test('a broker that stopped is mended, and there is a limit on new ones', async () => {
  const existing = { provider_user_id: 'u', access_token: 's' };
  const live = Array.from({ length: 8 }, (_, i) => ({ id: `l${i}`, disabled: false, brokerage: { slug: 'X' } }));
  const full = await harness({ existing, links: live });
  assert.equal((await full.get('/share-accounts/connect?broker=stake')).headers.get('location'), '/app/accounts/connect?shares=limit');
  full.close();
  const h = await harness({ existing, links: [...live, { id: 'broken', disabled: true, brokerage: { slug: 'STAKE' } }] });
  await h.get('/share-accounts/connect?broker=stake');
  assert.equal(h.calls.at(-1)[1].reconnect, 'broken');
  h.close();
});

test('closed to everyone else: other brokers, other members, other sites, signed out, switched off', async () => {
  const h = await harness();
  const warned = await harness({ adapter: { listBrokers: async () => [{ slug: 'COMMSEC', name: 'CommSec' }] } });
  assert.equal((await warned.get('/share-accounts/connect?broker=commsec')).headers.get('location'), '/app/accounts/connect?shares=unavailable', 'not without reading the warning');
  assert.equal(warned.calls.length, 0);
  await warned.get('/share-accounts/connect?broker=commsec&understood=1');
  assert.ok(warned.calls.length > 0);
  warned.close();
  for (const broker of ['commsec', 'nope', '']) assert.equal((await h.get(`/share-accounts/connect?broker=${broker}`)).headers.get('location'), '/app/accounts/connect?shares=unavailable');
  assert.equal((await h.get('/share-accounts/connect?broker=stake', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  process.env.SNAPTRADE_ENABLED = '';
  assert.equal((await h.get('/share-accounts/connect?broker=stake')).status, 404);
  assert.equal((await (await h.get('/api/v1/share-accounts')).json()).available, false);
  h.close();
  process.env.SNAPTRADE_ENABLED = 'true';
  const down = await harness({ adapter: { listBrokers: async () => { throw new Error('down'); } } });
  assert.equal((await (await down.get('/api/v1/share-accounts')).json()).brokers.length, 3, 'the page still opens when SnapTrade is down');
  assert.equal((await down.get('/share-accounts/connect?broker=stake')).headers.get('location'), '/app/accounts/connect?shares=error');
  down.close();
  const stranger = await harness({ email: 'someone@example.test' });
  assert.equal((await stranger.get('/share-accounts/connect?broker=stake')).status, 403);
  assert.deepEqual(await (await stranger.get('/api/v1/share-accounts')).json(), { available: false, brokers: [], connection: null, duplicates: [] });
  stranger.close();
  const out = await harness({ session: {} });
  assert.equal((await out.get('/api/v1/share-accounts')).status, 401);
  assert.equal((await out.get('/api/v1/share-accounts/disconnect', { method: 'POST' })).status, 401);
  out.close();
});

test('the overview says what is connected, and nothing for someone who never finished', async () => {
  const existing = { provider_user_id: 'u' };
  const state = async (options) => { const h = await harness({ existing, ...options }); const json = await (await h.get('/api/v1/share-accounts')).json(); h.close(); return json.connection; };
  assert.equal(await state({ health: { status: 'unknown', details: { brokers: [] } } }), null);
  assert.equal((await state({ last: { status: 'queued' }, health: { status: 'unknown' } })).state, 'importing');
  assert.equal((await state({ last: { status: 'dead' }, health: { status: 'degraded' } })).state, 'delayed');
  const done = await state({ last: { status: 'succeeded' }, health: { status: 'healthy', details: { left_out: 1, brokers: [{ name: 'Stake', accounts: 2, stopped: true }] } } });
  assert.deepEqual([done.state, done.left_out, done.brokers], ['connected', 1, [{ id: 'stake', name: 'Stake', accounts: 2, stopped: true }]]);
});

test('disconnecting deletes at SnapTrade first, and keeps ours when that fails', async () => {
  const existing = { provider_user_id: 'u' };
  process.env.SNAPTRADE_ENABLED = '';
  const h = await harness({ existing });
  assert.equal((await h.get('/api/v1/share-accounts/disconnect', { method: 'POST' })).status, 200);
  assert.deepEqual(h.names(), ['revoke', 'remove', 'event', 'security']);
  h.close();
  const failing = await harness({ existing, revoke: async () => { throw new Error('down'); } });
  assert.equal((await failing.get('/api/v1/share-accounts/disconnect', { method: 'POST' })).status, 502);
  assert.deepEqual(failing.names(), ['revoke']);
  failing.close();
});

test('the shared bank plumbing knows about share accounts', async () => {
  const { importHandlers } = require('../services/bankfeed-import-job');
  assert.equal(typeof importHandlers.snaptrade_import, 'function');
  const runner = require('../services/import-runner');
  const off = { DEFINITIONS: {}, isEnabled: () => false };
  assert.equal(runner.start({ env: { NODE_ENV: 'production' }, build: () => ({ start() {}, stop() {} }), registry: off }), true);
  runner.stop();
  // Resetting or deleting an account deletes the member at SnapTrade too.
  globalThis.fetch = async (url) => { assert.match(url, /\/snapTrade\/deleteUser\?/); return answer(200, {}); };
  const removed = [];
  await require('../services/bankfeed-consents').revokeAllConsents(7, {
    connectionStore: { listProviderUsers: async () => [{ provider: 'snaptrade', provider_user_id: 'u' }], deleteConnection: async (_u, p) => { removed.push(p); }, forgetProviderUser: async (_u, p) => { removed.push(`${p} id`); } },
  });
  assert.deepEqual(removed, ['snaptrade', 'snaptrade id']);
  // The daily sweep queues an import without asking for a refresh.
  const queued = [];
  await require('../services/bankfeed-refresh-scheduler').sweep({
    definitions: shareAccounts.DEFINITIONS, adapterFor: shareAccounts.adapterFor, isEnabled: shareAccounts.isEnabled, testEmails: shareAccounts.testEmails, asksForRefresh: false,
    connectionStore: { listDueForRefresh: async (p, emails) => { assert.deepEqual([p, emails], ['snaptrade', ['tester@example.test']]); return [{ user_id: 7 }]; } },
    imports: { enqueueImportRun: async (u, o) => { queued.push([u, o.provider, o.jobType]); } }, wakeImports: () => {},
  });
  assert.deepEqual(queued, [[7, 'snaptrade', 'snaptrade_import']]);
});
