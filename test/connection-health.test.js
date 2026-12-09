const assert = require('assert');
const {
  errorStatus,
  summarizeConnections,
  createConnectionHealthHandler,
} = require('../services/connection-health');

(async () => {
  assert.equal(errorStatus(Object.assign(new Error('Forbidden'), { status: 403 })),
    'reauthorization_required');
  assert.equal(errorStatus(Object.assign(new Error('Invalid API key'), { status: 401 })),
    'degraded');
  assert.equal(errorStatus(new Error('Consent has expired')), 'reauthorization_required');
  assert.equal(errorStatus(new Error('Provider timeout')), 'degraded');

  const now = new Date('2026-07-30T00:00:00Z');
  assert.equal(summarizeConnections([{ status: 'active' }], now).status, 'healthy');
  assert.equal(summarizeConnections([{
    status: 'active', consentExpiresAt: '2026-08-03T00:00:00Z',
  }], now).status, 'expiring');
  assert.equal(summarizeConnections([{
    status: 'active', consentExpiresAt: '2026-07-29T00:00:00Z',
  }], now).status, 'reauthorization_required');
  assert.equal(summarizeConnections([{ status: 'invalid' }], now).status,
    'reauthorization_required');
  assert.equal(summarizeConnections([
    { id: 'old', status: 'deleted', consentExpiresAt: '2026-07-01T00:00:00Z' },
    { id: 'current', status: 'active', consentExpiresAt: '2027-07-01T00:00:00Z' },
  ], now).status, 'healthy');

  const handler = createConnectionHealthHandler({
    getHealth: async (userId, provider) => ({
      provider, status: userId === 7 ? 'expiring' : 'healthy',
    }),
  });
  const response = () => {
    const state = { code: 200, body: null };
    return {
      state,
      status(code) { state.code = code; return this; },
      json(body) { state.body = body; return this; },
    };
  };
  const unauthenticated = response();
  await handler({ session: {}, query: { provider: 'fake-bank' } }, unauthenticated);
  assert.equal(unauthenticated.state.code, 401);
  const noProvider = response();
  await handler({ session: { userId: 7 }, query: {} }, noProvider);
  assert.equal(noProvider.state.code, 400);
  const expiring = response();
  await handler({ session: { userId: 7 }, query: { provider: 'fake-bank' } }, expiring);
  assert.equal(expiring.state.body.connection_health.status, 'expiring');
  assert.equal(expiring.state.body.connection_health.provider, 'fake-bank');

  console.log('✓ connection health classifies provider and consent states');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
