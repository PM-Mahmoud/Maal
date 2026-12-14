'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const owner = 17;
const recordId = 28;
const calls = [];
let result = { rows: [], rowCount: 0 };
global.__maalPool = { query: async (sql, params) => {
  calls.push({ sql, params });
  return result;
} };

const onboarding = require('../db/onboarding');
const advisor = require('../db/advisor');
const radar = require('../db/radar');
const linked = require('../db/linked_accounts');
const recurring = require('../db/recurring-items');
const research = require('../db/research');
const onboardingRedirect = require('../routes/onboarding-redirect');

function assertOwnerBinding() {
  const { sql, params } = calls.at(-1);
  const predicate = sql.match(/\buser_id\s*=\s*\$(\d+)/);
  assert.ok(predicate, 'SQL operation must have an explicit owner predicate');
  assert.equal(params[Number(predicate[1]) - 1], owner);
}

test('onboarding store binds the caller to every session and answer operation', async () => {
  result = { rows: [], rowCount: 0 };
  assert.equal(await onboarding.getResponseByStep(recordId, owner, 1), null);
  assertOwnerBinding();
  assert.deepEqual(await onboarding.getResponsesBySession(recordId, owner), []);
  assertOwnerBinding();
  assert.equal(await onboarding.getFullProfileByUserId(owner), null);
  assertOwnerBinding();
  await onboarding.markResponseComplete(recordId, owner);
  assertOwnerBinding();
  await onboarding.updateSessionStep(recordId, owner, 2);
  assertOwnerBinding();
  assert.equal(await onboarding.completeSession(recordId, owner), false);
  assertOwnerBinding();
  assert.equal(await onboarding.upsertResponse(recordId, owner, 1, { role: 'Analyst' }), null);
  assertOwnerBinding();
});

test('retired onboarding pages redirect to welcome without reading the database', () => {
  const { route } = onboardingRedirect.stack[0];
  assert.deepEqual(route.path, ['/', '/*']);
  assert.equal(route.methods.get, true);
  const queriesBefore = calls.length;
  route.stack[0].handle({}, {
    redirect(code, target) {
      assert.equal(code, 301);
      assert.equal(target, '/welcome');
    },
  });
  assert.equal(calls.length, queriesBefore);
});

test('associated rows and worker writes bind their owner in SQL', async () => {
  result = { rows: [], rowCount: 0 };
  const operations = [
    () => advisor.appendMessage(recordId, owner, 'user', 'Hello'),
    () => radar.recordRun(recordId, owner, { result: 'Done', alerted: false }),
    () => radar.logEvent(recordId, owner, false, 'Done'),
    () => research.completeReport(recordId, owner, 'Done', []),
    () => research.failReport(recordId, owner, 'Failed'),
    () => research.setJobPhase(recordId, owner, 'gather'),
    () => research.completeJob(recordId, owner, recordId, {}),
    () => research.failJob(recordId, owner, 'Failed'),
    () => linked.updateAccountStatus(recordId, owner, 'active'),
    () => recurring.createRecurringItem(owner, { transaction_id: String(recordId) }),
  ];
  for (const operation of operations) {
    await operation();
    assertOwnerBinding();
  }
});

test('manual radar batch lookup is scoped to active watches of the owner and bounded in SQL', async () => {
  result = { rows: [{ id: recordId }], rowCount: 1 };
  assert.deepEqual(await radar.listActiveRadarIds(owner, 7), [recordId]);
  assertOwnerBinding();
  assert.match(calls.at(-1).sql, /\bactive\s*=\s*true\b/i);
  assert.match(calls.at(-1).sql, /\bLIMIT \$2\b/);
  assert.deepEqual(calls.at(-1).params, [owner, 7]);
});
