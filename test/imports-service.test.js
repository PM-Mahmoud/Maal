const assert = require('assert');
const { createGetImportRunHandler, requestKey } = require('../services/imports');

function response() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

(async () => {
  const db = {
    getImportRunForUser: async (id, userId) => (
      id === '3' && userId === 42 ? { id: 3, status: 'running' } : null
    ),
  };

  const getRun = createGetImportRunHandler(db);
  const found = response();
  await getRun({ session: { userId: 42 }, params: { id: '3' } }, found);
  assert.equal(found.body.import_run.status, 'running');
  const hidden = response();
  await getRun({ session: { userId: 7 }, params: { id: '3' } }, hidden);
  assert.equal(hidden.statusCode, 404, 'another user cannot read the run');
  const anonymous = response();
  await getRun({ session: {}, params: { id: '3' } }, anonymous);
  assert.equal(anonymous.statusCode, 401);

  assert.equal(requestKey({ get: (name) => (name === 'Idempotency-Key' ? 'request-123' : null) }), 'request-123');
  assert.match(requestKey({ get: () => null }), /^[0-9a-f-]{36}$/, 'a key is generated when none is supplied');
  assert.equal(requestKey({ get: () => 'x'.repeat(300) }).length, 200, 'supplied keys are capped');

  console.log('✓ import run lookup is idempotent-keyed and tenant-scoped');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
