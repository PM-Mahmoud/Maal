'use strict';

const assert = require('assert');
const { validateProviderAdapter } = require('../lib/provider-adapter-contract');

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (error) { console.error(`  ✗ ${name}\n    ${error.message}`); failed++; }
}

const ENV = {
  BANKFEED_B_BASE_URL: 'https://api-b.test/v1', BANKFEED_B_AUTH_URL: 'https://auth-b.test/authorize',
  BANKFEED_B_TOKEN_URL: 'https://auth-b.test/token', BANKFEED_B_CLIENT_ID: 'cid', BANKFEED_B_CLIENT_SECRET: 'secret',
};
function load(env = ENV) {
  for (const key of [...Object.keys(ENV), 'BANKFEED_B_SCOPE']) delete process.env[key];
  Object.assign(process.env, env);
  return require('../services/bankfeed-b');
}
const json = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
function stub(routes) {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, method: options.method || 'GET', headers: options.headers, body: options.body, signal: options.signal });
    const handler = routes[`${options.method || 'GET'} ${parsed.pathname}`];
    return handler ? handler(parsed, options) : json({}, 404);
  };
  return calls;
}

(async () => {
  const adapter = load();
  const mapping = require('../lib/bankfeed-b-mapping');
  const connection = { access_token: 'tok', refresh_token: 'ref' };

  await test('satisfies the provider adapter contract and exposes a score capability', () => {
    const manifest = validateProviderAdapter(adapter);
    assert.equal(manifest.id, 'bankfeed-b');
    assert.ok(manifest.capabilities.includes('score'));
    assert.equal(typeof adapter.getScore, 'function');
  });

  await test('isConfigured needs every URL and credential', () => {
    assert.equal(load({}).isConfigured(), false);
    for (const key of Object.keys(ENV)) assert.equal(load({ ...ENV, [key]: '' }).isConfigured(), false, key);
    assert.equal(load().isConfigured(), true);
  });

  await test('authorization URL carries client, redirect, state and scope', () => {
    const url = new URL(load().getAuthorizationUrl({ redirectUri: 'https://app.test/cb', state: 'S1' }));
    assert.equal(url.origin + url.pathname, 'https://auth-b.test/authorize');
    assert.equal(url.searchParams.get('client_id'), 'cid');
    assert.equal(url.searchParams.get('state'), 'S1');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://app.test/cb');
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.throws(() => load({}).getAuthorizationUrl({ redirectUri: 'x', state: 's' }), /not configured/);
  });

  await test('code exchange and refresh post form-encoded with a timeout', async () => {
    const calls = stub({ 'POST /token': () => json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 }) });
    const b = load();
    const t = await b.exchangeAuthorizationCode({ code: 'CODE', redirectUri: 'https://app.test/cb' });
    assert.equal(t.access_token, 'a');
    const sent = new URLSearchParams(calls[0].body);
    assert.equal(sent.get('grant_type'), 'authorization_code');
    assert.equal(sent.get('code'), 'CODE');
    assert.ok(calls[0].signal);
    await b.refreshTokens(connection);
    assert.equal(new URLSearchParams(calls[1].body).get('grant_type'), 'refresh_token');
    await b.refreshTokens('plain-refresh');
    assert.equal(new URLSearchParams(calls[2].body).get('refresh_token'), 'plain-refresh');
  });

  await test('refresh without a refresh token needs reauthorization; token response without access_token throws', async () => {
    await assert.rejects(() => load().refreshTokens({}), /reauthorization/);
    stub({ 'POST /token': () => json({ error: 'x' }) });
    await assert.rejects(() => load().exchangeAuthorizationCode({ code: 'c', redirectUri: 'r' }), /no access_token/);
    stub({ 'POST /token': () => json({ secret: 'LEAK' }, 400) });
    await assert.rejects(() => load().exchangeAuthorizationCode({ code: 'c', redirectUri: 'r' }), (e) => e.status === 400 && !/LEAK/.test(e.message));
  });

  await test('accounts paginate through links.next on the same host only', async () => {
    const calls = stub({
      'GET /v1/accounts': (u) => (u.searchParams.get('page') === '2'
        ? json({ data: { accounts: [{ accountId: 'b' }] }, links: {} })
        : json({ data: { accounts: [{ accountId: 'a' }] }, links: { next: 'https://api-b.test/v1/accounts?page=2' } })),
    });
    const accounts = await load().getAccounts(connection);
    assert.deepStrictEqual(accounts.map((a) => a.accountId), ['a', 'b']);
    assert.equal(calls[0].headers.Authorization, 'Bearer tok');
    stub({ 'GET /v1/accounts': () => json({ data: { accounts: [{ accountId: 'a' }] }, links: { next: 'https://evil.test/v1/accounts?page=2' } }) });
    assert.equal((await load().getAccounts(connection)).length, 1);
  });

  await test('transactions send a date window; balance unwraps envelopes', async () => {
    const calls = stub({
      'GET /v1/accounts/a%2F1/transactions': () => json({ data: { transactions: [{ transactionId: 't' }] } }),
      'GET /v1/accounts/a1/balance': () => json({ data: { currentBalance: '10.00' } }),
    });
    const b = load();
    await b.getTransactions(connection, 'a/1', { from: '2026-01-01' });
    assert.equal(calls[0].url.searchParams.get('oldest-time'), '2026-01-01');
    assert.deepStrictEqual(await b.getBalance(connection, 'a1'), { currentBalance: '10.00' });
  });

  await test('malformed responses throw', async () => {
    stub({ 'GET /v1/accounts': () => json({ data: {} }), 'GET /v1/score': () => json({ data: { band: 'x' } }) });
    const b = load();
    await assert.rejects(() => b.getAccounts(connection), /unexpected shape/);
    await assert.rejects(() => b.getScore(connection), /unexpected shape/);
    await assert.rejects(() => b.getAccounts({}), /reauthorization/);
  });

  await test('getScore maps score and band', async () => {
    stub({ 'GET /v1/score': () => json({ data: { score: '742', band: 'Good', asAt: '2026-03-01' } }) });
    assert.deepStrictEqual(await load().getScore(connection), { score: 742, band: 'Good', as_of: '2026-03-01' });
  });

  await test('mapping: sign, rounding, missing fields, enrichment', () => {
    const tx = mapping.mapTransaction({ transactionId: 't1', amount: '-0.005', postingDateTime: '2026-03-01T01:00:00Z', description: 'EFTPOS', status: 'PENDING' }, 'a1');
    assert.equal(tx.provider_id, 'bankfeed-b:t1');
    assert.equal(tx.amount, -0.01);
    assert.equal(tx.status, 'pending');
    assert.equal(tx.post_date, '2026-03-01');
    assert.equal(tx.merchant, null);
    assert.equal(mapping.mapTransaction({ amount: '1' }, 'a1'), null);
    const credit = mapping.mapTransaction({ transactionId: 't2', amount: '-7', direction: 'credit', merchantName: 'Employer' }, 'a1');
    assert.equal(credit.amount, 7);
    const acct = mapping.mapAccount({ accountId: 'a1', displayName: 'Saver', productCategory: 'TRANS_AND_SAVINGS_ACCOUNTS' }, { currentBalance: '99.999', asAt: '2026-03-01T00:00:00Z' });
    assert.equal(acct.account_reference, 'bankfeed-b:a1');
    assert.equal(acct.balance, 100);
    assert.equal(acct.account_type, 'cash');
    assert.equal(mapping.mapAccount({ accountId: 'x' }, null).balance, 0);
    assert.equal(mapping.mapAccount(null, {}), null);
  });

  if (failed) { console.error(`${failed} failed`); process.exit(1); }
  console.log('✓ bank feed B adapter and mapping');
})();
