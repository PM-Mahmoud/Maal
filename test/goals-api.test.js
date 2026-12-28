'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const goalsDb = require('../db/goals');
const router = require('../routes/api');

const post = router.stack.find(({ route }) => route?.path === '/v1/goals' && route.methods.post).route.stack[0].handle;

async function postGoal(body, userId = 7) {
  let status = 200;
  let data;
  await post({ session: { userId }, body }, {
    status(code) { status = code; return this; },
    json(value) { data = value; },
  });
  return { status, data };
}

test('POST goals rejects unknown fields before either write and preserves session-scoped upserts', async (t) => {
  const goal = { name: 'Trip', target_amount: 5000 };
  const create = t.mock.method(goalsDb, 'createGoal', async () => goal);
  const update = t.mock.method(goalsDb, 'updateGoal', async () => goal);

  assert.deepEqual(await postGoal({ ...goal, foo: 1, user_id: 3 }), {
    status: 400,
    data: { error: 'Unknown fields on goals.', unknown_fields: ['foo', 'user_id'] },
  });
  assert.equal((await postGoal({ ...goal, id: 22, foo: 1 })).status, 400);
  assert.equal(create.mock.callCount(), 0);
  assert.equal(update.mock.callCount(), 0);

  assert.deepEqual(await postGoal(goal), { status: 200, data: goal });
  assert.deepEqual(create.mock.calls[0].arguments, [7, goal]);
  const edit = { ...goal, id: 22, source_type: 'manual', current_amount: 25 };
  assert.deepEqual(await postGoal(edit), { status: 200, data: goal });
  assert.deepEqual(update.mock.calls[0].arguments, [22, 7, edit]);
});

const patch = router.stack.find(({ route }) => route?.path === '/v1/goals/:id' && route.methods.patch).route.stack[0].handle;

async function call(handle, req) {
  let status = 200;
  let data;
  await handle(req, {
    status(code) { status = code; return this; },
    json(value) { data = value; },
  });
  return { status, data };
}

test('goals accept the Goals page fields and check an account belongs to the member', async (t) => {
  const goal = { id: 5, name: 'Emergency fund' };
  const create = t.mock.method(goalsDb, 'createGoal', async () => goal);
  const update = t.mock.method(goalsDb, 'updateGoal', async () => goal);
  t.mock.method(goalsDb, 'listGoalAccounts', async (userId) => (userId === 7 ? [{ key: 'cash:12' }] : []));

  const body = {
    name: 'Emergency fund', category: 'emergency', source_type: 'account', source_ref: 'cash:12',
    target_amount: 25200, monthly_amount: 900, owner: 'shared', show_in_forecast: true, target_date: '2027-06-30',
  };
  assert.equal((await postGoal(body)).status, 200);
  assert.deepEqual(create.mock.calls[0].arguments, [7, body]);

  // Someone else's account (or a made-up key) is refused before any write.
  assert.deepEqual(await postGoal({ ...body, source_ref: 'cash:99' }), { status: 400, data: { error: 'Choose an account.' } });
  assert.equal((await postGoal({ ...body, source_ref: 'cash:12' }, 8)).status, 400);
  assert.equal((await postGoal({ ...body, source_ref: 'users:1' })).status, 400);
  assert.equal((await postGoal({ ...body, owner: 'boss' })).status, 400);
  assert.equal((await postGoal({ ...body, monthly_amount: -5 })).status, 400);
  assert.equal((await postGoal({ ...body, target_date: 'soon' })).status, 400);
  assert.equal(create.mock.callCount(), 1);

  // PATCH: archive / reached / monthly amount, unknown fields refused.
  assert.equal((await call(patch, { session: { userId: 7 }, params: { id: '5' }, body: { archived: true } })).status, 200);
  assert.deepEqual(update.mock.calls[0].arguments, ['5', 7, { archived: true }]);
  const bad = await call(patch, { session: { userId: 7 }, params: { id: '5' }, body: { user_id: 3 } });
  assert.equal(bad.status, 400);
  assert.equal((await call(patch, { session: {}, params: { id: '5' }, body: {} })).status, 401);
  assert.equal(update.mock.callCount(), 1);
});

test('normalize: new fields, baseline per source, archive and reached dates', () => {
  const fin = { cash: 43210, accounts: { 'cash:12': 18900, 'debt:3': 18200 }, categories: { 'Home deposit': 500 } };
  const a = goalsDb.normalize({ name: ' Fund ', source_type: 'account', source_ref: 'cash:12', monthly_amount: '900.456', owner: 'x' }, fin, { isCreate: true });
  assert.equal(a.name, 'Fund');
  assert.equal(a.baseline_amount, 18900);
  assert.equal(a.monthly_amount, 900.46);
  assert.equal(a.owner, 'me');
  assert.equal(a.show_in_forecast, false);
  assert.equal(a.archived_at, null);

  const debt = goalsDb.normalize({ name: 'HECS', source_type: 'account', source_ref: 'debt:3' }, fin, { isCreate: true });
  assert.equal(debt.baseline_amount, 18200);
  const cat = goalsDb.normalize({ name: 'Home', source_type: 'category', source_ref: 'Home deposit' }, fin, { isCreate: true });
  assert.equal(cat.baseline_amount, 500);
  assert.equal(cat.source_ref, 'Home deposit');
  const bad = goalsDb.normalize({ name: 'X', source_type: 'account', source_ref: 'nope', current_amount: 40 }, fin, { isCreate: true });
  assert.equal(bad.source_type, 'manual');
  assert.equal(bad.source_ref, null);
  assert.equal(bad.current_amount, 40);

  const existing = { name: 'Fund', source_type: 'account', source_ref: 'cash:12', baseline_amount: 12000, owner: 'shared', monthly_amount: '900', show_in_forecast: true, target_amount: 25200 };
  const arch = goalsDb.normalize({ archived: true, reached: true }, fin, { existing });
  assert.ok(arch.archived_at instanceof Date);
  assert.ok(arch.reached_at instanceof Date);
  assert.equal(arch.baseline_amount, 12000); // same source: baseline kept
  assert.equal(arch.owner, 'shared');
  assert.equal(arch.monthly_amount, 900);
  assert.equal(arch.show_in_forecast, true);
  const back = goalsDb.normalize({ archived: false, monthly_amount: null }, fin, { existing: { ...existing, archived_at: new Date() } });
  assert.equal(back.archived_at, null);
  assert.equal(back.monthly_amount, null);
  const moved = goalsDb.normalize({ source_type: 'cash' }, fin, { existing });
  assert.equal(moved.baseline_amount, 43210);
  assert.equal(moved.source_ref, null);
});

test('goals refuse dates that do not exist and a $0 target', async (t) => {
  const create = t.mock.method(goalsDb, 'createGoal', async () => ({ id: 1 }));
  const goal = { name: 'Trip', target_amount: 5000 };
  for (const target_date of ['2027-02-31', '2027-13-01', '31/12/2027']) {
    assert.deepEqual(await postGoal({ ...goal, target_date }), { status: 400, data: { error: 'Enter a valid date.' } });
  }
  assert.equal((await postGoal({ ...goal, target_amount: 0 })).status, 400);
  assert.equal(create.mock.callCount(), 0);
  assert.equal((await postGoal({ ...goal, target_date: '2028-02-29' })).status, 200);
});
