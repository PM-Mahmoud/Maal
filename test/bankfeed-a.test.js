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
    assert.deepStrictEqual(out, { url: 'https://hosted.test/?sess_id=1', endUserId: 'eu_9', sessionId: 'sess_1', knownConsents: [] });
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
      'GET /v1/consent': () => json({ consents: [{ arrangement_id: 'bank1', end_user_id: 'eu_2', active: true, last_consent: 'T1' }] }),
    });
    const out = await load().startConsent({ redirectUri: 'https://app.test/cb', state: 's', endUserId: 'eu_2' });
    assert.equal(out.endUserId, 'eu_2');
    assert.deepStrictEqual(out.knownConsents, ['bank1:T1:']);
    assert.ok(!calls.some((c) => c.url.pathname === '/v1/end-users'));
  });

  await test('renewing extends that bank\'s own permission instead of opening a second one', async () => {
    const consent = (id, institution_name, expires_at, extra) => ({ arrangement_id: id, institution_id: `i-${id}`, institution_name, expires_at, end_user_id: 'eu_2', active: true, ...extra });
    const calls = stub({
      'POST /v1/token': () => json({ token: 't' }),
      'POST /v1/auth/session': () => json({ auth_url: 'https://hosted.test/x' }),
      'GET /v1/consent': () => json({ consents: [
        consent('later', 'ING', '2027-09-01T00:00:00Z'), consent('soon', 'ING', '2027-01-01T00:00:00Z'),
        consent('ended', 'NAB', '2026-01-01T00:00:00Z', { active: false }), consent('other', 'ANZ', '2026-12-30T00:00:00Z'),
      ] }),
    });
    const start = async (renewBank) => {
      await load().startConsent({ redirectUri: 'https://app.test/cb', state: 's', endUserId: 'eu_2', renewBank });
      const body = JSON.parse(calls.filter((c) => c.url.pathname === '/v1/auth/session').pop().body);
      return [body.arrangement_id, body.institution_id];
    };
    assert.deepStrictEqual(await start('ing '), ['soon', 'i-soon']);
    assert.deepStrictEqual(await start('NAB'), [undefined, undefined], 'an ended permission needs a new one');
    assert.deepStrictEqual(await start(undefined), [undefined, undefined], 'adding a bank');
  });

  await test('page links are followed when they are a path, as the provider documents them', async () => {
    const calls = stub({ 'GET /v1/banking/transactions': (url) => (url.searchParams.get('page[after]') === 'c 2'
      ? json({ transactions: [{ transaction_id: 'b' }], links: {} })
      : json({ transactions: [{ transaction_id: 'a' }], links: { next: '/v1/banking/transactions?end_user_id=eu_1&page[after]=c%202', prev: '/x' } })) });
    const rows = await load().getTransactions(connection, 'acc');
    assert.deepStrictEqual(rows.map((r) => r.transaction_id), ['a', 'b']);
    assert.equal(calls.length, 2);
  });

  await test('token exchange and refresh use client credentials and keep the end user id', async () => {
    stub({
      'POST /v1/token': (_u, o) => { assert.deepStrictEqual(JSON.parse(o.body), { client_id: 'cid', client_secret: 'secret' }); return json({ token: 'fresh' }); },
      'GET /v1/consent': () => json({ consents: [{ arrangement_id: 'arr_1', end_user_id: 'eu_1', active: true }] }),
    });
    const a = load();
    const exchanged = await a.exchangeAuthorizationCode({ endUserId: 'eu_1' });
    assert.equal(exchanged.access_token, 'fresh');
    assert.equal(exchanged.expires_in, 900, 'a token with no stated lifetime is treated as 15 minutes');
    assert.equal(exchanged.provider_user_id, 'eu_1');
    const refreshed = await a.refreshTokens(connection);
    assert.deepStrictEqual({ t: refreshed.access_token, u: refreshed.provider_user_id }, { t: 'fresh', u: 'eu_1' });
    await assert.rejects(() => a.exchangeAuthorizationCode({}), /missing the end user/);
  });

  const token = { 'POST /v1/token': () => json({ token: 't' }) };
  const consent = (id, extra = {}) => ({ arrangement_id: id, end_user_id: 'eu_1', active: true, ...extra });

  await test('every request names the API version', async () => {
    const calls = stub({ 'GET /v1/banking/accounts': () => json({ accounts: [{ account_id: 'a' }] }), 'GET /v1/consent': () => json({ consents: [consent('c', { account_ids: ['a'] })] }) });
    await load().getAccounts(connection);
    assert.equal(calls[0].headers['X-Fiskil-Version'], 'v3');
  });

  await test('callback is refused without an active consent, and waits for a slow one', async () => {
    let listed = 0;
    stub({ ...token, 'GET /v1/consent': () => { listed++; return json({ consents: [consent('old', { active: false }), consent('other', { end_user_id: 'eu_2' })] }); } });
    await assert.rejects(() => load().exchangeAuthorizationCode({ endUserId: 'eu_1', retryDelaysMs: [1] }), (e) => e.code === 'no_active_consent');
    assert.equal(listed, 2);
    listed = 0;
    stub({ ...token, 'GET /v1/consent': () => json({ consents: ++listed > 1 ? [consent('arr_1')] : [] }) });
    assert.equal((await load().exchangeAuthorizationCode({ endUserId: 'eu_1', retryDelaysMs: [1] })).provider_user_id, 'eu_1');
  });

  await test('adding a bank needs a new consent, not the one already there', async () => {
    const first = consent('bank1', { last_consent: 'T1' });
    const args = { endUserId: 'eu_1', knownConsents: ['bank1:T1:'], retryDelaysMs: [] };
    for (const [consents, ok] of [[[first], false], [[first, consent('bank2')], true], [[{ ...first, last_consent: 'T2' }], true], [[{ ...first, expires_at: '2027-12-01T00:00:00Z' }], true]]) {
      stub({ ...token, 'GET /v1/consent': () => json({ consents }) });
      if (ok) await load().exchangeAuthorizationCode(args);
      else await assert.rejects(() => load().exchangeAuthorizationCode(args), (e) => e.code === 'no_active_consent');
    }
  });

  await test('refused client credentials do not read as the member having to reconnect', async () => {
    stub({ 'POST /v1/token': () => json({}, 401) });
    await assert.rejects(() => load().refreshTokens(connection), (e) => !e.status && !/reauthor|revoked|401/i.test(e.message));
  });

  await test('accounts or balances that are not ready stop the import instead of clearing or zeroing data', async () => {
    const shared = { 'GET /v1/consent': () => json({ consents: [consent('c', { account_ids: [] })] }) };
    for (const accounts of [[], [{ account_id: 'a' }]]) {
      stub({ ...shared, 'GET /v1/banking/accounts': () => json({ accounts }) });
      await assert.rejects(() => load().getAccounts(connection), /not ready/);
    }
    stub({ 'GET /v1/banking/balances': () => json({ balances: [{ account_id: 'other', current_balance: '5' }] }) });
    await assert.rejects(() => load().getBalance(connection, 'a'), /not ready/);
  });

  await test('an end user the provider no longer knows counts as withdrawn and forgotten', async () => {
    stub(token);
    assert.equal(await load().revokeConsent(connection), 0);
    await load().deleteEndUser(connection);
    stub({ ...token, 'DELETE /v1/end-users/eu_1': () => json({}, 500) });
    await assert.rejects(() => load().deleteEndUser(connection), (e) => e.status === 500);
  });

  await test('an email the provider already knows reuses that end user after withdrawing old consents', async () => {
    const calls = stub({
      ...token,
      'POST /v1/end-users': () => json({ name: 'end_user_already_exists', message: 'a@b.test exists' }, 400),
      'GET /v1/end-users': () => json({ end_users: [{ end_user_id: 'eu_0', email: 'other@b.test' }, { end_user_id: 'eu_1', email: 'A@b.test' }] }),
      'GET /v1/consent': () => json({ consents: [consent('left_over')] }),
      'DELETE /v1/consent/left_over': () => ({ ok: true, status: 204, text: async () => '' }),
      'POST /v1/auth/session': () => json({ auth_url: 'https://hosted.test/x' }),
    });
    const out = await load().startConsent({ redirectUri: 'https://app.test/cb', email: 'a@b.test', state: 's', isLinkedToAnotherMember: async () => false });
    assert.equal(out.endUserId, 'eu_1');
    const order = calls.map((c) => `${c.method} ${c.url.pathname}`);
    assert.ok(order.indexOf('DELETE /v1/consent/left_over') < order.indexOf('POST /v1/auth/session'));
  });

  await test('an end user linked to another member is never reused', async () => {
    const calls = stub({
      ...token,
      'POST /v1/end-users': () => json({ name: 'end_user_already_exists' }, 400),
      'GET /v1/end-users': () => json({ end_users: [{ end_user_id: 'eu_1', email: 'a@b.test' }] }),
    });
    for (const isLinkedToAnotherMember of [async () => true, undefined]) {
      await assert.rejects(() => load().startConsent({ redirectUri: 'https://app.test/cb', email: 'a@b.test', state: 's', isLinkedToAnotherMember }), /another member/);
    }
    assert.ok(!calls.some((c) => c.method === 'DELETE' || c.url.pathname === '/v1/auth/session'));
  });

  await test('revokeConsent withdraws every active consent, tolerates one already gone and fails otherwise', async () => {
    const gone = [];
    const routes = {
      ...token,
      'GET /v1/consent': () => json({ consents: [consent('a1'), consent('a2'), consent('ended', { active: false })] }),
      'DELETE /v1/consent/a1': () => { gone.push('a1'); return { ok: true, status: 204, text: async () => '' }; },
      'DELETE /v1/consent/a2': () => { gone.push('a2'); return json({}, 404); },
    };
    stub(routes);
    assert.equal(await load().revokeConsent(connection), 2);
    assert.deepStrictEqual(gone, ['a1', 'a2']);
    stub({ ...routes, 'DELETE /v1/consent/a2': () => json({}, 500) });
    await assert.rejects(() => load().revokeConsent(connection), (e) => e.status === 500);
  });

  await test('requestRefresh reports a used-up limit instead of failing', async () => {
    stub({ ...token, 'POST /v1/banking/transactions/refresh': () => json({ refresh_id: 'r' }, 202) });
    assert.equal(await load().requestRefresh(connection), true);
    stub({ ...token, 'POST /v1/banking/transactions/refresh': () => json({}, 429) });
    assert.equal(await load().requestRefresh(connection), false);
  });

  await test('webhook signature: exact bytes and key only', () => {
    const crypto = require('crypto');
    const a = load();
    const secret = Buffer.alloc(32, 7);
    const raw = Buffer.from('{"message_id":"m1"}');
    const sign = (key, body) => crypto.createHmac('sha256', key).update(body).digest('base64');
    delete process.env.BANKFEED_A_WEBHOOK_SECRET;
    assert.equal(a.webhookConfigured(), false);
    assert.equal(a.verifyWebhook(raw, sign(Buffer.alloc(0), raw)), false, 'an unset secret accepts nothing');
    process.env.BANKFEED_A_WEBHOOK_SECRET = secret.toString('base64');
    assert.equal(a.verifyWebhook(raw, sign(secret, raw)), true);
    assert.equal(a.verifyWebhook(Buffer.from('{"message_id":"m2"}'), sign(secret, raw)), false);
    assert.equal(a.verifyWebhook(raw, sign(Buffer.alloc(32, 8), raw)), false);
    for (const bad of [undefined, '', 'x', ['a']]) assert.equal(a.verifyWebhook(raw, bad), false);
    delete process.env.BANKFEED_A_WEBHOOK_SECRET;
  });

  await test('webhook parsing keeps only the id, end user and what to do', () => {
    const a = load();
    const parse = (body) => a.parseWebhook(Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
    const body = (event, extra = {}) => ({ message_id: 'm1', data: { event, end_user_id: 'eu_1', ...extra } });
    assert.deepStrictEqual(parse(body('banking.transactions.sync.completed')), { id: 'm1', endUserId: 'eu_1', action: 'sync' });
    for (const kind of ['directdebits', 'scheduledpayments']) assert.equal(parse(body(`banking.${kind}.sync.completed`)).action, 'sync');
    assert.equal(parse(body('consent.revoked')).action, 'consent_ended');
    assert.equal(parse(body('energy.accounts.sync.completed')).action, 'ignore');
    for (const bad of ['nope', 'null', '[]', {}, { message_id: 5 }, body('consent.revoked', { end_user_id: {} }), { ...body('consent.revoked'), message_id: 'x'.repeat(201) }]) {
      assert.equal(parse(bad), null);
    }
  });

  await test('waits two minutes for transactions, which can be slow the first time, and 15 s for the rest', async () => {
    const realTimeout = AbortSignal.timeout;
    const waits = [];
    AbortSignal.timeout = (ms) => { waits.push(ms); return realTimeout.call(AbortSignal, ms); };
    try {
      const calls = stub({
        'GET /v1/banking/transactions': () => json({ transactions: [] }),
        'GET /v1/banking/balances': () => json({ balances: [{ account_id: 'x' }] }),
      });
      await load().getTransactions(connection, 'x', { from: '2026-01-01' });
      await load().getAllTransactions(connection, { from: '2026-01-01' });
      await load().getBalance(connection, 'x');
      assert.deepStrictEqual(waits, [120_000, 120_000, 15_000]);
      const [one, all] = calls.map((c) => c.url.searchParams);
      assert.deepStrictEqual([one.get('account_id'), all.has('account_id')], ['x', false]);
      assert.equal(all.get('end_user_id'), 'eu_1');
      assert.equal(all.get('from'), one.get('from'));
    } finally { AbortSignal.timeout = realTimeout; }
  });

  await test('payment plans: not shared reads as none, a failure as unknown', async () => {
    const calls = stub({
      'GET /v1/banking/payments/scheduled': () => json({ scheduled_payments: [{ scheduled_payment_id: 's' }], links: {} }),
      'GET /v1/banking/accounts/direct-debits': () => json({ name: 'forbidden' }, 403),
    });
    assert.deepStrictEqual(await load().getPaymentPlans(connection), { scheduled: [{ scheduled_payment_id: 's' }], direct_debit: [] });
    assert.ok(calls.every((c) => c.url.searchParams.get('end_user_id') === 'eu_1'));
    stub({ 'GET /v1/banking/payments/scheduled': () => json({}, 500), 'GET /v1/banking/accounts/direct-debits': () => json({ direct_debits: [] }) });
    const { error } = console;
    console.error = () => {};
    try {
      assert.deepStrictEqual(await load().getPaymentPlans(connection), { scheduled: null, direct_debit: [] });
    } finally { console.error = error; }
  });

  await test('a list with endless pages throws instead of being cut off', async () => {
    let n = 0;
    stub({ 'GET /v1/banking/transactions': () => json({ transactions: [], links: { next: `c${n++}` } }) });
    await assert.rejects(() => load().getTransactions(connection, 'a'), /too many pages/);
  });

  await test('token response without a token throws', async () => {
    stub({ 'POST /v1/token': () => json({}) });
    await assert.rejects(() => load().refreshTokens(connection), /no token/);
  });

  await test('getAccounts follows cursors and sends end_user_id', async () => {
    const calls = stub({
      'GET /v1/banking/accounts': (u) => (u.searchParams.get('page[after]') === 'c2'
        ? json({ accounts: [{ account_id: 'b' }, { account_id: 'shut', open_status: 'CLOSED' }, { account_id: 'no_longer_shared' }], links: {} })
        : json({ accounts: [{ account_id: 'a' }], links: { next: 'https://feed-a.test/v1/banking/accounts?page%5Bafter%5D=c2' } })),
      'GET /v1/consent': () => json({ consents: [{ arrangement_id: 'x', end_user_id: 'eu_1', active: true, institution_name: 'Test Bank', account_ids: ['a', 'b', 'shut'] }] }),
    });
    const accounts = await load().getAccounts(connection);
    assert.deepStrictEqual(accounts, [{ account_id: 'a', institution_name: 'Test Bank' }, { account_id: 'b', institution_name: 'Test Bank' }]);
    assert.equal(calls[0].url.searchParams.get('end_user_id'), 'eu_1');
    assert.equal(calls.filter((c) => c.url.pathname === '/v1/banking/accounts').length, 2);
  });

  await test('an import after consent has ended asks the member to reconnect', async () => {
    stub({ 'GET /v1/banking/accounts': () => json({ accounts: [{ account_id: 'a' }] }), 'GET /v1/consent': () => json({ consents: [] }) });
    await assert.rejects(() => load().getAccounts(connection), /reauthorization/);
  });

  await test('pagination stops on a repeated cursor', async () => {
    const calls = stub({ 'GET /v1/banking/transactions': () => json({ transactions: [{ transaction_id: 'x' }], links: { next: 'same' } }) });
    const rows = await load().getTransactions(connection, 'a', { from: '2026-01-01' });
    assert.equal(rows.length, 2);
    assert.equal(calls[0].url.searchParams.get('from'), '2025-12-31T13:00:00.000Z', 'starts at Sydney midnight');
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
    const tx = mapping.mapTransaction({ transaction_id: 't1', amount: '-12.345', posting_date_time: '2026-03-01T14:30:00Z', merchant_name: 'Shop', description: 'POS 1', status: 'POSTED', category: { primary_category: 'FOOD_AND_DRINK', secondary_category: 'FOOD_AND_DRINK_GROCERIES', confidence_level: 'HIGH' } }, 'a1');
    assert.equal(tx.provider_id, 'bankfeed-a:t1');
    assert.equal(tx.account_reference, 'bankfeed-a:a1');
    assert.equal(tx.amount, -12.35);
    assert.equal(tx.post_date, '2026-03-02'); // 14:30Z is already the next day in Sydney
    assert.equal(tx.description, 'Shop — POS 1');
    assert.equal(tx.category, 'FOOD_AND_DRINK_GROCERIES');
    const debit = mapping.mapTransaction({ id: 't2', amount: '5', direction: 'debit', status: 'PENDING' }, 'a1');
    assert.equal(debit.amount, -5);
    assert.equal(debit.status, 'pending');
    assert.equal(debit.post_date, null);
    assert.equal(debit.merchant, null);
    assert.equal(mapping.mapTransaction({ id: 't4', amount: '-7', direction: 'credit' }, 'a1').amount, 7);
    assert.equal(mapping.mapTransaction({ amount: '1' }, 'a1'), null);
    assert.equal(mapping.mapTransaction({ id: 't3', amount: 'abc' }, 'a1').amount, 0);
  });

  await test('mapping: real sandbox shapes (values are the sandbox\'s made-up data)', () => {
    const offset = mapping.mapAccount(
      { account_id: 'o1', display_name: 'Mortgage Offset Account', product_name: '100% Offset Account', product_category: 'TRANS_AND_SAVINGS_ACCOUNTS', open_status: 'OPEN', institution_name: 'Banking Sandbox Data Holder' },
      { account_id: 'o1', current_balance: '68551.77', available_balance: '69060.52', credit_limit: '0.00', currency: 'AUD' });
    assert.equal(offset.account_type, 'cash', 'an offset account is savings');
    assert.equal(offset.balance, 68551.77);
    assert.equal(offset.institution_name, 'Banking Sandbox Data Holder');
    assert.equal(offset.label, 'Mortgage Offset Account');
    for (const [product_category, current_balance, type] of [
      ['RESIDENTIAL_MORTGAGES', '-522912.48', 'liability'], ['BUY_NOW_PAY_LATER', '-60.00', 'liability'],
      ['BUY_NOW_PAY_LATER', '0.00', 'liability'], ['TRANS_AND_SAVINGS_ACCOUNTS', '-12.00', 'cash'],
    ]) {
      const account = mapping.mapAccount({ account_id: 'm', display_name: 'EasyPay', product_category }, { current_balance });
      assert.equal(account.account_type, type, product_category);
      assert.equal(account.balance, Number(current_balance));
    }
    const pending = mapping.mapTransaction({ transaction_id: 'p1', amount: '-7.00', status: 'PENDING', value_date_time: '2026-12-21T11:04:00.000Z', description: 'Tap' }, 'o1');
    assert.equal(pending.post_date, '2026-12-21');
    assert.equal(pending.status, 'pending');
    assert.equal(pending.category, null);
    assert.equal(mapping.mapTransaction({ transaction_id: 'c1', amount: '54.00' }, 'o1').amount, 54);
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
    // Only the digits the bank leaves showing, never the full number.
    for (const [masked_number, ending] of [['xxxxx xxxxx1041', '1041'], ['xxxx xxxx 2563', '2563'], ['xxxx-xxxx-9386', '9386'],
      ['xxxxxxxx', null], ['xxxxxx41', null], [undefined, null]]) {
      assert.equal(mapping.mapAccount({ account_id: 'a1', account_number: '38092958', masked_number }, {}).account_ending, ending, masked_number);
    }
    assert.equal(mapping.mapAccount({ account_id: 'z' }, undefined).balance, 0);
  });

  if (failed) { console.error(`${failed} failed`); process.exit(1); }
  console.log('✓ bank feed A adapter and mapping');
})();
