'use strict';
// The daily refresh, and withdrawing consents before a member's data is erased.
// No database, no provider, no timers left running.

const assert = require('assert');
const scheduler = require('../services/bankfeed-refresh-scheduler');
const { revokeAllConsents, forgetMember } = require('../services/bankfeed-consents');
const { deleteAccount } = require('../services/account-deletion');
const { resetUserData } = require('../services/data-reset');

const quiet = { error() {}, log() {} };

function sweepDeps(extra = {}) {
  const queued = [];
  const refreshed = [];
  return {
    wakeImports: () => {},
    queued,
    refreshed,
    connectionStore: { listDueForRefresh: async (provider, emails) => { assert.deepStrictEqual(emails, ['a@b.test']); return [{ user_id: 7, provider_user_id: 'eu_7' }]; } },
    imports: { enqueueImportRun: async (userId, options) => { queued.push([userId, options]); return { run: {} }; } },
    adapterFor: (provider) => (provider === 'bankfeed-a'
      ? { isConfigured: () => true, requestRefresh: async (c) => { refreshed.push(c.provider_user_id); return true; } } : {}),
    isEnabled: () => true,
    testEmails: () => ['a@b.test'],
    now: () => new Date('2026-12-23T17:00:00Z'),
    ...extra,
  };
}

(async () => {
  assert.equal(scheduler.start({ env: { NODE_ENV: 'development' } }), false);
  assert.equal(scheduler.start({ env: { NODE_ENV: 'production' }, run: () => {} }), true);
  scheduler.stop();

  // Allow-listed members only, one import per Sydney day (17:00Z is already the 24th there).
  let deps = sweepDeps();
  assert.deepStrictEqual(await scheduler.sweep(deps), { queued: 1, refreshed: 1, failed: 0 });
  assert.deepStrictEqual(deps.refreshed, ['eu_7']);
  assert.deepStrictEqual(deps.queued, [[7, { provider: 'bankfeed-a', requestKey: 'daily:2026-12-24', jobType: 'bankfeed_a_import' }]]);

  // Flag off: nothing is read or queued.
  deps = sweepDeps({ isEnabled: () => false, connectionStore: { listDueForRefresh: async () => { throw new Error('must not query'); } } });
  assert.deepStrictEqual(await scheduler.sweep(deps), { queued: 0, refreshed: 0, failed: 0 });

  // A failed refresh request still queues the import.
  const error = console.error;
  console.error = () => {};
  try {
    deps = sweepDeps({ adapterFor: (p) => (p === 'bankfeed-a' ? { isConfigured: () => true, requestRefresh: async () => { throw new Error('down'); } } : {}) });
    assert.deepStrictEqual(await scheduler.sweep(deps), { queued: 1, refreshed: 0, failed: 0 });
  } finally { console.error = error; }

  // Consents are withdrawn for this member's connections; adapters without the step are skipped.
  const revoked = [];
  const consentDeps = {
    log: quiet,
    connectionStore: { deleteConnection: async (u, p) => { revoked.push(`row ${u} ${p}`); }, listProviderUsers: async (userId) => { assert.equal(userId, 7); return [{ provider: 'bankfeed-a', provider_user_id: 'eu_7' }, { provider: 'bankfeed-b', provider_user_id: 'x' }]; } },
    adapterFor: (p) => (p === 'bankfeed-a' ? { revokeConsent: async (c) => { revoked.push(c.provider_user_id); return 2; }, deleteEndUser: async (c) => { revoked.push(`forget ${c.provider_user_id}`); } } : {}),
  };
  assert.equal(await revokeAllConsents(7, consentDeps), 2);
  assert.deepStrictEqual(revoked, ['eu_7', 'row 7 bankfeed-a'], 'the app then shows the bank as disconnected');
  await forgetMember(7, consentDeps);
  assert.equal(revoked.at(-1), 'forget eu_7');
  const failing = () => revokeAllConsents(7, { ...consentDeps, adapterFor: () => ({ revokeConsent: async () => { throw new Error('down'); } }) });
  await assert.rejects(failing, (e) => e.code === 'bank_consent_failed');

  // If a consent cannot be withdrawn, neither account deletion nor a reset erases anything.
  const statements = [];
  const pool = {
    query: async (sql) => { statements.push(sql); return { rows: /stripe_customer_id/.test(sql) ? [{ stripe_customer_id: null }] : [] }; },
    connect: async () => { throw new Error('must not start erasing'); },
  };
  // The membership is still there too.
  await assert.rejects(() => deleteAccount(7, { pool: { query: async () => ({ rows: [{ stripe_customer_id: 'cus' }] }) }, stripe: { subscriptions: { list: async () => { throw new Error('billing touched'); } } }, revokeBankConsents: failing, log: quiet }), (e) => e.code === 'bank_consent_failed');
  await assert.rejects(() => deleteAccount(7, { pool, stripe: null, storage: null, revokeBankConsents: failing, log: quiet }), (e) => e.code === 'bank_consent_failed');
  await assert.rejects(() => resetUserData(7, { pool, storage: null, revokeBankConsents: failing, log: quiet }), (e) => e.code === 'bank_consent_failed');
  assert.ok(!statements.some((sql) => /DELETE/.test(sql)));

  // The provider's record goes last, and before the account row that points to it.
  const order = [];
  await deleteAccount(7, {
    pool: { query: async (sql) => { if (/^DELETE FROM users/.test(sql)) order.push('user'); return { rows: [{ stripe_customer_id: null }].slice(/vault_files/.test(sql) ? 1 : 0) }; } },
    stripe: null, storage: null, log: quiet,
    revokeBankConsents: async () => { order.push('consents'); }, forgetBankMember: async () => { order.push('provider record'); },
  });
  assert.deepStrictEqual(order, ['consents', 'provider record', 'user']);

  console.log('✓ bank feeds refresh daily and consents are withdrawn before erasure');
})().catch((e) => { console.error(e); process.exit(1); });
