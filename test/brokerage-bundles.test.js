'use strict';

// HEL-158: placeholder AU bundles for Brokerage > Explore bundles.
const assert = require('node:assert/strict');
const test = require('node:test');

const bundlesModule = import('../client/src/components/maal/services/brokerage/bundles.mjs');

test('has 6 industry and 6 strategy bundles with unique URL-safe slugs', async () => {
  const { BUNDLES } = await bundlesModule;
  assert.equal(BUNDLES.filter((b) => b.section === 'industry').length, 6);
  assert.equal(BUNDLES.filter((b) => b.section === 'strategy').length, 6);
  const slugs = BUNDLES.map((b) => b.slug);
  assert.equal(new Set(slugs).size, slugs.length, 'duplicate slug');
  for (const slug of slugs) assert.match(slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, slug);
});

test('every bundle has 5 to 10 holdings, valid tickers and no duplicates', async () => {
  const { BUNDLES } = await bundlesModule;
  for (const bundle of BUNDLES) {
    assert.ok(bundle.holdings.length >= 5 && bundle.holdings.length <= 10, bundle.slug);
    const tickers = bundle.holdings.map((h) => h.ticker);
    assert.equal(new Set(tickers).size, tickers.length, `duplicate ticker in ${bundle.slug}`);
    for (const { ticker, name } of bundle.holdings) {
      assert.match(ticker, /^[A-Z0-9]{2,4}$/, `${bundle.slug}: ${ticker}`);
      assert.ok(name.trim().length > 0, `${bundle.slug}: ${ticker} has no name`);
    }
    for (const field of ['name', 'description', 'whyText', 'icon', 'colour']) {
      assert.ok(typeof bundle[field] === 'string' && bundle[field].length > 0, `${bundle.slug}.${field}`);
    }
  }
});

test('a ticker always maps to the same company name across bundles', async () => {
  const { BUNDLES } = await bundlesModule;
  const names = new Map();
  for (const { ticker, name } of BUNDLES.flatMap((b) => b.holdings)) {
    if (names.has(ticker)) assert.equal(name, names.get(ticker), ticker);
    else names.set(ticker, name);
  }
});

test('equal weights sum to exactly 100 with a deterministic last-holding remainder', async () => {
  const { BUNDLES, equalWeights, weightedHoldings } = await bundlesModule;
  assert.deepEqual(equalWeights(4), [25, 25, 25, 25]);
  assert.deepEqual(equalWeights(6), [16.66, 16.66, 16.66, 16.66, 16.66, 16.7]);
  assert.deepEqual(equalWeights(7), [14.28, 14.28, 14.28, 14.28, 14.28, 14.28, 14.32]);
  assert.deepEqual(equalWeights(0), []);
  for (let n = 1; n <= 10; n += 1) {
    const cents = equalWeights(n).reduce((sum, w) => sum + Math.round(w * 100), 0);
    assert.equal(cents, 10000, `n=${n}`);
  }
  for (const bundle of BUNDLES) {
    const rows = weightedHoldings(bundle);
    assert.equal(rows.reduce((sum, r) => sum + Math.round(r.weight * 100), 0), 10000, bundle.slug);
  }
});

test('bundle copy stays education-only', async () => {
  const { BUNDLES, BUNDLE_SECTIONS } = await bundlesModule;
  const banned = [/you should/i, /buy/i, /guaranteed/i, /returns/i];
  const texts = [
    ...BUNDLES.flatMap((b) => [b.name, b.description, b.whyText]),
    ...BUNDLE_SECTIONS.flatMap((s) => [s.label, s.intro]),
  ];
  for (const text of texts) {
    for (const pattern of banned) assert.doesNotMatch(text, pattern, text);
  }
});

test('bundleBySlug finds known slugs and returns null otherwise', async () => {
  const { bundleBySlug, tickerInitials } = await bundlesModule;
  assert.equal(bundleBySlug('asx-miners')?.name, 'ASX Miners');
  assert.equal(bundleBySlug('nope'), null);
  assert.equal(tickerInitials('S32'), 'S3');
});
