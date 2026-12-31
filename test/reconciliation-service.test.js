const assert = require('assert');
const {
  createAdjustmentHandler,
  createListReconciliationsHandler,
  createReconciliationService,
} = require('../services/reconciliation');

(async () => {
  let saved;
  const reconcile = createReconciliationService({
    loadReconciliationInputs: async (userId) => {
      assert.equal(userId, 7);
      return {
        accounts: [
          { account_reference: 'bank:a1', balance: 120 },
          { account_reference: 'bank:a2', balance: 50 },
        ],
        transactions: [
          { account_reference: 'bank:a1', transaction_id: 1, amount: 10, balance_after: 100, post_date: '2026-07-01' },
          { account_reference: 'bank:a1', transaction_id: 2, amount: 20, balance_after: 120, post_date: '2026-07-02' },
        ],
      };
    },
    listAdjustments: async () => [],
    saveReconciliations: async (userId, results, tolerance) => { saved = { userId, results, tolerance }; },
  });
  const results = await reconcile(7);
  assert.deepStrictEqual(results.map((row) => row.status), ['matched', 'insufficient_data']);
  assert.equal(saved.userId, 7);
  assert.equal(saved.tolerance, 0.01);
  assert.deepStrictEqual(saved.results, results);

  const incompleteResults = await reconcile(7, { evidenceComplete: false });
  assert.deepStrictEqual(
    incompleteResults.map((row) => row.status),
    ['insufficient_data', 'insufficient_data']
  );

  let queriedUserId;
  const handler = createListReconciliationsHandler({
    listReconciliations: async (userId) => {
      queriedUserId = userId;
      return [{ account_reference: 'bank:owned' }];
    },
  });
  const response = () => ({
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });
  const unauthenticated = response();
  await handler({ session: {} }, unauthenticated);
  assert.equal(unauthenticated.statusCode, 401);
  const authenticated = response();
  await handler({ session: { userId: 91 } }, authenticated);
  assert.equal(queriedUserId, 91);
  assert.deepStrictEqual(authenticated.body, {
    reconciliations: [{ account_reference: 'bank:owned' }],
  });

  // Before 8 am in Perth it is still yesterday in UTC, and today must be accepted.
  const RealDate = Date;
  global.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : ['2026-12-22T22:00:00Z'])); }
  };
  try {
    const saved = [];
    const adjust = createAdjustmentHandler({ createAdjustment: async (userId, entry) => { saved.push([userId, entry.effectiveAt]); return entry; } });
    const send = async (effective_at) => {
      const res = response();
      await adjust({ session: { userId: 91 }, params: { accountReference: 'bank:owned' }, body: { amount: 5, reason: 'Bank fee', effective_at } }, res);
      return res.statusCode;
    };
    assert.equal(await send('2026-12-23'), 201);
    assert.equal(await send('2026-12-24'), 400);
    assert.deepStrictEqual(saved, [[91, '2026-12-23']]);
  } finally { global.Date = RealDate; }
  console.log('✓ reconciliation service groups transactions by user-scoped account');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
