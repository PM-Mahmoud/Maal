'use strict';

const assert = require('assert');
const { validateProviderAdapter, createProviderRegistry } = require('../lib/provider-adapter-contract');

// A small inline fake adapter: the contract is provider-neutral, so it is
// tested without importing any real provider.
const fake = {
  manifest: {
    id: 'fake-bank',
    name: 'Fake Bank Feed',
    region: 'AU',
    scopes: ['accounts:read', 'balances:read', 'transactions:read', 'holdings:read'],
    capabilities: ['holdings'],
  },
  isConfigured: () => true,
  getAuthorizationUrl: () => 'https://example.invalid/authorise',
  exchangeAuthorizationCode: async () => ({}),
  refreshTokens: async () => ({}),
  getAccounts: async () => [],
  getTransactions: async () => [],
  getBalance: async () => ({}),
  getHoldings: async () => [],
};

const manifest = validateProviderAdapter(fake);
assert.deepStrictEqual(manifest.scopes, ['accounts:read', 'balances:read', 'transactions:read', 'holdings:read']);
assert.equal(createProviderRegistry([fake]).get('fake-bank').manifest.region, 'AU');
assert.equal(createProviderRegistry([fake]).get('missing'), null);
assert.throws(() => validateProviderAdapter({ manifest: { id: 'bad', name: 'Bad', region: 'AU', scopes: ['read'] } }), /missing isConfigured/);
assert.throws(() => validateProviderAdapter({
  ...fake,
  getHoldings: undefined,
  manifest: { ...fake.manifest, id: 'missing-holdings' },
}), /declares holdings but is missing getHoldings/);
assert.throws(() => createProviderRegistry([fake, fake]), /Duplicate provider/);

console.log('✓ provider adapters declare scopes and satisfy the durable ingestion contract');
