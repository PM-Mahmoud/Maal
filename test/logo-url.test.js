'use strict';
// HEL-320: which /api/v1/logos request each screen makes (client/src/lib/logo-url.mjs).
const assert = require('assert');
const { resolveLogoKey } = require('../lib/logo-keys');

(async () => {
  const { logoRequest, logoUrl } = await import('../client/src/lib/logo-url.mjs');

  // Holdings: ASX listings keep their suffix; bare tickers take exchange=ASX only when told.
  assert.deepEqual(logoRequest('stock', 'BHP.AX'), { kind: 'ticker', q: 'BHP.AX' });
  assert.deepEqual(logoRequest('etf', 'vas.ax'), { kind: 'ticker', q: 'VAS.AX' });
  assert.deepEqual(logoRequest('stock', 'CBA', 'ASX'), { kind: 'ticker', q: 'CBA', exchange: 'ASX' });
  assert.deepEqual(logoRequest('stock', 'CBA.AX', 'ASX'), { kind: 'ticker', q: 'CBA.AX' });
  assert.deepEqual(logoRequest('stock', 'ASX:CBA', 'ASX'), { kind: 'ticker', q: 'ASX:CBA' });
  assert.deepEqual(logoRequest('stock', 'AAPL', 'NASDAQ'), { kind: 'ticker', q: 'AAPL' });
  // Coins go to the crypto lookup, never the ticker one; quote suffixes drop.
  assert.deepEqual(logoRequest('crypto', 'BTC'), { kind: 'crypto', q: 'BTC' });
  assert.deepEqual(logoRequest('crypto', 'eth-aud'), { kind: 'crypto', q: 'ETH' });
  assert.deepEqual(logoRequest('crypto', 'LINK'), { kind: 'crypto', q: 'LINK' });
  // ISINs from any class; managed-fund APIR codes have no lookup.
  assert.deepEqual(logoRequest('managed_fund', 'AU000000VAS1'), { kind: 'isin', q: 'AU000000VAS1' });
  assert.equal(logoRequest('managed_fund', 'VAN0002AU'), null);
  // Only the known merchant in a description is sent, never the description.
  assert.deepEqual(logoRequest('merchant', 'WOOLWORTHS METRO 1234 Card xx9409'), { kind: 'merchant', q: 'woolworths' });
  for (const text of ['Angel Mohr', "Transfer to Thomas's NetBank, Monthly Rent", 'x'.repeat(201)]) assert.equal(logoRequest('merchant', text), null, text);
  // Nothing to look up.
  for (const [k, v] of [['stock', ''], ['stock', null], ['other', undefined], ['stock', 'NOT A TICKER'], ['crypto', '$'], ['merchant', 'x'.repeat(201)]]) {
    assert.equal(logoRequest(k, v), null, `${k} ${v}`);
  }

  // URLs are same-origin and encoded.
  assert.equal(logoUrl(logoRequest('stock', 'CBA', 'ASX')), '/api/v1/logos?kind=ticker&q=CBA&exchange=ASX');
  assert.equal(logoUrl(logoRequest('merchant', 'UBER *EATS & CO')), '/api/v1/logos?kind=merchant&q=uber+eats');
  assert.equal(logoUrl(null), null);

  // Every request the screens make resolves to a server cache key.
  const cases = [['stock', 'BHP.AX'], ['etf', 'VAS.AX'], ['stock', 'CBA', 'ASX'], ['stock', 'ASX:CBA'], ['stock', 'AAPL'], ['crypto', 'btc-aud'], ['managed_fund', 'AU000000VAS1'], ['merchant', 'Netflix.com Melbourne'], ...Object.keys(require('../lib/logo-keys').MERCHANT_DOMAINS).map((k) => ['merchant', k])];
  for (const [k, v, ex] of cases) {
    const r = logoRequest(k, v, ex);
    assert.ok(resolveLogoKey(r.kind, r.q, r.exchange), `${k} ${v} resolves on the server`);
  }
  assert.equal(resolveLogoKey('ticker', 'CBA', 'ASX'), 'ticker:CBA.AX');
  assert.equal(resolveLogoKey('crypto', logoRequest('crypto', 'BTC').q), 'crypto:BTC');

  console.log('logo-url tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
