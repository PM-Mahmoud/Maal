'use strict';

const assert = require('assert');
const { validateProviderAdapter } = require('../lib/provider-adapter-contract');

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (error) { console.error(`  ✗ ${name}\n    ${error.message}`); failed++; }
}

const ENV = { BANKFEED_A_BASE_URL: 'https://feed-a.test', BANKFEED_A_CLIENT_ID: 'cid', BANKFEED_A_CLIENT_SECRET: 'secret' };
function load(env = ENV) {
  for (const key of Object.keys(ENV)) delete process.env[key];
  Object.assign(process.env, env);
  return require('../services/bankfeed-a');
}
const json = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

function stub(routes) {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, method: options.method || 'GET', headers: options.headers, body: options.body, signal: options.signal });
    const handler = routes[`${options.method || 'GET'} ${parsed.pathname}`];
    if (!handler) return json({ message: 'no route' }, 404);
    return handler(parsed, options);
  };
  return calls;
}

(async () => {
  const adapter = load();
  const mapping = require('../lib/bankfeed-a-mapping');
  const connection = { access_token: 'tok', provider_user_id: 'eu_1' };

  await test('satisfies the provider adapter contract', () => {
    const manifest = validateProviderAdapter(adapter);
    assert.equal(manifest.id, 'bankfeed-a');
    assert.equal(manifest.region, 'AU');
    assert.ok(manifest.scopes.length);
  });

  await test('isConfigured is false without env or with a bad URL', () => {
    assert.equal(load({}).isConfigured(), false);
    assert.equal(load({ ...ENV, BANKFEED_A_BASE_URL: 'not a url' }).isConfigured(), false);
    assert.equal(load({ ...ENV, BANKFEED_A_CLIENT_SECRET: '' }).isConfigured(), false);
    assert.equal(load().isConfigured(), true);
  });

  await test('unconfigured adapter refuses to call out', async () => {
    const calls = stub({});
    await assert.rejects(() => load({}).startConsent({ redirectUri: 'https://app.test/cb', state: 's' }), /not configured/);
    assert.equal(calls.length, 0);
  });

  await test('startConsent creates end user and session, binds state in redirect, uses timeouts', async () => {
    const calls = stub({
      'POST /v1/token': () => json({ token: 'server-token' }),
      'POST /v1/end-users': () => json({ end_user_id: 'eu_9' }),
      'POST /v1/auth/session': () => json({ auth_url: 'https://hosted.test/?sess_id=1', session_id: 'sess_1' }),
    });
    const out = await load().startConsent({ redirectUri: 'https://app.test/bank-feeds/bankfeed-a/callback', cancelUri: 'https://app.test/cancel', email: 'a@b.test', state: 'STATE1' });
    assert.deepStrictEqual(out, { url: 'https://hosted.test/?sess_id=1', endUserId: 'eu_9', sessionId: 'sess_1' });
    const session = calls.find((c) => c.url.pathname === '/v1/auth/session');
    assert.equal(session.headers.Authorization, 'Bearer server-token');
    const body = JSON.parse(session.body);
    assert.equal(body.end_user_id, 'eu_9');
    assert.equal(new URL(body.redirect_uri).searchParams.get('state'), 'STATE1');
    assert.equal(body.cancel_uri, 'https://app.test/cancel');
    assert.ok(calls.every((c) => c.signal), 'every request has a timeout signal');
  });

  await test('existing end user is reused', async () => {
    const calls = stub({
      'POST /v1/token': () => json({ token: 't' }),
      'POST /v1/auth/session': () => json({ auth_url: 'https://hosted.test/x' }),
    });
    const out = await load().startConsent({ redirectUri: 'https://app.test/cb', state: 's', endUserId: 'eu_2' });
    assert.equal(out.endUserId, 'eu_2');
    assert.ok(!calls.some((c) => c.url.pathname === '/v1/end-users'));
  });

  await test('token exchange and refresh use client credentials and keep the end user id', async () => {
    stub({ 'POST /v1/token': (_u, o) => { assert.deepStrictEqual(JSON.parse(o.body), { client_id: 'cid', client_secret: 'secret' }); return json({ token: 'fresh' }); } });
    const a = load();
    const exchanged = await a.exchangeAuthorizationCode({ endUserId: 'eu_1' });
    assert.equal(exchanged.access_token, 'fresh');
    assert.equal(exchanged.provider_user_id, 'eu_1');
    const refreshed = await a.refreshTokens(connection);
    assert.deepStrictEqual({ t: refreshed.access_token, u: refreshed.provider_user_id }, { t: 'fresh', u: 'eu_1' });
    await assert.rejects(() => a.exchangeAuthorizationCode({}), /missing the end user/);
  });

  await test('token response without a token throws', async () => {
    stub({ 'POST /v1/token': () => json({}) });
    await assert.rejects(() => load().refreshTokens(connection), /no token/);
  });

  await test('getAccounts follows cursors and sends end_user_id', async () => {
    const calls = stub({
      'GET /v1/banking/accounts': (u) => (u.searchParams.get('page[after]') === 'c2'
        ? json({ accounts: [{ account_id: 'b' }], links: {} })
        : json({ accounts: [{ account_id: 'a' }], links: { next: 'https://feed-a.test/v1/banking/accounts?page[after]=c2' } })),
    });
    const accounts = await load().getAccounts(connection);
    assert.deepStrictEqual(accounts.map((a) => a.account_id), ['a', 'b']);
    assert.equal(calls[0].url.searchParams.get('end_user_id'), 'eu_1');
    assert.equal(calls.length, 2);
  });

  await test('pagination stops on a repeated cursor', async () => {
    const calls = stub({ 'GET /v1/banking/transactions': () => json({ transactions: [{ transaction_id: 'x' }], links: { next: 'same' } }) });
    const rows = await load().getTransactions(connection, 'a', { from: '2026-01-01' });
    assert.equal(rows.length, 2);
    assert.equal(calls[0].url.searchParams.get('from'), '2026-01-01T00:00:00Z');
  });

  await test('malformed responses throw', async () => {
    stub({ 'GET /v1/banking/accounts': () => json({ nope: true }), 'GET /v1/banking/balances': () => ({ ok: true, status: 200, text: async () => '<html>' }) });
    const a = load();
    await assert.rejects(() => a.getAccounts(connection), /unexpected shape/);
    await assert.rejects(() => a.getBalance(connection, 'a'), /malformed JSON/);
  });

  await test('http errors carry status without leaking the body', async () => {
    stub({ 'GET /v1/banking/accounts': () => json({ secret: 'ACCT-123' }, 401) });
    await assert.rejects(() => load().getAccounts(connection), (e) => e.status === 401 && !/ACCT-123/.test(e.message));
  });

  await test('missing connection data needs reauthorization', async () => {
    await assert.rejects(() => load().getAccounts({}), /reauthorization/);
  });

  await test('mapping: sign, rounding, merchant, Sydney date, missing fields', () => {
    const tx = mapping.mapTransaction({ transaction_id: 't1', amount: '-12.345', posted_datetime: '2026-03-01T14:30:00Z', merchant_name: 'Shop', description: 'POS 1', status: 'POSTED', secondary_category: { name: 'Groceries' } }, 'a1');
    assert.equal(tx.provider_id, 'bankfeed-a:t1');
    assert.equal(tx.account_reference, 'bankfeed-a:a1');
    assert.equal(tx.amount, -12.35);
    assert.equal(tx.post_date, '2026-03-02'); // 14:30Z is already the next day in Sydney
    assert.equal(tx.description, 'Shop — POS 1');
    assert.equal(tx.category, 'Groceries');
    const debit = mapping.mapTransaction({ id: 't2', amount: '5', direction: 'debit', status: 'PENDING' }, 'a1');
    assert.equal(debit.amount, -5);
    assert.equal(debit.status, 'pending');
    assert.equal(debit.post_date, null);
    assert.equal(debit.merchant, null);
    assert.equal(mapping.mapTransaction({ amount: '1' }, 'a1'), null);
    assert.equal(mapping.mapTransaction({ id: 't3', amount: 'abc' }, 'a1').amount, 0);
  });

  await test('mapping: accounts, balances and classification', () => {
    const acct = mapping.mapAccount({ account_id: 'a1', display_name: 'Everyday', product_category: 'TRANS_AND_SAVINGS_ACCOUNTS' }, { current_balance: '1,234.567', updated_at: '2026-03-01T00:00:00Z', currency: 'aud' });
    assert.equal(acct.account_reference, 'bankfeed-a:a1');
    assert.equal(acct.balance, 1234.57);
    assert.equal(acct.currency, 'AUD');
    assert.equal(acct.account_type, 'cash');
    assert.equal(acct.balance_as_of, '2026-03-01T00:00:00.000Z');
    const card = mapping.mapAccount({ account_id: 'c1', product_category: 'CRED_AND_CHRG_CARDS' }, { current_balance: '-50' });
    assert.equal(card.account_type, 'liability');
    assert.equal(mapping.mapAccount({}, {}), null);
    assert.equal(mapping.mapAccount({ account_id: 'z' }, undefined).balance, 0);
  });

  if (failed) { console.error(`${failed} failed`); process.exit(1); }
  console.log('✓ bank feed A adapter and mapping');
})();
