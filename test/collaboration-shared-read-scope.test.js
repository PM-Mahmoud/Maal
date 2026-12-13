'use strict';
// Aikido: a tax_export-only grantee must not reach the documents listing via
// the generic GET /v1/collaboration/shared/:owner/:scope route, and an unknown
// scope must stop after the 404 instead of carrying on.
const test = require('node:test');
const assert = require('node:assert/strict');

const dbPath = require.resolve('../db/collaboration');
const calls = [];
let grantedScopes = [];
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: new Proxy({
    getReadAccess: async (requesterId, ownerId, scope) => { calls.push(['getReadAccess', scope]); return grantedScopes.includes(scope) ? { scopes: grantedScopes } : null; },
    listDocuments: async () => { calls.push(['listDocuments']); return [{ id: 1, filename: 'secret.pdf' }]; },
    listSharedTransactions: async () => { calls.push(['listSharedTransactions']); return []; },
  }, { get: (t, k) => (k in t ? t[k] : async () => { calls.push([String(k)]); return null; }) }),
};
const { sharedReadHandler } = require('../services/collaboration');

function call(scope) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200, headersSent: false,
      status(c) { this.statusCode = c; return this; },
      json(b) { if (this.headersSent) throw new Error('response sent twice'); this.headersSent = true; resolve({ status: this.statusCode, body: b }); return this; },
      setHeader() {}, send() {},
    };
    sharedReadHandler({ session: { userId: 2 }, params: { ownerUserId: '7', scope }, query: {} }, res);
  });
}

test('tax_export-only grantee gets 404 on the generic route, never the documents list', async () => {
  grantedScopes = ['tax_export'];
  calls.length = 0;
  for (const scope of ['tax_export', 'TAX_EXPORT']) {
    const r = await call(scope);
    assert.equal(r.status, 404);
    assert.equal(r.body.documents, undefined);
  }
  assert.ok(!calls.some(([n]) => n === 'listDocuments'));
});

test('unknown scope stops at the 404', async () => {
  grantedScopes = ['documents'];
  calls.length = 0;
  const r = await call('nope');
  assert.equal(r.status, 404);
  assert.equal(calls.length, 0);
});

test('documents grantee still gets the documents list; others are refused', async () => {
  grantedScopes = ['documents'];
  const ok = await call('documents');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.documents.length, 1);
  grantedScopes = ['overview'];
  const no = await call('documents');
  assert.equal(no.status, 403);
});
