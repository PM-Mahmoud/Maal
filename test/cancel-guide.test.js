'use strict';

// test/cancel-guide.test.js
// HEL-312: the "How to cancel" guide. Checks that merchant names from bank
// feeds match the right guide entry deterministically, that an unchecked entry
// never shows, and that shared/cancel-guide.json itself is valid.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
}

const FIXTURE = [
  { id: 'amazon', name: 'Amazon', match: ['amazon'], url: 'https://example.com/a', steps: ['a', 'b'], reviewed: '2026-12-20' },
  { id: 'amazon-prime', name: 'Amazon Prime', match: ['amazon prime', 'amznprimeau'], url: 'https://example.com/p', steps: ['a', 'b'], reviewed: '2026-12-20' },
  { id: 'netflix', name: 'Netflix', match: ['netflix'], url: 'https://example.com/n', steps: ['a', 'b'], reviewed: '2026-12-20' },
  { id: 'stan', name: 'Stan', match: ['stan com au'], url: 'https://example.com/s', steps: ['a', 'b'], reviewed: '2026-12-20' },
  { id: 'unchecked', name: 'Unchecked', match: ['unchecked tv'], url: 'https://example.com/u', steps: ['a', 'b'], reviewed: null },
];

(async () => {
  const m = await import('../shared/cancel-guide.mjs');
  const guide = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'shared', 'cancel-guide.json'), 'utf8'));
  console.log('\ncancel-guide');

  await test('normaliseMerchant lower-cases and collapses punctuation', () => {
    assert.equal(m.normaliseMerchant('NETFLIX.COM  Sydney'), 'netflix com sydney');
    assert.equal(m.normaliseMerchant('Déezer*Premium'), 'deezer premium');
    assert.equal(m.normaliseMerchant(null), '');
  });

  await test('bank descriptors match on whole words', () => {
    assert.equal(m.findCancelGuide('NETFLIX.COM', FIXTURE).id, 'netflix');
    assert.equal(m.findCancelGuide('STAN.COM.AU SYDNEY', FIXTURE).id, 'stan');
    assert.equal(m.findCancelGuide('AMZNPRIMEAU MEMBERSHIP', FIXTURE).id, 'amazon-prime');
  });

  await test('a word inside another word does not match', () => {
    assert.equal(m.findCancelGuide('Standard Plumbing', FIXTURE), null);
    assert.equal(m.findCancelGuide('Netflixer Pty Ltd', FIXTURE), null);
  });

  await test('the longest keyword wins, whatever the entry order', () => {
    assert.equal(m.findCancelGuide('Amazon Prime AU', FIXTURE).id, 'amazon-prime');
    assert.equal(m.findCancelGuide('Amazon Prime AU', [...FIXTURE].reverse()).id, 'amazon-prime');
    assert.equal(m.findCancelGuide('Amazon Marketplace', FIXTURE).id, 'amazon');
  });

  await test('entries without a reviewed date never match', () => {
    assert.equal(m.findCancelGuide('Unchecked TV', FIXTURE), null);
  });

  await test('no merchant or no entries gives null', () => {
    assert.equal(m.findCancelGuide('', FIXTURE), null);
    assert.equal(m.findCancelGuide('Netflix', null), null);
    assert.equal(m.findCancelGuide('Woolworths Metro', FIXTURE), null);
  });

  await test('validateCancelGuide catches bad entries', () => {
    const errs = m.validateCancelGuide([
      { id: 'x', name: 'X', match: ['Bad Case'], url: 'http://x.com', steps: ['one'], reviewed: '20-12-2026' },
      { id: 'y', name: 'Y', match: ['shared kw'], url: 'https://y.com', steps: ['a', 'b'], reviewed: '2026-12-20' },
      { id: 'z', name: 'Z', match: ['shared kw'], url: 'https://z.com', steps: ['a', 'b'], reviewed: '2026-12-20' },
    ]);
    for (const want of ['must be written normalised', 'url must be https', 'needs 2 to 4 steps', 'reviewed must be', 'also belongs to y']) {
      assert.ok(errs.some((e) => e.includes(want)), `expected an error containing "${want}", got ${JSON.stringify(errs)}`);
    }
  });

  await test('shared/cancel-guide.json is valid', () => {
    assert.ok(Array.isArray(guide.entries), 'entries array');
    assert.deepStrictEqual(m.validateCancelGuide(guide.entries), []);
  });

  await test('every guide entry links to its merchant, not a third-party guide', () => {
    for (const e of guide.entries) {
      assert.ok(Array.isArray(e.domains) && e.domains.length, `${e.id}: list the merchant's own domains`);
      const host = new URL(e.url).hostname;
      assert.ok(e.domains.some((d) => host === d || host.endsWith(`.${d}`)), `${e.id}: ${host} is not one of ${e.domains.join(', ')}`);
    }
  });

  await test('each guide entry matches its own name', () => {
    for (const e of guide.entries) {
      const hit = m.findCancelGuide(e.match[0], guide.entries);
      assert.equal(hit && hit.id, e.id, `${e.match[0]} → ${hit && hit.id}`);
    }
  });

  await test('common bank descriptors find the right merchant in the real guide', () => {
    const cases = {
      'NETFLIX.COM': 'netflix', 'SPOTIFY P2F3A1': 'spotify', 'APPLE.COM/BILL': 'apple', 'GOOGLE *YouTubePremium': 'youtube-premium',
      'Xbox Game Pass Ultimate': 'xbox', 'MICROSOFT*XBOX': null, 'DOORDASH*SUSHI HUB': null, 'KINDLE SVCS': null, 'OPENAI *API': null, 'Microsoft*Microsoft 365 P': 'microsoft-365', 'AMZNPRIMEAU MEMBERSHIP': 'amazon-prime',
      'PARAMOUNT+': 'paramount-plus', 'DISNEY PLUS': 'disney-plus', 'CLAUDE.AI SUBSCRIPTION': 'claude', 'Telstra Corp': 'telstra',
      'Anytime Fitness Bondi': 'anytime-fitness', 'HelloFresh AU': 'hellofresh', 'STAN.COM.AU SYDNEY': 'stan', 'FOXTEL NOW': 'foxtel-now', 'Foxtel Management': 'foxtel', 'KAYO SPORTS': 'kayo', 'CRUNCHYROLL*MEMBERSHIP': 'crunchyroll', 'F45 TRAINING CHATSWOOD': 'f45', 'The Australian Ballet': null, 'Amazon Marketplace': null, 'Woolworths': null, 'Calm Cafe': null,
    };
    for (const [desc, want] of Object.entries(cases)) {
      const hit = m.findCancelGuide(desc, guide.entries);
      assert.equal(hit ? hit.id : null, want, `${desc} → ${hit && hit.id}`);
    }
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})();
