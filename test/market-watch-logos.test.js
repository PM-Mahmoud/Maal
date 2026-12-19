'use strict';
// HEL-320: Market watch passes no third-party logo URL to the browser. Screens
// load logos from HelloMaal's own /api/v1/logos (routes/logos.js) instead of
// Finnhub's image host or a site-icon service.
const assert = require('assert');

process.env.FINNHUB_API_KEY = 'test-key-not-real';
global.fetch = async () => ({
  ok: true,
  json: async () => ({ name: 'Apple Inc', logo: 'https://static2.finnhub.io/file/logo/AAPL.png', weburl: 'https://www.apple.com/', exchange: 'NASDAQ', currency: 'USD' }),
});

const sources = require('../lib/market-watch-sources');

(async () => {
  assert.equal(sources.siteIcon, undefined, 'the site-icon fallback is gone');
  const p = await sources.getProfile('AAPL');
  assert.equal(p.name, 'Apple Inc');
  assert.ok(!('logo' in p), 'profile carries no logo URL');
  assert.ok(!JSON.stringify(p).includes('finnhub.io/file'), 'no Finnhub image URL');
  assert.ok(!JSON.stringify(p).includes('google.com/s2'), 'no site-icon URL');
  const names = await sources.enrich(['AAPL']);
  assert.deepEqual(names.get('AAPL'), { name: 'Apple Inc' });
  console.log('market-watch-logos tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
