'use strict';
// HEL-195 (server half): logo key mapping, the shared logo.dev cache and the
// /api/v1/logos route. Deterministic: no network, no database.

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  resolveLogoKey, upstreamPath, merchantDomain, normaliseTicker, etfIssuerDomain,
  ETF_ISSUERS, ISSUER_DOMAINS, MERCHANT_DOMAINS,
} = require('../lib/logo-keys');
const { createLogoService, REFRESH_MS, MISSING_MS, MAX_BYTES } = require('../services/logos');
const { createLogosRouter } = require('../routes/logos');

const DAY = 24 * 3600 * 1000;

test('ETF tickers map to their issuer domain on any listing form', () => {
  assert.equal(etfIssuerDomain('VAS'), 'vanguard.com.au');
  assert.equal(etfIssuerDomain('vas.ax'), 'vanguard.com.au');
  assert.equal(etfIssuerDomain('ASX:VGS'), 'vanguard.com.au');
  assert.equal(etfIssuerDomain('A200'), 'betashares.com.au');
  assert.equal(etfIssuerDomain('NDQ'), 'betashares.com.au');
  assert.equal(etfIssuerDomain('IVV'), 'ishares.com');
  assert.equal(etfIssuerDomain('STW'), 'ssga.com');
  assert.equal(etfIssuerDomain('SPY'), 'ssga.com');
  assert.equal(etfIssuerDomain('XLK'), 'ssga.com');
  assert.equal(etfIssuerDomain('QUAL'), 'vaneck.com.au');
  assert.equal(etfIssuerDomain('GOLD'), 'globalxetfs.com.au');
  assert.equal(etfIssuerDomain('MGOC'), 'magellangroup.com.au');
  assert.equal(etfIssuerDomain('RARI'), 'russellinvestments.com');
  assert.equal(etfIssuerDomain('ARKK'), 'ark-funds.com');
  assert.equal(etfIssuerDomain('CBA'), null);
  assert.equal(etfIssuerDomain(''), null);
});

test('every ETF maps to a known issuer and no ticker is listed twice', () => {
  for (const [ticker, issuer] of Object.entries(ETF_ISSUERS)) {
    assert.ok(ISSUER_DOMAINS[issuer], `${ticker} → ${issuer} has a domain`);
    assert.match(ticker, /^[A-Z0-9]{1,6}$/);
  }
  const src = require('node:fs').readFileSync(require.resolve('../lib/logo-keys'), 'utf8');
  const block = src.slice(src.indexOf('const ETF_TICKERS'), src.indexOf('const ETF_ISSUERS'));
  const listed = block.match(/'[A-Z0-9]{1,6}'/g);
  assert.equal(new Set(listed).size, listed.length, 'no duplicate ETF tickers');
});

test('tickers keep the ASX suffix logo.dev expects; bare tickers mean US', () => {
  assert.equal(normaliseTicker('CBA.AX'), 'CBA.AX');
  assert.equal(normaliseTicker('asx:bhp'), 'BHP.AX');
  assert.equal(normaliseTicker('CBA', 'ASX'), 'CBA.AX');
  assert.equal(normaliseTicker(' aapl '), 'AAPL');
  assert.equal(normaliseTicker('BRK.B'), 'BRK.B');
  assert.equal(normaliseTicker('VOD.L'), 'VOD.L');
  assert.equal(normaliseTicker('../etc'), null);
  assert.equal(normaliseTicker('AAPL?token=x'), null);
  assert.equal(normaliseTicker('TOOLONGX'), null);
  assert.equal(normaliseTicker(''), null);
});

