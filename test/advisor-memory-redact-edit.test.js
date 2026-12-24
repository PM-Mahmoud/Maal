'use strict';
// Manual edits to advisor memory are redacted before (custom instructions are kept as typed)
// they reach the database (they are injected into the model prompt).

const assert = require('node:assert/strict');
const test = require('node:test');
const api = require('../routes/api');
const memoryDb = require('../db/advisor-memory');

const put = api.stack
  .find(({ route }) => route?.path === '/v1/advisor/memory' && route.methods.put)
  .route.stack[0].handle;

async function run(body, userId = 12) {
  const saved = {};
  const orig = { saveMemory: memoryDb.saveMemory, setCustomInstructions: memoryDb.setCustomInstructions };
  memoryDb.saveMemory = async (uid, text) => { saved.memory = { uid, text }; return text; };
  memoryDb.setCustomInstructions = async (uid, text) => { saved.instructions = { uid, text }; };
  let status = 200; let data;
  try {
    await put({ body, session: { userId } }, { status(c) { status = c; return this; }, json(v) { data = v; } });
  } finally { Object.assign(memoryDb, orig); }
  return { status, data, saved };
}

test('manual memory edit: account number, BSB and dollar balance are redacted before saving', async () => {
  const r = await run({ memory: 'Saving for a house. Acct 123456789012, BSB 062-000, balance $48,250.75. Prefers brevity.' });
  assert.equal(r.status, 200);
  assert.equal(r.saved.memory.uid, 12);
  const t = r.saved.memory.text;
  assert.ok(!/123456789012/.test(t), t);
  assert.ok(!/062-?000/.test(t), t);
  assert.ok(!/48,250/.test(t), t);
  assert.match(t, /Saving for a house/);
  assert.match(t, /Prefers brevity/);
  assert.equal(r.data.memory, t, 'the page is told what was stored');
});

test('custom instructions are saved as typed, including the { data } body shape', async () => {
  const text = 'Always show the maths. My monthly budget is $500.';
  const r = await run({ data: { customInstructions: text } });
  assert.equal(r.saved.instructions.text, text);
  assert.equal(r.saved.memory, undefined);
});

test('unauthenticated edits save nothing', async () => {
  const r = await run({ memory: 'x $5' }, null);
  assert.equal(r.status, 401);
  assert.deepEqual(r.saved, {});
});
