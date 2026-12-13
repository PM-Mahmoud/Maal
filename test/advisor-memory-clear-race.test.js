'use strict';
// A deferred memory merge must not resurrect memory the user cleared (or
// overwrite one they edited) while the merge was running.
const test = require('node:test');
const assert = require('node:assert/strict');

// Minimal in-memory stand-in for the advisor_memory table, keyed by user_id.
const rows = new Map();
let clock = 1000;
const tick = () => new Date(++clock);
global.__maalPool = {
  query: async (sql, p) => {
    const uid = p[0];
    if (/^\s*SELECT content/.test(sql)) return { rows: rows.has(uid) ? [{ ...rows.get(uid) }] : [], rowCount: rows.has(uid) ? 1 : 0 };
    if (/ON CONFLICT \(user_id\) DO NOTHING/.test(sql)) {
      if (rows.has(uid)) return { rowCount: 0, rows: [] };
      rows.set(uid, { content: p[1], updated_at: tick() });
      return { rowCount: 1, rows: [] };
    }
    if (/^\s*UPDATE advisor_memory/.test(sql)) {
      const r = rows.get(uid);
      if (!r || r.updated_at.getTime() !== new Date(p[2]).getTime()) return { rowCount: 0, rows: [] };
      rows.set(uid, { content: p[1], updated_at: tick() });
      return { rowCount: 1, rows: [] };
    }
    if (/ON CONFLICT \(user_id\)\s+DO UPDATE SET content = ''/.test(sql)) { rows.set(uid, { content: '', updated_at: tick() }); return { rowCount: 1, rows: [] }; }
    if (/DO UPDATE SET content = EXCLUDED.content/.test(sql)) { rows.set(uid, { content: p[1], updated_at: tick() }); return { rowCount: 1, rows: [] }; }
    throw new Error('unexpected SQL: ' + sql);
  },
};
const db = require('../db/advisor-memory');

test('merge started before a clear does not resurrect memory', async () => {
  rows.clear();
  await db.saveMemory(1, 'Prefers detail');
  const seen = await db.getMemory(1);
  await db.clearMemory(1); // user clears while the merge runs
  assert.equal(await db.saveMergedMemory(1, 'Stale merged memory', seen.updated_at), false);
  assert.equal((await db.getMemory(1)).content, '');
});

test('first-ever merge is dropped if the user cleared meanwhile', async () => {
  rows.clear();
  const seen = await db.getMemory(2); // no row yet -> updated_at null
  await db.clearMemory(2);
  assert.equal(await db.saveMergedMemory(2, 'Stale', seen.updated_at), false);
  assert.equal((await db.getMemory(2)).content, '');
});

test('merge is dropped after a manual edit, and applies when nothing changed', async () => {
  rows.clear();
  await db.saveMemory(3, 'v1');
  const seen = await db.getMemory(3);
  await db.saveMemory(3, 'user edit');
  assert.equal(await db.saveMergedMemory(3, 'merged', seen.updated_at), false);
  assert.equal((await db.getMemory(3)).content, 'user edit');
  const fresh = await db.getMemory(3);
  assert.equal(await db.saveMergedMemory(3, 'merged', fresh.updated_at), true);
  assert.equal((await db.getMemory(3)).content, 'merged');
});

test('first-ever merge writes when no row exists', async () => {
  rows.clear();
  assert.equal(await db.saveMergedMemory(4, 'first', null), true);
  assert.equal((await db.getMemory(4)).content, 'first');
});