test('resolveLogoKey: one shared key per logo', () => {
  assert.equal(resolveLogoKey('ticker', 'VAS'), 'domain:vanguard.com.au');
  assert.equal(resolveLogoKey('ticker', 'VGS.AX'), 'domain:vanguard.com.au');
  assert.equal(resolveLogoKey('ticker', 'CBA', 'ASX'), 'ticker:CBA.AX');
  assert.equal(resolveLogoKey('ticker', 'AAPL'), 'ticker:AAPL');
  assert.equal(resolveLogoKey('ticker', 'STX'), 'ticker:STX', 'a share ticker is never read as a coin');
  assert.equal(resolveLogoKey('crypto', 'eth'), 'crypto:ETH');
  assert.equal(resolveLogoKey('crypto', 'e'), null);
  assert.equal(resolveLogoKey('isin', 'us0378331005'), 'isin:US0378331005');
  assert.equal(resolveLogoKey('isin', 'US03783310'), null);
  assert.equal(resolveLogoKey('merchant', 'WOOLWORTHS METRO 1234 SYDNEY'), 'domain:woolworths.com.au');
  assert.equal(resolveLogoKey('merchant', 'Joe’s Corner Cafe'), null);
  assert.equal(resolveLogoKey('domain', 'evil.example'), null, 'raw domains are never accepted');
  assert.equal(resolveLogoKey('nope', 'AAPL'), null);
});

