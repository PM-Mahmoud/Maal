const { test } = require('node:test');
const assert = require('node:assert/strict');

function fakeStorage(entries) {
  const data = { ...entries };
  Object.defineProperty(data, 'removeItem', { value: (k) => { delete data[k]; }, enumerable: false });
  return data;
}

test('advisor draft keys are scoped to the account and the thread', async () => {
  const { advisorDraftKey, LEGACY_DRAFT_PREFIX } = await import('../client/src/lib/advisor-drafts.mjs');
  assert.notEqual(advisorDraftKey('1', 'abc'), advisorDraftKey('2', 'abc'));
  assert.notEqual(advisorDraftKey('1', 'abc'), advisorDraftKey('1', 'abd'));
  // "1:2" + "3" must not collide with "1" + "2:3".
  assert.notEqual(advisorDraftKey('1:2', '3'), advisorDraftKey('1', '2:3'));
  // A new key never matches the legacy prefix, so it is not mistaken for an old draft.
  assert.ok(!advisorDraftKey('1', 'abc').startsWith(LEGACY_DRAFT_PREFIX));
});

test('clearStoredKeys wipes legacy drafts, account drafts and queued first messages only', async () => {
  const { advisorDraftKey, clearStoredKeys, LEGACY_DRAFT_PREFIX, DRAFT_PREFIX, AUTOSEND_PREFIX } = await import('../client/src/lib/advisor-drafts.mjs');
  const mine = advisorDraftKey('7', 't1');
  const s = fakeStorage({ maal_draft_t1: 'old', [mine]: 'new', maal_autosend_t1: 'q', 'maal-privacy': 'on', maal_memory_hint_dismissed: '1' });
  clearStoredKeys(s, LEGACY_DRAFT_PREFIX, DRAFT_PREFIX, AUTOSEND_PREFIX);
  assert.deepEqual(Object.keys(s).sort(), ['maal-privacy', 'maal_memory_hint_dismissed']);
});

test('zakat drafts belong to one member and are wiped, old shared draft included', async () => {
  const { zakatDraftKey, clearStoredKeys, ZAKAT_DRAFT_PREFIX } = await import('../client/src/lib/advisor-drafts.mjs');
  assert.notEqual(zakatDraftKey('1'), zakatDraftKey('2'));
  const s = fakeStorage({ 'maal.zakat.draft.v1': 'shared', [zakatDraftKey('1')]: 'mine', 'maal-privacy': 'on' });
  clearStoredKeys(s, ZAKAT_DRAFT_PREFIX);
  assert.deepEqual(Object.keys(s), ['maal-privacy']);
});

test('clearStoredKeys ignores unavailable storage', async () => {
  const { clearStoredKeys } = await import('../client/src/lib/advisor-drafts.mjs');
  const broken = new Proxy({}, { ownKeys() { throw new Error('denied'); } });
  assert.doesNotThrow(() => clearStoredKeys(broken, 'x'));
});
