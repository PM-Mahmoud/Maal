'use strict';
// shared/ai-chats.mjs: HelloMaal AI history groups, monthly reset date,
// financial-year label and privacy-mode money spans. Deterministic.
const assert = require('node:assert/strict');
const test = require('node:test');

test('ai-chats helpers', async (t) => {
  const ai = await import('../shared/ai-chats.mjs');
  const now = new Date('2026-12-14T21:00:00Z'); // 15 Dec, 8am in Sydney

  await t.test('groups favourites first, then by Sydney day', () => {
    const rows = [
      { id: '1', title: 'Old', is_favourite: false, updated_at: '2026-09-01T00:00:00Z' },
      { id: '2', title: 'Fav', is_favourite: true, updated_at: '2026-01-01T00:00:00Z' },
      { id: '3', title: 'Today', is_favourite: false, updated_at: '2026-12-14T20:00:00Z' },
      { id: '4', title: 'Yesterday', is_favourite: false, updated_at: '2026-12-14T05:00:00Z' }, // 14 Dec Sydney
      { id: '5', title: 'Week', is_favourite: false, updated_at: '2026-12-09T00:00:00Z' },
      { id: '6', title: 'Month', is_favourite: false, updated_at: '2026-11-20T00:00:00Z' },
      { id: '7', title: 'No date', is_favourite: false },
    ];
    const g = ai.groupThreads(rows, now);
    assert.deepEqual(g.map((x) => x.key), ['favourites', 'today', 'yesterday', 'week', 'month', 'older']);
    assert.deepEqual(g.map((x) => x.label), ['Favourites', 'Today', 'Yesterday', 'Last week', 'Last 30 days', 'Older']);
    assert.deepEqual(g.find((x) => x.key === 'older').threads.map((x) => x.id), ['1', '7']);
    assert.deepEqual(ai.groupThreads([], now), []);
  });

  await t.test('resets on the 1st of next month in Sydney', () => {
    assert.deepEqual(ai.nextReset(now), { iso: '2027-01-01', label: '1 January' });
    // 31 Jan 14:00 UTC is already 1 Feb in Sydney
    assert.deepEqual(ai.nextReset(new Date('2027-01-31T14:00:00Z')), { iso: '2027-03-01', label: '1 March' });
  });

  await t.test('financial year label switches on 1 July (Sydney)', () => {
    assert.equal(ai.financialYearLabel(now), '2026–27');
    assert.equal(ai.financialYearLabel(new Date('2026-06-30T13:59:00Z')), '2025–26');
    assert.equal(ai.financialYearLabel(new Date('2026-06-30T14:00:00Z')), '2026–27');
    assert.equal(ai.financialYearLabel(new Date('2099-08-01T00:00:00Z')), '2099–00');
  });

  await t.test('splitMoney marks dollar figures, signs and suffixes', () => {
    const parts = ai.splitMoney('Cash: $43,210, up $1,200. HECS −$18,200 and -$5.50; 1.2% and $3.5m');
    assert.deepEqual(parts.filter((p) => p.money).map((p) => p.text), ['$43,210', '$1,200', '−$18,200', '-$5.50', '$3.5m']);
    assert.equal(parts.map((p) => p.text).join(''), 'Cash: $43,210, up $1,200. HECS −$18,200 and -$5.50; 1.2% and $3.5m');
    assert.deepEqual(ai.splitMoney('no money'), [{ text: 'no money', money: false }]);
    assert.deepEqual(ai.splitMoney(''), []);
  });

  await t.test('insightTitle', () => {
    assert.equal(ai.insightTitle('net worth'), 'Net worth insights');
    assert.equal(ai.insightTitle(''), '');
  });
});