test('merchant names match whole words, longest name first', () => {
  assert.equal(merchantDomain('UBER *EATS PENDING'), 'ubereats.com');
  assert.equal(merchantDomain('Uber Eats'), 'ubereats.com');
  assert.equal(merchantDomain('UBER *TRIP HELP.UBER.COM'), 'uber.com');
  assert.equal(merchantDomain('JB HI-FI BROADWAY'), 'jbhifi.com.au');
  assert.equal(merchantDomain("Dan Murphy's 1234"), 'danmurphys.com.au');
  assert.equal(merchantDomain("McDonald's Newtown"), 'mcdonalds.com.au');
  assert.equal(merchantDomain('7-ELEVEN 2045'), '7eleven.com.au');
  assert.equal(merchantDomain('Disney+'), 'disneyplus.com');
  assert.equal(merchantDomain("Grill'd Surry Hills"), 'grilld.com.au');
  assert.equal(merchantDomain('BIG W 0123'), 'bigw.com.au');
  assert.equal(merchantDomain('Big Wave Surf School'), null, "'big w' needs the whole word w");
  assert.equal(merchantDomain('COLESWORTH PTY'), null, 'no partial-word match');
  assert.equal(merchantDomain('NETFLIX.COM MELBOURNE'), 'netflix.com');
  assert.equal(merchantDomain(''), null);
  assert.equal(merchantDomain(null), null);
  for (const domain of Object.values(MERCHANT_DOMAINS)) assert.match(domain, /^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
});

test('upstreamPath re-validates keys before anything reaches logo.dev', () => {
  assert.equal(upstreamPath('domain:vanguard.com.au'), '/vanguard.com.au');
  assert.equal(upstreamPath('ticker:CBA.AX'), '/ticker/CBA.AX');
  assert.equal(upstreamPath('crypto:BTC'), '/crypto/btc');
  assert.equal(upstreamPath('isin:US0378331005'), '/isin/US0378331005');
  assert.equal(upstreamPath('domain:../../admin'), null);
  assert.equal(upstreamPath('domain:localhost'), null);
  assert.equal(upstreamPath('ticker:A/B'), null);
  assert.equal(upstreamPath('http://x'), null);
  assert.equal(upstreamPath(''), null);
});

// ── Shared cache ────────────────────────────────────────────────────────────

function memoryStore() {
  const rows = new Map();
  let calls = 0;
  return {
    rows,
    get calls() { return calls; },
    async getLogo(key) { return rows.get(key) || null; },
    async saveLogo(key, { status, contentType = null, image = null }) {
      rows.set(key, { status, content_type: contentType, image, fetched_at: new Date(clock.t) });
    },
    async reserveCall(cap) { if (calls >= cap) return null; calls += 1; return calls; },
  };
}
const clock = { t: Date.UTC(2026, 11, 18) };

function png(bytes = 10) { return new Uint8Array(bytes).fill(7); }
function reply(status, body = png(), type = 'image/png') {
  return {
    status,
    headers: { get: (h) => (h.toLowerCase() === 'content-type' ? type : String(body.length)) },
    arrayBuffer: async () => body.buffer,
  };
}
function fakeFetch(...replies) {
  const seen = [];
  const fn = async (url) => {
    seen.push(url);
    const r = replies.length > 1 ? replies.shift() : replies[0];
    if (r instanceof Error) throw r;
    return r;
  };
  fn.seen = seen;
  return fn;
}
const quietLog = { info() {}, error() {} };
function service(fetchImpl, store, extra = {}) {
  return createLogoService({ store, fetchImpl, token: 'pk_test', dailyCap: 100, now: () => clock.t, log: quietLog, ...extra });
}

test('one logo.dev call per logo, shared by every later request', async () => {
  const store = memoryStore();
  const fetchImpl = fakeFetch(reply(200));
  const logos = service(fetchImpl, store);
  const first = await logos.getLogo('domain:vanguard.com.au');
  assert.equal(first.contentType, 'image/png');
  assert.equal(first.image.length, 10);
  await logos.getLogo('domain:vanguard.com.au');
  await logos.getLogo('domain:vanguard.com.au');
  assert.equal(fetchImpl.seen.length, 1);
  assert.equal(store.calls, 1);
  const url = new URL(fetchImpl.seen[0]);
  assert.equal(url.origin, 'https://img.logo.dev');
  assert.equal(url.pathname, '/vanguard.com.au');
  assert.equal(url.searchParams.get('token'), 'pk_test');
  assert.equal(url.searchParams.get('fallback'), '404');
});

test('concurrent requests for one logo share a single fetch', async () => {
  const store = memoryStore();
  const fetchImpl = fakeFetch(reply(200));
  const logos = service(fetchImpl, store);
  await Promise.all([1, 2, 3, 4, 5].map(() => logos.getLogo('crypto:BTC')));
  assert.equal(fetchImpl.seen.length, 1);
});

test('"no logo" is cached for 30 days, then asked again', async () => {
  const start = clock.t;
  const store = memoryStore();
  const fetchImpl = fakeFetch(reply(404), reply(200));
  const logos = service(fetchImpl, store);
  assert.equal(await logos.getLogo('ticker:ZZZ'), null);
  clock.t = start + MISSING_MS - DAY;
  assert.equal(await logos.getLogo('ticker:ZZZ'), null);
  assert.equal(fetchImpl.seen.length, 1);
  clock.t = start + MISSING_MS + 1;
  assert.ok(await logos.getLogo('ticker:ZZZ'));
  assert.equal(fetchImpl.seen.length, 2);
  clock.t = start;
});

test('found logos refresh after 30 days and stay served through an outage', async () => {
  const start = clock.t;
  const store = memoryStore();
  const fetchImpl = fakeFetch(reply(200), new Error('network down'));
  const logos = service(fetchImpl, store);
  await logos.getLogo('ticker:AAPL');
  clock.t = start + REFRESH_MS - DAY;
  await logos.getLogo('ticker:AAPL');
  assert.equal(fetchImpl.seen.length, 1);
  clock.t = start + REFRESH_MS + 1;
  const stale = await logos.getLogo('ticker:AAPL');
  assert.equal(fetchImpl.seen.length, 2);
  assert.ok(stale, 'old logo kept when the refresh fails');
  clock.t = start;
});

test('no key: no calls, no logo, no error', async () => {
  const store = memoryStore();
  const fetchImpl = fakeFetch(reply(200));
  const logos = service(fetchImpl, store, { token: '' });
  assert.equal(logos.hasKey(), false);
  assert.equal(await logos.getLogo('ticker:AAPL'), null);
  assert.equal(fetchImpl.seen.length, 0);
});

test('the daily cap stops calls without caching a false "no logo"', async () => {
  const store = memoryStore();
  const fetchImpl = fakeFetch(reply(200));
  const logos = service(fetchImpl, store, { dailyCap: 2 });
  await logos.getLogo('ticker:AAA');
  await logos.getLogo('ticker:BBB');
  assert.equal(await logos.getLogo('ticker:CCC'), null);
  assert.equal(fetchImpl.seen.length, 2);
  assert.equal(store.rows.has('ticker:CCC'), false);
});

test('401/429 pause calls for an hour and cache nothing', async () => {
  const start = clock.t;
  const store = memoryStore();
  const fetchImpl = fakeFetch(reply(429), reply(200));
  const logos = service(fetchImpl, store);
  assert.equal(await logos.getLogo('ticker:AAA'), null);
  assert.equal(await logos.getLogo('ticker:BBB'), null);
  assert.equal(fetchImpl.seen.length, 1, 'paused after 429');
  assert.equal(store.rows.size, 0);
  clock.t = start + 3600 * 1000 + 1;
  assert.ok(await logos.getLogo('ticker:BBB'));
  clock.t = start;
});

test('202 (still generating) is retried after a day, not 30', async () => {
  const start = clock.t;
  const store = memoryStore();
  const fetchImpl = fakeFetch(reply(202), reply(200));
  const logos = service(fetchImpl, store);
  assert.equal(await logos.getLogo('domain:coles.com.au'), null);
  clock.t = start + DAY + 1;
  assert.ok(await logos.getLogo('domain:coles.com.au'));
  assert.equal(fetchImpl.seen.length, 2);
  clock.t = start;
});

test('only small png/jpeg/webp images are stored', async () => {
  const store = memoryStore();
  const logos = service(fakeFetch(reply(200, png(10), 'text/html')), store);
  assert.equal(await logos.getLogo('ticker:AAA'), null);
  const big = service(fakeFetch(reply(200, png(MAX_BYTES + 1))), store);
  assert.equal(await big.getLogo('ticker:BBB'), null);
  assert.equal(store.rows.size, 0);
});

test('invalid keys never reach logo.dev', async () => {
  const fetchImpl = fakeFetch(reply(200));
  const logos = service(fetchImpl, memoryStore());
  assert.equal(await logos.getLogo('domain:localhost'), null);
  assert.equal(await logos.getLogo('ticker:../x'), null);
  assert.equal(fetchImpl.seen.length, 0);
});

// ── Route ───────────────────────────────────────────────────────────────────

function handler(serviceImpl) {
  const router = createLogosRouter({ service: serviceImpl, limiter: (_q, _s, next) => next() });
  const layer = router.stack.find(({ route }) => route?.path === '/v1/logos');
  const stack = layer.route.stack;
  return stack[stack.length - 1].handle;
}
async function get(h, query, session = { userId: 5 }) {
  const out = { status: 200, headers: {}, body: undefined };
  await h({ query, session }, {
    status(c) { out.status = c; return this; },
    set(k, v) { if (typeof k === 'object') Object.assign(out.headers, k); else out.headers[k] = v; return this; },
    json(v) { out.body = v; return this; },
    send(v) { out.body = v; return this; },
  });
  return out;
}

test('GET /v1/logos serves the shared image for a signed-in member', async () => {
  const asked = [];
  const h = handler({ getLogo: async (key) => { asked.push(key); return { contentType: 'image/png', image: Buffer.from('x') }; } });
  const res = await get(h, { kind: 'ticker', q: 'VAS' });
  assert.equal(res.status, 200);
  assert.deepEqual(asked, ['domain:vanguard.com.au']);
  assert.equal(res.headers['Content-Type'], 'image/png');
  assert.match(res.headers['Cache-Control'], /^private, max-age=\d+$/);
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
});

test('GET /v1/logos: 401 signed out, 404 for unknown names and missing logos', async () => {
  const h = handler({ getLogo: async () => null });
  assert.equal((await get(h, { kind: 'ticker', q: 'AAPL' }, {})).status, 401);
  const unknown = await get(h, { kind: 'merchant', q: 'Joe’s Corner Cafe' });
  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.body, { error: 'no_logo' });
  assert.equal((await get(h, { kind: 'domain', q: 'evil.example' })).status, 404);
  assert.equal((await get(h, { kind: ['ticker'], q: 'AAPL' })).status, 404, 'array params rejected');
  assert.equal((await get(h, { kind: 'ticker', q: 'AAPL' })).status, 404);
});

test('GET /v1/logos: a lookup failure answers 404, never 500', async () => {
  const h = handler({ getLogo: async () => { throw new Error('db down'); } });
  const origError = console.error;
  console.error = () => {};
  try {
    assert.equal((await get(h, { kind: 'ticker', q: 'AAPL' })).status, 404);
  } finally {
    console.error = origError;
  }
});
