'use strict';

const assert = require('assert');
const crypto = require('crypto');
const { validateProviderAdapter } = require('../lib/provider-adapter-contract');

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (error) { console.error(`  ✗ ${name}\n    ${error.stack}`); failed++; }
}

const HOST = 'https://banks-staging.talefin.com';
const KEY = 'k'.repeat(32);
const ENV = {
  BANKFEED_B_BASE_URL: HOST, BANKFEED_B_VENDOR_LABEL: 'HMAAL', BANKFEED_B_TOKEN_ID: 'tid', BANKFEED_B_TOKEN_SECRET: 'secret',
  BANKFEED_B_WEBHOOK_KEY: KEY, BANKFEED_B_SCORE_ENABLED: 'true',
};
const setEnv = (env = ENV) => { for (const key of Object.keys(ENV)) delete process.env[key]; Object.assign(process.env, env); };
const json = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
function stub(routes) {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, headers: options.headers, body: options.body });
    const handler = routes[`${options.method || 'GET'} ${parsed.pathname}`];
    return handler ? handler(parsed, options) : json({}, 404);
  };
  return calls;
}

const { createAdapter } = require('../services/bankfeed-b');
const { signedHeaders } = require('../lib/bankfeed-b-client');
const mapping = require('../lib/bankfeed-b-mapping');
const score = require('../services/bankfeed-b-score');

const MEMBER = 'a'.repeat(32);
const REF = `${MEMBER}-${'1'.repeat(16)}`;
const connection = { user_id: '7', provider_user_id: MEMBER, access_token: 'signed-requests' };
const consent = (extra = {}) => ({ seed_id: '501', bank_name: 'NAB', expires_at: new Date('2027-12-01T00:00:00Z'), ...extra });
const ready = (extra = {}) => ({ seed_id: '501', bank_name: 'NAB', reference: REF, application_id: '9001', ...extra });
const account = (extra = {}) => ({ id: 11, nickname: 'Everyday', bsb: '082-001', number: '12345678', type: 'TRANSACTION', balance: '1200.5000', available: '1100.0000', ...extra });
const report = (accounts, reference = REF) => ({ vendor_specific_id: reference, profiles: [{ accounts }] });

function adapterWith({ consents = [consent()], reports = [ready()], reserve = () => true, scored = [] } = {}) {
  const log = [];
  const store = {
    listLiveConsents: async (u) => { log.push(['live', u]); return consents; },
    listReadyReports: async (u) => { log.push(['ready', u]); return reports; },
    saveConsent: async (u, e) => { log.push(['consent', u, e.seedId, e.reference]); },
    saveReport: async (u, e) => { log.push(['report', u, e.applicationId, e.reference]); },
    endConsents: async (u) => { log.push(['end', u]); return consents.length; },
    deleteScores: async (u) => { log.push(['scores', u]); },
    reserveRefresh: async (u, o) => { log.push(['reserve', u, o]); return reserve(o); },
    cancelRefresh: async (u, r) => { log.push(['cancel', u, r]); },
  };
  const adapter = createAdapter({
    store, connections: { findUserIdByProviderUser: async (_p, id) => (id === MEMBER ? 7 : null) },
    scoreReport: async (u, r) => { scored.push([u, r]); },
  });
  return { adapter, log, scored };
}
const event = (name, payload) => Buffer.from(JSON.stringify({ event: name, payload }));
const seed = (extra = {}) => ({ id: 501, vendor_specific_id: REF, connection: 'cdr', bank_name: 'NAB', seed_expiry: '2027-12-01T00:00:00Z', consent_id: 'abc123', ...extra });

