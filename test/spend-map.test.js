'use strict';
// test/spend-map.test.js — shared/spend-map.mjs: block areas match amounts,
// fill the shape and never overlap.
const { test } = require('node:test');
const assert = require('node:assert');

const load = () => import('../shared/spend-map.mjs');
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg || ''} ${a} vs ${b}`);
const rows = [
  { key: 'Food', amount: 938 }, { key: 'Housing', amount: '1950' }, { key: 'Transport', amount: 152 },
  { key: 'Bills', amount: 197 }, { key: 'Shopping', amount: 249 }, { key: 'Pets', amount: 42 }, { key: 'Gifts', amount: 30 },
];

for (const aspect of [0.8, 1.6, 3]) {
  test(`areas equal shares and fill the shape at ${aspect}`, async () => {
    const blocks = (await load()).spendMap(rows, { aspect });
    const total = 3558;
    near(blocks.reduce((a, b) => a + b.w * b.h, 0), 1, 'total area');
    for (const b of blocks) {
      near(b.w * b.h, b.amount / total, String(b.key));
      assert.ok(b.x >= -1e-9 && b.y >= -1e-9 && b.x + b.w <= 1 + 1e-9 && b.y + b.h <= 1 + 1e-9, 'inside');
      for (const c of blocks) {
        if (b === c) continue;
        const apart = b.x + b.w <= c.x + 1e-9 || c.x + c.w <= b.x + 1e-9 || b.y + b.h <= c.y + 1e-9 || c.y + c.h <= b.y + 1e-9;
        assert.ok(apart, `${b.key} overlaps ${c.key}`);
      }
    }
  });
}

test('largest first; small amounts share a block', async () => {
  const blocks = (await load()).spendMap(rows);
  assert.strictEqual(blocks[0].key, 'Housing');
  assert.strictEqual(blocks[0].pct, 54.8);
  const rest = blocks.find((b) => b.key === null);
  assert.deepStrictEqual(rest.keys, ['Transport', 'Pets', 'Gifts']);
  assert.strictEqual(rest.amount, 224);
});

test('one small amount keeps its own block', async () => {
  const blocks = (await load()).spendMap([{ key: 'A', amount: 1000 }, { key: 'B', amount: 10 }]);
  assert.deepStrictEqual(blocks.map((b) => b.key), ['A', 'B']);
});

test('ignores refunds, zeros and nothing at all', async () => {
  const { spendMap } = await load();
  assert.deepStrictEqual(spendMap([]), []);
  assert.deepStrictEqual(spendMap(null), []);
  const blocks = spendMap([{ key: 'A', amount: 5 }, { key: 'B', amount: -5 }, { key: 'C', amount: 0 }]);
  assert.strictEqual(blocks.length, 1);
  near(blocks[0].w * blocks[0].h, 1);
});
