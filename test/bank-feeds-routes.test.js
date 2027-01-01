'use strict';

const assert = require('assert');
const http = require('http');
const express = require('express');

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (error) { console.error(`  ✗ ${name}\n    ${error.message}`); failed++; }
}

function fakeAdapter(extra = {}) {
  return {
    manifest: { id: 'x' },
    isConfigured: () => true,
    getAuthorizationUrl: async ({ state }) => `https://hosted.test/consent?state=${state}`,
    exchangeAuthorizationCode: async () => ({ access_token: 'a', refresh_token: 'r' }),
    listBanks: async () => [], revokeConsent: async () => 0,
    ...extra,
  };
}

async function harness({ session = { userId: 7 }, userEmail = 'tester@example.test', flags = ['bankfeed-a'], adapter = fakeAdapter(), allow = ['tester@example.test'], owner = 7, connected = true, run = { id: 'run1' }, health = { status: 'healthy' }, lastStatus = 'succeeded', iphone = null, appLimiter = (_req, _res, next) => next() } = {}) {
  const queries = [];
  const events = [];
  const deps = {
    connectionStore: {
      upsertConnection: async (u, p, t) => { queries.push(['upsert', u, p]); return t; },
      getConnectionMetadata: async (u, p) => { queries.push(['meta', u, p]); return !connected ? null : { connected_at: '2026-01-01T00:00:00Z', provider_user_id: 'eu_1' }; },
      getProviderUserId: async () => 'eu_1',
      saveProviderUserId: async (u, p, id) => { queries.push(['save', u, p, id]); },
      findUserIdByProviderUser: async (p, id) => { queries.push(['owner', p, id]); return owner; },
      isLinkedToAnotherUser: async (u, p, id) => { queries.push(['linked', u, p, id]); return false; },
      recordEvent: async (u, p, type) => { events.push([u, p, type]); },
    },
    userStore: { findUserById: async (id) => { queries.push(['user', id]); return { id, email: userEmail }; } },
    importRuns: { enqueueImportRun: async (u, o) => { queries.push(['enqueue', u, o.provider, o.jobType]); return { run: { request_key: o.requestKey, ...run } }; } },
    healthStore: { getHealth: async (u, p) => { queries.push(['health', u, p]); return health; }, upsertHealth: async (u, p) => { queries.push(['upsertHealth', u, p]); } },
    tokenProtection: { ...require('../services/provider-token-crypto'), isConfigured: () => true },
    adapterFor: () => adapter,
    storeFor: (p) => ({ removeConnection: async (u) => { queries.push(['delete', u, p]); }, listBanks: async (u) => { queries.push(['banks', u, p]); return [{ name: 'NAB', accounts: 2 }]; }, getLastImport: async (u) => { queries.push(['lastImport', u, p]); return { status: lastStatus, summary: { accounts: 2, transactions: 30 }, completed_at: 'T' }; } }),
    wakeImports: () => { queries.push(['wake']); },
    appLimiter,
    isEnabled: (p) => flags.includes(p),
    isAllowlisted: (email) => allow.includes(email),
  };
  const app = express();
  app.use((req, _res, next) => { req.session = session; if (iphone) req.appSignIn = { id: iphone }; next(); });
  // As in server.js: the webhook gets its raw body.
  const json = express.json();
  app.use((req, res, next) => (req.path.endsWith('/webhook') ? next() : json(req, res, next)));
  app.use(require('../routes/bank-feeds').createRouter(deps));
  const server = await new Promise((resolve) => { const s = http.createServer(app).listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (path, options = {}) => fetch(base + path, { redirect: 'manual', ...options });
  return { get, queries, events, session, close: () => server.close() };
}

(async () => {
  await test('unknown provider is 404 on every route', async () => {
    const h = await harness();
    for (const [method, path] of [['GET', '/bank-feeds/nope/connect'], ['GET', '/bank-feeds/nope/callback'], ['GET', '/api/v1/bank-feeds/nope/status'], ['POST', '/api/v1/bank-feeds/nope/disconnect']]) {
      assert.equal((await h.get(path, { method })).status, 404, path);
    }
    h.close();
  });

  await test('flag off -> 404 for connect and callback, and nothing is queried', async () => {
    const h = await harness({ flags: [] });
    assert.equal((await h.get('/bank-feeds/bankfeed-a/connect')).status, 404);
    assert.equal((await h.get('/bank-feeds/bankfeed-a/callback?state=x')).status, 404);
    assert.equal(h.queries.length, 0);
    h.close();
  });

  await test('non-allow-listed account -> 403', async () => {
    const h = await harness({ userEmail: 'other@example.test' });
    assert.equal((await h.get('/bank-feeds/bankfeed-a/connect')).status, 403);
    assert.equal((await h.get('/api/v1/bank-feeds/bankfeed-a/status')).status, 403);
    h.close();
  });

  await test('no session: pages redirect to login, API gives 401', async () => {
    const h = await harness({ session: {} });
    const page = await h.get('/bank-feeds/bankfeed-a/connect');
    assert.equal(page.status, 302);
    assert.equal(page.headers.get('location'), '/login');
    assert.equal((await h.get('/api/v1/bank-feeds/bankfeed-a/status')).status, 401);
    assert.equal((await h.get('/api/v1/bank-feeds/bankfeed-a/disconnect', { method: 'POST' })).status, 401);
    h.close();
  });

  await test('connect redirects to hosted consent and binds state to the session', async () => {
    const h = await harness();
    const res = await h.get('/bank-feeds/bankfeed-a/connect');
    assert.equal(res.status, 302);
    const state = h.session.bankfeed.state;
    assert.ok(state.length >= 32);
    assert.equal(res.headers.get('location'), `https://hosted.test/consent?state=${state}`);
    assert.equal(h.session.bankfeed.provider, 'bankfeed-a');
    h.close();
  });

  await test('callback rejects malformed, missing, mismatched, wrong-provider and expired state', async () => {
    for (const [pending, query] of [
      [{ provider: 'bankfeed-a', state: 'good', at: Date.now() }, 'state=bad&code=c'],
      [{ provider: 'bankfeed-a', state: 'good', at: Date.now() }, 'state%5B%5D=good&code=c'],
      [{ provider: 'bankfeed-a', state: 'good', at: Date.now() }, 'state%5Bvalue%5D=good&code=c'],
      [{ provider: 'bankfeed-a', state: 'good', at: Date.now() }, 'code=c'],
      [undefined, 'state=good&code=c'],
      [{ provider: 'other-feed', state: 'good', at: Date.now() }, 'state=good&code=c'],
      [{ provider: 'bankfeed-a', state: 'good', at: Date.now() - 3_600_000 }, 'state=good&code=c'],
    ]) {
      let exchanged = false;
      const adapter = fakeAdapter({ exchangeAuthorizationCode: async () => { exchanged = true; } });
      const h = await harness({ session: { userId: 7, bankfeed: pending }, adapter });
      try {
        const res = await h.get(`/bank-feeds/bankfeed-a/callback?${query}`);
        assert.match(res.headers.get('location'), /bankfeed=invalid_state/);
        assert.equal(exchanged, false, 'invalid state must not reach the adapter');
        assert.ok(!h.queries.some((q) => q[0] === 'upsert' || q[0] === 'enqueue'));
        assert.equal(h.session.bankfeed, undefined, 'state is single use');
      } finally {
        h.close();
      }
    }
  });

  await test('callback with valid state stores the connection and enqueues an import for this user only', async () => {
    const h = await harness({ session: { userId: 7, bankfeed: { provider: 'bankfeed-a', state: 'good', at: Date.now() } } });
    const res = await h.get('/bank-feeds/bankfeed-a/callback?state=good&code=c');
    assert.match(res.headers.get('location'), /bankfeed=connected/);
    assert.deepStrictEqual(h.queries.filter((q) => ['upsert', 'enqueue'].includes(q[0])), [['upsert', 7, 'bankfeed-a'], ['enqueue', 7, 'bankfeed-a', 'bankfeed_a_import']]);
    assert.deepStrictEqual(h.events.map((e) => e[2]), ['connected', 'sync_started']);
    assert.ok(h.queries.some((q) => q[0] === 'wake'), 'the import runner is told');
    h.close();
  });

  // ─── From the iPhone app ───────────────────────────────────────────────────
  process.env.SESSION_SECRET ||= 'test-only';
  const APP = '/api/v1/bank-feeds/bankfeed-a';
  const post = (h, path, body) => h.get(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const appAdapter = (extra = {}) => {
    const seen = {};
    return Object.assign(fakeAdapter({
      callbackRequiresCode: false,
      startConsent: async (args) => { seen.start = args; return { url: 'https://hosted.test/consent', endUserId: 'eu_1', knownConsents: ['old'] }; },
      exchangeAuthorizationCode: async (args) => { seen.exchange = args; return { access_token: 'a' }; },
      ...extra,
    }), { seen });
  };

  await test('app: connect, back to the app, finish', async () => {
    const adapter = appAdapter();
    const h = await harness({ adapter, iphone: '3' });
    const { url, ticket } = await (await post(h, `${APP}/app-connect`, { renew: 'NAB' })).json();
    assert.equal(url, 'https://hosted.test/consent');
    const { state, cancelUri, redirectUri, renewBank } = adapter.seen.start;
    assert.equal(renewBank, 'NAB');
    assert.ok(!ticket.includes('eu_1') && !Buffer.from(ticket.split('.')[3], 'base64url').includes('eu_1'), 'the ticket can’t be read');
    assert.ok(!h.queries.some((q) => ['upsert', 'enqueue'].includes(q[0])), 'nothing is connected yet');

    // The browser sheet is signed in to nothing.
    const browser = await harness({ adapter, session: {} });
    const back = await browser.get(`${new URL(redirectUri).pathname}?state=${state}`);
    assert.equal(back.status, 303);
    assert.equal(back.headers.get('location'), `com.hellomaal.app:/bank?state=${state}&outcome=returned`);
    const cancelled = await browser.get(new URL(cancelUri).pathname + new URL(cancelUri).search);
    assert.equal(cancelled.headers.get('location'), `com.hellomaal.app:/bank?state=${state}&outcome=cancelled`);
    assert.equal(browser.queries.length, 0, 'the browser half reads and saves nothing');
    browser.close();

    assert.deepStrictEqual(await (await post(h, `${APP}/app-finish`, { ticket, state })).json(), { ok: true, connected: true });
    assert.deepStrictEqual(adapter.seen.exchange.knownConsents, ['old']);
    assert.deepStrictEqual(h.queries.filter((q) => ['upsert', 'enqueue'].includes(q[0])), [['upsert', 7, 'bankfeed-a'], ['enqueue', 7, 'bankfeed-a', 'bankfeed_a_import']]);
    assert.equal(h.session.bankfeed, undefined);
    h.close();
  });

  await test('app: a ticket works only with its state, for its member, iPhone and provider, for 15 minutes', async () => {
    const adapter = appAdapter();
    const h = await harness({ adapter, iphone: '3' });
    const { ticket } = await (await post(h, `${APP}/app-connect`)).json();
    const { state } = adapter.seen.start;
    const crypt = require('../services/provider-token-crypto');
    const changed = (over) => crypt.encryptToken(JSON.stringify({ ...JSON.parse(crypt.decryptToken(ticket)), ...over }));
    for (const body of [{}, { ticket }, { state }, { ticket, state: 'app.x' }, { ticket: `${ticket}x`, state }, { ticket: [ticket], state }, { ticket: 'v1.a.b.c', state }, { ticket: crypt.encryptToken('a provider token'), state },
      { ticket: changed({ kind: 'other' }), state }, { ticket: changed({ provider: 'other-feed' }), state }, { ticket: changed({ at: Date.now() - 16 * 60 * 1000 }), state }]) {
      const res = await post(h, `${APP}/app-finish`, body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal((await res.json()).code, 'invalid_state');
    }
    for (const other of [{ iphone: '4' }, { iphone: '3', session: { userId: 8 } }]) {
      const o = await harness({ adapter, ...other });
      assert.equal((await post(o, `${APP}/app-finish`, { ticket, state })).status, 400);
      o.close();
    }
    assert.equal(adapter.seen.exchange, undefined, 'the provider is never asked');
    h.close();
  });

  await test('app: closed to website sessions, other members and when the bank feed is off', async () => {
    for (const [options, status] of [[{}, 404], [{ iphone: '3', session: {} }, 401], [{ iphone: '3', userEmail: 'other@example.test' }, 403], [{ iphone: '3', flags: [] }, 404]]) {
      const h = await harness({ adapter: appAdapter(), ...options });
      for (const path of ['app-connect', 'app-finish']) assert.equal((await post(h, `${APP}/${path}`)).status, status, path);
      h.close();
    }
  });

  await test('app: a member can only try so often', async () => {
    const h = await harness({ adapter: appAdapter(), iphone: '3', appLimiter: null });
    const statuses = [];
    for (let i = 0; i < 31; i += 1) statuses.push((await post(h, `${APP}/${i % 2 ? 'app-connect' : 'app-finish'}`)).status);
    assert.ok(!statuses.slice(0, 30).includes(429));
    assert.equal(statuses[30], 429);
    h.close();
  });

  await test('app: nothing shared yet, and a provider fault, are told apart', async () => {
    for (const [error, status, code] of [[Object.assign(new Error('x'), { code: 'no_active_consent' }), 409, 'no_consent'], [new Error('down'), 502, 'error']]) {
      const adapter = appAdapter({ exchangeAuthorizationCode: async () => { throw error; } });
      const h = await harness({ adapter, iphone: '3' });
      const { ticket } = await (await post(h, `${APP}/app-connect`)).json();
      const res = await post(h, `${APP}/app-finish`, { ticket, state: adapter.seen.start.state });
      assert.equal(res.status, status);
      assert.equal((await res.json()).code, code);
      assert.ok(!h.queries.some((q) => q[0] === 'upsert'));
      h.close();
    }
  });

  await test('overview says whether a member can connect a bank, without an error for those who cannot', async () => {
    const overview = async (options) => {
      const h = await harness(options);
      const res = await h.get('/api/v1/bank-feeds');
      h.close();
      return { status: res.status, body: await res.json(), queries: h.queries };
    };
    assert.equal((await overview({ session: {} })).status, 401);
    assert.deepStrictEqual((await overview({ connected: false })).body, { available: true, provider: 'bankfeed-a', connection: null });
    for (const options of [{ connected: false, flags: [] }, { connected: false, userEmail: 'other@example.test' }, { connected: false, adapter: fakeAdapter({ isConfigured: () => false }) },
      { connected: false, adapter: fakeAdapter({ revokeConsent: undefined }) }, { connected: false, adapter: fakeAdapter({ listBanks: undefined }) }]) {
      assert.deepStrictEqual((await overview(options)).body, { available: false, provider: null, connection: null });
    }
    const health = {
      status: 'healthy', last_success_at: 'S',
      details: { banks: [{ name: 'NAB', expires_at: '2027-12-01T00:00:00.000Z' }], ended: [{ name: 'ANZ', ended_at: '2026-12-01T00:00:00.000Z' }], last_import_run_id: 4 },
    };
    const live = await overview({ health });
    assert.deepStrictEqual(live.body.connection, {
      state: 'connected', connected_at: '2026-01-01T00:00:00Z', updated_at: 'S',
      banks: [{ name: 'NAB', accounts: 2, expires_at: '2027-12-01T00:00:00.000Z' }], ended: [{ name: 'ANZ', ended_at: '2026-12-01T00:00:00.000Z' }],
    });
    assert.ok(live.queries.filter((q) => q.length > 2).every((q) => q[1] === 7), 'every read is for the session user');
    // Still shown with the feed switched off, so it can be disconnected.
    const off = await overview({ health, flags: [] });
    assert.equal(off.body.available, false);
    assert.equal(off.body.connection.state, 'connected');
    const state = async (options) => (await overview(options)).body.connection.state;
    assert.equal(await state({ health: { status: 'reauthorization_required' } }), 'reconnect');
    assert.equal(await state({ health: { status: 'reauthorization_required' }, lastStatus: 'queued' }), 'importing', 'reconnected, waiting for the import');
    assert.equal(await state({ health: { status: 'degraded' } }), 'delayed');
    assert.equal(await state({ lastStatus: 'dead' }), 'delayed', 'the server stopped during the last attempt');
    assert.equal(await state({ health: null, lastStatus: 'running' }), 'importing');
  });

  await test('callback requires a code unless the adapter has no code step', async () => {
    const pending = () => ({ userId: 7, bankfeed: { provider: 'bankfeed-a', state: 'good', at: Date.now(), endUserId: 'eu' } });
    let h = await harness({ session: pending() });
    assert.match((await h.get('/bank-feeds/bankfeed-a/callback?state=good')).headers.get('location'), /missing_code/);
    h.close();
    let seen;
    h = await harness({ session: pending(), adapter: fakeAdapter({ callbackRequiresCode: false, exchangeAuthorizationCode: async (a) => { seen = a; return { access_token: 't' }; } }) });
    assert.match((await h.get('/bank-feeds/bankfeed-a/callback?state=good')).headers.get('location'), /connected/);
    assert.equal(seen.endUserId, 'eu');
    h.close();
  });

  await test('status returns booleans and counts only, scoped to the session user', async () => {
    const h = await harness();
    const body = await (await h.get('/api/v1/bank-feeds/bankfeed-a/status')).json();
    assert.deepStrictEqual(Object.keys(body).sort(), ['configured', 'connection', 'enabled', 'last_import', 'provider']);
    assert.equal(body.enabled, true);
    assert.deepStrictEqual(body.last_import, { status: 'succeeded', accounts: 2, transactions: 30, completed_at: 'T' });
    assert.ok(h.queries.filter((q) => ['meta', 'health', 'lastImport'].includes(q[0])).every((q) => q[1] === 7));
    h.close();
  });

  await test('disconnect deletes only the session user connection, even with the flag off', async () => {
    const h = await harness({ flags: [] });
    const res = await h.get('/api/v1/bank-feeds/bankfeed-a/disconnect', { method: 'POST' });
    assert.equal(res.status, 200);
    assert.deepStrictEqual(h.queries.filter((q) => q[0] === 'delete'), [['delete', 7, 'bankfeed-a']]);
    assert.deepStrictEqual(h.events, [[7, 'bankfeed-a', 'revoked']]);
    h.close();
  });

  await test('connect reuses the member\'s own provider user and checks ownership for this member', async () => {
    let args;
    const h = await harness({ adapter: fakeAdapter({ startConsent: async (a) => { args = a; await a.isLinkedToAnotherMember('eu_5'); return { url: 'https://hosted.test/c', endUserId: 'eu_1' }; } }) });
    await h.get('/bank-feeds/bankfeed-a/connect?renew=ING');
    assert.equal(args.renewBank, 'ING');
    await h.get('/bank-feeds/bankfeed-a/connect');
    assert.equal(args.renewBank, undefined);
    assert.equal(args.endUserId, 'eu_1');
    assert.deepStrictEqual(h.queries.find((q) => q[0] === 'linked'), ['linked', 7, 'bankfeed-a', 'eu_5']);
    assert.deepStrictEqual(h.queries.find((q) => q[0] === 'save'), ['save', 7, 'bankfeed-a', 'eu_1'], 'kept before the member leaves for the consent page');
    h.close();
  });

  await test('callback without an active consent stores nothing', async () => {
    const adapter = fakeAdapter({ callbackRequiresCode: false, exchangeAuthorizationCode: async () => { throw Object.assign(new Error('x'), { code: 'no_active_consent' }); } });
    const h = await harness({ adapter, session: { userId: 7, bankfeed: { provider: 'bankfeed-a', state: 'good', at: Date.now(), endUserId: 'eu_1' } } });
    assert.match((await h.get('/bank-feeds/bankfeed-a/callback?state=good')).headers.get('location'), /no_consent/);
    assert.ok(!h.queries.some((q) => ['upsert', 'enqueue'].includes(q[0])));
    h.close();
  });

  await test('disconnect withdraws the consent first and keeps the connection when that fails', async () => {
    let h;
    let deletedBefore;
    h = await harness({ adapter: fakeAdapter({ revokeConsent: async (c) => { assert.equal(c.provider_user_id, 'eu_1'); deletedBefore = h.queries.some((q) => q[0] === 'delete'); } }) });
    assert.equal((await h.get('/api/v1/bank-feeds/bankfeed-a/disconnect', { method: 'POST' })).status, 200);
    assert.equal(deletedBefore, false);
    assert.ok(h.queries.some((q) => q[0] === 'delete'));
    h.close();
    h = await harness({ adapter: fakeAdapter({ revokeConsent: async () => { throw new Error('down'); } }) });
    assert.equal((await h.get('/api/v1/bank-feeds/bankfeed-a/disconnect', { method: 'POST' })).status, 502);
    assert.ok(!h.queries.some((q) => q[0] === 'delete'));
    assert.equal(h.events.length, 0);
    h.close();
  });

  const hookAdapter = (action, extra = {}) => fakeAdapter({
    webhookSignatureHeader: 'x-sig',
    webhookConfigured: () => true,
    verifyWebhook: (raw, sig) => Buffer.isBuffer(raw) && raw.toString() === '{"a": 1}' && sig === 'good',
    parseWebhook: () => (action ? { id: 'm1', endUserId: 'eu_1', action } : null),
    hasActiveConsent: async () => false,
    ...extra,
  });
  const hook = (h, sig = 'good', provider = 'bankfeed-a') => h.get(`/bank-feeds/${provider}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sig': sig }, body: '{"a": 1}' });

  await test('webhook: refused before any lookup when off, unsupported, unconfigured, unsigned or malformed', async () => {
    for (const [options, sig, status] of [
      [{ flags: [], adapter: hookAdapter('sync') }, 'good', 404],
      [{ adapter: fakeAdapter() }, 'good', 404],
      [{ adapter: hookAdapter('sync', { webhookConfigured: () => false }) }, 'good', 503],
      [{ adapter: hookAdapter('sync') }, 'bad', 401],
      [{ adapter: hookAdapter(null) }, 'good', 400],
      [{ adapter: hookAdapter('ignore') }, 'good', 200],
    ]) {
      const h = await harness({ session: {}, ...options });
      assert.equal((await hook(h, sig)).status, status);
      assert.equal(h.queries.length, 0);
      h.close();
    }
  });

  await test('webhook: new data queues one import for the linked member, without a session', async () => {
    let h = await harness({ session: {}, adapter: hookAdapter('sync') });
    assert.equal((await hook(h)).status, 200);
    assert.deepStrictEqual(h.queries, [['owner', 'bankfeed-a', 'eu_1'], ['meta', 7, 'bankfeed-a'], ['user', 7], ['enqueue', 7, 'bankfeed-a', 'bankfeed_a_import'], ['wake']]);
    h.close();
    h = await harness({ session: {}, adapter: hookAdapter('sync'), userEmail: 'removed@example.test' });
    assert.equal((await hook(h)).status, 200);
    assert.ok(!h.queries.some((q) => q[0] === 'enqueue'), 'no imports for someone off the test list');
    h.close();
    h = await harness({ session: {}, adapter: hookAdapter('sync'), owner: null });
    assert.equal((await hook(h)).status, 200);
    assert.ok(!h.queries.some((q) => q[0] === 'enqueue'));
    h.close();
  });

  await test('webhook: finishes a connection the member approved but never came back from, only with a live consent', async () => {
    const live = async ({ endUserId }) => ({ access_token: 't', provider_user_id: endUserId });
    const none = async () => { throw Object.assign(new Error('x'), { code: 'no_active_consent' }); };
    for (const [exchangeAuthorizationCode, expected] of [[live, ['upsert', 'enqueue']], [none, []]]) {
      const h = await harness({ session: {}, connected: false, adapter: hookAdapter('sync', { exchangeAuthorizationCode }) });
      assert.equal((await hook(h)).status, 200);
      assert.deepStrictEqual(h.queries.map((q) => q[0]).filter((q) => ['upsert', 'enqueue'].includes(q)), expected);
      h.close();
    }
  });

  await test('webhook: asks for a retry while an earlier import is running, not while one is queued', async () => {
    for (const [status, expected] of [['running', 503], ['queued', 200]]) {
      const h = await harness({ session: {}, adapter: hookAdapter('sync'), run: { request_key: 'daily:x', status } });
      assert.equal((await hook(h)).status, expected, status);
      h.close();
    }
  });

  await test('webhook: an ended consent asks the member to reconnect once, unless another bank is still shared', async () => {
    let h = await harness({ session: {}, adapter: hookAdapter('consent_ended') });
    assert.equal((await hook(h)).status, 200);
    assert.ok(h.queries.some((q) => q[0] === 'upsertHealth' && q[1] === 7));
    assert.deepStrictEqual(h.events, [[7, 'bankfeed-a', 'revoked']]);
    h.close();
    h = await harness({ session: {}, adapter: hookAdapter('consent_ended'), health: { status: 'reauthorization_required' } });
    await hook(h);
    assert.equal(h.events.length, 0, 'a repeat delivery records nothing');
    h.close();
    h = await harness({ session: {}, adapter: hookAdapter('consent_ended', { hasActiveConsent: async () => true }) });
    await hook(h);
    assert.ok(h.queries.some((q) => q[0] === 'enqueue') && !h.queries.some((q) => q[0] === 'upsertHealth'));
    h.close();
  });

  await test('registry: flags must equal "true" and allow-list is case-insensitive and required', () => {
    const registry = require('../lib/bank-feed-registry');
    delete process.env.BANKFEED_A_ENABLED;
    assert.equal(registry.isEnabled('bankfeed-a'), false);
    process.env.BANKFEED_A_ENABLED = 'yes';
    assert.equal(registry.isEnabled('bankfeed-a'), false);
    process.env.BANKFEED_A_ENABLED = 'true';
    assert.equal(registry.isEnabled('bankfeed-a'), true);
    assert.equal(registry.isEnabled('other-feed'), false);
    delete process.env.BANKFEED_TEST_EMAILS;
    assert.equal(registry.isAllowlisted('a@b.test'), false);
    process.env.BANKFEED_TEST_EMAILS = ' A@B.test , c@d.test';
    assert.equal(registry.isAllowlisted('a@b.TEST'), true);
    assert.equal(registry.isAllowlisted('e@f.test'), false);
    assert.equal(registry.providerRegistry().manifests().length, 1);
    delete process.env.BANKFEED_A_ENABLED;
    delete process.env.BANKFEED_TEST_EMAILS;
  });

  await test('every SQL statement in the bank-feed stores filters by user_id', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../db/bankfeed-import.js'), 'utf8');
    const statements = source.match(/`(?:DELETE|SELECT|INSERT|UPDATE)[\s\S]*?`/g);
    assert.ok(statements.length >= 6);
    for (const sql of statements.filter((s) => /^`(DELETE|SELECT|UPDATE)/.test(s))) assert.match(sql, /user_id/);
  });

  if (failed) { console.error(`${failed} failed`); process.exit(1); }
  console.log('✓ bank-feed routes enforce flags, allow-list, state and user scoping');
})();