(async () => {
  setEnv();

  await test('satisfies the adapter contract, and is never offered to members while it cannot withdraw', () => {
    const { adapter } = adapterWith();
    assert.equal(validateProviderAdapter(adapter).id, 'bankfeed-b');
    assert.equal(adapter.withdrawsAtProvider, false);
  });

  await test('configured only with every value and a talefin.com https address', () => {
    const { adapter } = adapterWith();
    assert.equal(adapter.isConfigured(), true);
    for (const key of ['BANKFEED_B_BASE_URL', 'BANKFEED_B_VENDOR_LABEL', 'BANKFEED_B_TOKEN_ID', 'BANKFEED_B_TOKEN_SECRET']) {
      setEnv({ ...ENV, [key]: '' }); assert.equal(adapter.isConfigured(), false, key);
    }
    // banks.staging.com is printed on one of the provider's own pages.
    for (const url of ['https://banks.staging.com', 'http://banks.talefin.com', 'https://banks.talefin.com.evil.test', 'https://eviltalefin.com']) {
      setEnv({ ...ENV, BANKFEED_B_BASE_URL: url }); assert.equal(adapter.isConfigured(), false, url);
    }
    setEnv();
  });

  await test('signs method, body hash, type, date and path, in that order', () => {
    const date = new Date('2026-12-25T00:00:00Z');
    const headers = signedHeaders({ method: 'POST', path: '/api/x?a=1', body: '{"n":"é"}', tokenId: 'tid', tokenSecret: 'secret', date });
    const md5 = crypto.createHash('md5').update('{"n":"é"}', 'utf8').digest('base64');
    const text = `POST\n${md5}\napplication/json\nFri, 25 Dec 2026 00:00:00 GMT\n/api/x?a=1`;
    assert.equal(headers.Authorization, `HMAC tid:${crypto.createHmac('sha256', 'secret').update(text).digest('base64')}`);
    assert.equal(headers['Content-MD5'], md5);
    assert.equal(signedHeaders({ method: 'GET', path: '/', tokenId: 't', tokenSecret: 's' })['Content-MD5'], '1B2M2Y8AsgTpgAmY7PhCfg==');
  });

  await test('the consent link forces open banking, carries no personal details and gets a new reference each time', async () => {
    const { adapter } = adapterWith();
    const args = { redirectUri: 'https://app.test/cb', state: 'S1', email: 'me@example.test', name: 'Me' };
    const first = await adapter.startConsent(args);
    const url = new URL(first.url);
    assert.match(url.pathname, /^\/i\/HMAAL\/[0-9a-f]{32}-[0-9a-f]{16}$/);
    assert.equal(url.searchParams.get('use_cdr'), 'true');
    assert.equal(url.searchParams.get('success_url'), 'https://app.test/cb?state=S1');
    assert.ok(!/example|Me/.test(decodeURIComponent(first.url)));
    assert.deepStrictEqual(first.knownConsents, []);
    const again = await adapter.startConsent({ ...args, endUserId: MEMBER });
    assert.ok(again.url.includes(`/${MEMBER}-`));
    assert.notEqual(again.url, (await adapter.startConsent({ ...args, endUserId: MEMBER })).url);
    assert.deepStrictEqual(again.knownConsents, ['501']);
  });

  await test('the callback connects only once a new bank login has been reported', async () => {
    const { adapter } = adapterWith();
    assert.equal((await adapter.exchangeAuthorizationCode({ endUserId: MEMBER })).provider_user_id, MEMBER);
    await assert.rejects(() => adapter.exchangeAuthorizationCode({ endUserId: MEMBER, knownConsents: ['501'], retryDelaysMs: [1] }), (e) => e.code === 'no_active_consent');
    await assert.rejects(() => adapter.exchangeAuthorizationCode({}), /missing the member/);
  });

  await test('webhook key: exact match only, and none accepted while unset or short', () => {
    const { adapter } = adapterWith();
    const raw = Buffer.from('{}');
    assert.equal(adapter.verifyWebhook(raw, undefined, KEY), true);
    for (const key of ['', 'x', `${KEY}k`, undefined, [KEY], { a: KEY }]) assert.equal(adapter.verifyWebhook(raw, undefined, key), false);
    setEnv({ ...ENV, BANKFEED_B_WEBHOOK_KEY: 'short' });
    assert.equal(adapter.webhookConfigured(), false);
    assert.equal(adapter.verifyWebhook(raw, undefined, 'short'), false);
    setEnv();
  });

  await test('webhook events: login and report are read, the rest ignored, a password login refused', () => {
    const { adapter } = adapterWith();
    const warn = console.warn; console.warn = () => {};
    const parse = (name, payload) => adapter.parseWebhook(event(name, payload));
    assert.deepStrictEqual(parse('crawler.seed_created', seed()), {
      id: 'login:501', endUserId: MEMBER, action: 'sync', reference: REF, seedId: '501', bankName: 'NAB', expiresAt: '2027-12-01T00:00:00.000Z',
    });
    assert.deepStrictEqual(parse('application.report_ready', { id: 9001, vendor_specific_id: REF }), {
      id: 'report:9001', endUserId: MEMBER, action: 'sync', reference: REF, applicationId: '9001',
    });
    assert.deepStrictEqual(parse('crawler.seed_created', seed({ connection: 'crawler', id: 'uuid' })), { action: 'ignore' });
    assert.deepStrictEqual(parse('crawler.seed_created', seed({ connection: undefined })), { action: 'ignore' });
    assert.deepStrictEqual(parse('account.balances_ready', [{ a: 1 }]), { action: 'ignore' });
    assert.deepStrictEqual(parse('application.report_ready', { id: 1, vendor_specific_id: 'someone-elses' }), { action: 'ignore' });
    assert.equal(parse('crawler.seed_created', seed({ id: 'abc' })), null);
    assert.equal(parse('crawler.seed_created', seed({ seed_expiry: 'never' })), null);
    assert.equal(parse('application.report_ready', { id: '../1', vendor_specific_id: REF }), null);
    assert.equal(adapter.parseWebhook(Buffer.from('nope')), null);
    console.warn = warn;
  });

  await test('webhook records the login or the report, then tries the score', async () => {
    const { adapter, log, scored } = adapterWith();
    assert.equal(await adapter.recordWebhook(adapter.parseWebhook(event('crawler.seed_created', seed())), 7), true);
    assert.equal(await adapter.recordWebhook(adapter.parseWebhook(event('application.report_ready', { id: 9001, vendor_specific_id: REF })), 7), true);
    const waiting = adapterWith({ reports: [ready({ reference: 'older' })] }).adapter;
    assert.equal(await waiting.recordWebhook(waiting.parseWebhook(event('crawler.seed_created', seed())), 7), false, 'its report is not here yet');
    assert.deepStrictEqual(log.filter(([name]) => name !== 'ready'), [['consent', 7, '501', REF], ['report', 7, '9001', REF]]);
    assert.deepStrictEqual(scored, [[7, REF], [7, REF]]);
  });

  await test('reads accounts, balances and transactions, with ids that survive a refresh', async () => {
    const tx = (id, extra = {}) => ({ transaction_info_id: id, category_name: 'Groceries', thirdparty_name: 'Coles', transaction: { id, account: 11, date: '2026-12-01', amount: '-25.5000', descr: 'COLES  1234', ...extra } });
    const run = async (offset) => {
      const calls = stub({
        'GET /api/v1/applications/9001/report': () => json(report([account({ id: 11 + offset })])),
        [`GET /api/v1/accounts/${11 + offset}/transactioninfos`]: () => json([tx(1 + offset), tx(2 + offset), tx(3 + offset, { amount: '100.0000', descr: 'PAY' })]),
      });
      const { adapter } = adapterWith();
      const [found] = await adapter.getAccounts(connection);
      const mapped = mapping.mapAccount(found, await adapter.getBalance(connection, found.account_id));
      const rows = (await adapter.getTransactions(connection, found.account_id, { from: '2026-01-01', to: '2026-12-25' })).map((row) => mapping.mapTransaction(row, found.account_id));
      return { calls, mapped, rows };
    };
    const { calls, mapped, rows } = await run(0);
    assert.equal(mapped.balance, 1200.5);
    assert.equal(mapped.account_type, 'cash');
    assert.equal(mapped.institution_name, 'NAB');
    assert.match(mapped.account_reference, /^bankfeed-b:[A-Za-z0-9_-]{32}$/);
    assert.ok(!JSON.stringify(mapped).includes('12345678'), 'no account number is kept');
    assert.deepStrictEqual(rows.map((r) => [r.amount, r.post_date, r.description, r.category]), [
      [-25.5, '2026-12-01', 'Coles — COLES 1234', 'Groceries'], [-25.5, '2026-12-01', 'Coles — COLES 1234', 'Groceries'], [100, '2026-12-01', 'Coles — PAY', 'Groceries'],
    ]);
    assert.equal(new Set(rows.map((r) => r.provider_id)).size, 3, 'two identical purchases stay two');
    assert.ok(rows.every((r) => r.account_reference === mapped.account_reference));
    // The query string is part of what is signed.
    const last = calls[1];
    assert.equal(last.url.search, '?transactionFromDate=2026-01-01&transactionToDate=2026-12-25');
    const text = ['GET', last.headers['Content-MD5'], 'application/json', last.headers.Date, last.url.pathname + last.url.search].join('\n');
    assert.equal(last.headers.Authorization, `HMAC tid:${crypto.createHmac('sha256', 'secret').update(text).digest('base64')}`);
    const later = await run(1000); // the provider hands out new ids
    assert.deepStrictEqual(later.rows.map((r) => r.provider_id), rows.map((r) => r.provider_id));
    assert.equal(later.mapped.account_reference, mapped.account_reference);
  });

  await test('two members sharing one joint account get different references', () => {
    const id = (memberKey) => mapping.reportAccounts(report([account()]), { memberKey, bankName: 'NAB' })[0].account_id;
    assert.notEqual(id('m1'), id('m2'));
  });

  await test('account types and signs: loans are owed, masked twins are told apart by name', () => {
    const [loan, card, offset, one, two, shares] = mapping.reportAccounts(report([
      account({ id: 1, type: 'HLN', number: '1', balance: '450,000.00' }), account({ id: 2, type: 'CC', number: '2', balance: '-300.00' }),
      account({ id: 3, type: 'SAVINGS', number: '3', nickname: 'Mortgage Offset' }),
      account({ id: 4, number: 'xx99', nickname: 'A' }), account({ id: 5, number: 'xx99', nickname: 'B' }), account({ id: 6, type: 'INVEST', number: '6', nickname: 'Trading' }),
    ]), { memberKey: MEMBER, bankName: 'NAB' });
    const map = (row) => { const m = mapping.mapAccount(row, row.balance); return [m.account_type, m.account_kind, m.balance]; };
    assert.deepStrictEqual(map(loan), ['liability', 'mortgage', -450000]);
    assert.deepStrictEqual(map(card), ['liability', 'credit_card', -300]);
    assert.deepStrictEqual(map(offset), ['cash', 'offset', 1200.5]);
    assert.equal(map(shares)[0], 'brokerage');
    assert.notEqual(one.account_id, two.account_id);
    for (const type of ['LN', 'CLN']) for (const nickname of ['Investment Loan', 'Super Saver Loan']) {
      const [named] = mapping.reportAccounts(report([account({ type, nickname, balance: '300000' })]), { memberKey: MEMBER, bankName: 'NAB' });
      assert.deepStrictEqual(map(named).filter((_, i) => i !== 1), ['liability', -300000], nickname);
    }
  });

  await test('no account is lost or counted twice: unnumbered twins stay two, a joint account under two profiles is one', () => {
    const read = (body) => mapping.reportAccounts(body, { memberKey: MEMBER, bankName: 'NAB' });
    const twins = [account({ id: 1, number: '', nickname: 'Term Deposit', balance: '10000' }), account({ id: 2, number: '', nickname: 'Term Deposit', balance: '25000' })];
    const found = read(report(twins));
    assert.deepStrictEqual(found.map((row) => row.balance.amount), [10000, 25000]);
    assert.equal(new Set(found.map((row) => row.account_id)).size, 2);
    const profiles = (...lists) => ({ profiles: lists.map((accounts) => ({ accounts })) });
    assert.equal(read(profiles([twins[0]], [twins[0]])).length, 1, 'the same row twice');
    assert.equal(read(profiles([account({ id: 1 })], [account({ id: 2, nickname: 'Ours' })])).length, 1, 'the same full number');
  });

  await test('one bank with an empty report stops the import, so its stored accounts stay', async () => {
    const anz = `${MEMBER}-${'3'.repeat(16)}`;
    stub({ 'GET /api/v1/applications/9001/report': () => json(report([account()])), 'GET /api/v1/applications/9003/report': () => json({ vendor_specific_id: anz, profiles: [] }) });
    const { adapter } = adapterWith({ reports: [ready(), ready({ seed_id: '503', bank_name: 'ANZ', application_id: '9003', reference: anz })] });
    await assert.rejects(() => adapter.getAccounts(connection), /not ready/);
  });

  await test('refuses to guess: missing balance, amount or date, another member\'s report, extra pages, nothing ready', async () => {
    const accounts = (body) => { stub({ 'GET /api/v1/applications/9001/report': () => json(body) }); return adapterWith().adapter.getAccounts(connection); };
    await assert.rejects(() => accounts(report([account({ balance: null })])), /unexpected shape/);
    await assert.rejects(() => accounts(report([account({ balance: 'n/a' })])), /unexpected shape/);
    await assert.rejects(() => accounts(report([account()], `${'b'.repeat(32)}-${'1'.repeat(16)}`)), /not the one we asked for/);
    await assert.rejects(() => accounts(report([])), /not ready/);
    await assert.rejects(() => accounts({ vendor_specific_id: REF }), /unexpected shape/);
    await assert.rejects(() => adapterWith({ reports: [] }).adapter.getAccounts(connection), /not ready/);
    await assert.rejects(() => adapterWith({ consents: [] }).adapter.getAccounts(connection), /reauthorization/);
    for (const row of [{ amount: null, date: '2026-12-01' }, { amount: '1', date: 'soon' }]) {
      assert.throws(() => mapping.accountTransactions([{ transaction: row }], { memberKey: MEMBER, accountId: 'a' }), /unexpected shape/);
    }
    stub({ 'GET /api/v1/applications/9001/report': () => json(report([account()])), 'GET /api/v1/accounts/11/transactioninfos': () => json({ results: [], next: 'x' }) });
    const { adapter } = adapterWith();
    const [found] = await adapter.getAccounts(connection);
    await assert.rejects(() => adapter.getTransactions(connection, found.account_id), /more than one page/);
    await assert.rejects(() => adapter.getTransactions({ ...connection }, found.account_id), /not read first/);
  });

  await test('a bank linked twice counts once, from the newer login', async () => {
    const newer = `${MEMBER}-${'2'.repeat(16)}`;
    stub({
      'GET /api/v1/applications/9002/report': () => json(report([account({ id: 22, balance: '5.00' })], newer)),
      'GET /api/v1/applications/9001/report': () => json(report([account()])),
    });
    const { adapter } = adapterWith({ reports: [ready({ seed_id: '502', application_id: '9002', reference: newer }), ready()] });
    const found = await adapter.getAccounts(connection);
    assert.equal(found.length, 1);
    assert.equal(found[0].balance.amount, 5);
  });

  await test('our own refused key does not read as the member having to reconnect, and bodies stay out of errors', async () => {
    stub({ 'GET /api/v1/applications/9001/report': () => json({ secret: 'LEAK' }, 401) });
    await assert.rejects(() => adapterWith().adapter.getAccounts(connection), (e) => !e.status && !/401|LEAK|reauthor/.test(e.message));
  });

  await test('refresh: spreads 15 a month across banks, gives back a refused one, keeps one that timed out', async () => {
    const calls = [];
    globalThis.fetch = async (url, options) => { calls.push([new URL(url).pathname, JSON.parse(options.body)]); return json({ application_id: 1 }); };
    const one = adapterWith();
    assert.equal(await one.adapter.requestRefresh(connection), true);
    assert.match(calls[0][0], new RegExp(`^/api/v1/HMAAL/${MEMBER}-[0-9a-f]{16}/openbanking/refresh$`));
    assert.deepStrictEqual(calls[0][1], { consent_id: 501, transactions: true, analysis: true, analyse_now: true });
    assert.equal(one.log.find((l) => l[0] === 'reserve')[2].gapHours, 40);
    assert.equal(one.log.find((l) => l[0] === 'reserve')[2].limit, 15);
    const two = adapterWith({ consents: [consent(), consent({ seed_id: '502' })], reserve: (o) => o.seedId === '502' });
    assert.equal(await two.adapter.requestRefresh(connection), true);
    assert.equal(two.log.find((l) => l[0] === 'reserve')[2].gapHours, 88);
    assert.equal(calls.length, 2, 'a bank that is not due is not asked for');
    assert.equal(await adapterWith({ reserve: () => false }).adapter.requestRefresh(connection), false);
    globalThis.fetch = async () => json({}, 400);
    const refused = adapterWith();
    await assert.rejects(() => refused.adapter.requestRefresh(connection));
    assert.ok(refused.log.some((l) => l[0] === 'cancel'));
    for (const unsure of [async () => { throw new Error('timeout'); }, async () => json({}, 504)]) {
      globalThis.fetch = unsure;
      const unclear = adapterWith();
      await assert.rejects(() => unclear.adapter.requestRefresh(connection));
      assert.ok(!unclear.log.some((l) => l[0] === 'cancel'));
    }
  });

  await test('disconnecting stops our use of every bank and drops the scores', async () => {
    const { adapter, log } = adapterWith();
    assert.equal(await adapter.revokeConsent({ provider_user_id: MEMBER }), 1);
    assert.deepStrictEqual(log, [['end', 7], ['scores', 7]]);
    assert.equal(await adapter.revokeConsent({ provider_user_id: 'unknown' }), 0);
  });

  const scoreBody = (extra = {}) => ({
    score: { SCORE: 742, RISK_GRADE: '7', OVERRIDE: null, OVERRIDE_SCORE: null, ...extra }, score_id: 88,
    score_breakdown: { INCOME: 8, CASH_SPEND: null, MISSED_PAYMENT: 11 }, Consumer: { FULL_NAME: 'Jo Citizen' },
  });

  await test('score: mapped without the name, unusable factors are empty, an override is never a number', () => {
    const mapped = mapping.mapScore(scoreBody());
    assert.deepStrictEqual([mapped.score, mapped.grade, mapped.score_id, mapped.override_code], [742, 7, '88', null]);
    assert.deepStrictEqual([mapped.factors.income, mapped.factors.cash_spend, mapped.factors.missed_payment], [8, null, null]);
    assert.equal(Object.keys(mapped.factors).length, 9);
    assert.ok(!JSON.stringify(mapped).includes('Citizen'));
    const thin = mapping.mapScore(scoreBody({ SCORE: -998, OVERRIDE: 'Thin file', OVERRIDE_SCORE: -998 }));
    assert.deepStrictEqual([thin.score, thin.grade, thin.override_code], [null, null, '-998']);
    assert.equal(mapping.mapScore(scoreBody({ SCORE: 0 })).score, 0);
    for (const bad of [{ SCORE: 1001 }, { SCORE: null }, { SCORE: -998 }, { SCORE: 'x' }]) assert.throws(() => mapping.mapScore(scoreBody(bad)), /unexpected shape/);
    assert.throws(() => mapping.mapScore({}), /unexpected shape/);
  });

  await test('score: waits out the early 500s, runs once per report, and stays off without its switch', async () => {
    let tries = 0;
    const saved = [];
    const store = { needsScore: async () => !saved.length, saveScore: async (u, r, s) => { saved.push([u, r, s.score]); } };
    const calls = stub({ 'POST /api/v1/score/calculate/HMAAL/': () => (++tries < 3 ? json({}, 500) : json(scoreBody())) });
    const both = await Promise.all([score.scoreReport(7, REF, { store, retryMs: 1 }), score.scoreReport(7, REF, { store, retryMs: 1 })]);
    assert.deepStrictEqual(both, [true, false]);
    assert.deepStrictEqual(saved, [[7, REF, 742]]);
    assert.deepStrictEqual(JSON.parse(calls[0].body), { vendor_specific_id: REF });
    assert.equal(await score.scoreReport(7, REF, { store }), false);
    const error = console.error; console.error = () => {};
    stub({ 'POST /api/v1/score/calculate/HMAAL/': () => json({}, 500) });
    assert.equal(await score.scoreReport(7, 'other', { store: { needsScore: async () => true }, retryMs: 1 }), false, 'gives up quietly');
    console.error = error;
    setEnv({ ...ENV, BANKFEED_B_SCORE_ENABLED: '' });
    assert.equal(await score.scoreReport(7, 'x', { store: { needsScore: () => { throw new Error('asked'); } } }), false);
    setEnv();
  });

  if (failed) { console.error(`${failed} failed`); process.exit(1); }
  console.log('✓ bank feed B adapter, mapping and score');
})();
