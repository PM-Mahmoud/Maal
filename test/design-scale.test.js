'use strict';
// The signed-in app stays on the shared text, spacing, corner and margin scale (DESIGN.md sections 3 and 5).
const test = require('node:test');
const assert = require('node:assert');
const { BUDGET, count, findings } = require('../scripts/check-design-scale');

test('no new off-scale space or text size, typed corner or negative margin in the app styles', () => {
  const all = count();
  for (const [k, list] of Object.entries(all)) {
    assert.ok(list.length <= BUDGET[k], `${k}: ${list.length}, allowed ${BUDGET[k]}. Use the steps in DESIGN.md sections 3 and 5.\n${list.join('\n')}`);
  }
});

test('the check sees each kind of slip and leaves the shared values alone', () => {
  assert.strictEqual(findings('.a { padding: 14px 16px; }').offScaleSpace.length, 1);
  assert.strictEqual(findings('.a { gap: 12px; padding: 2px 8px; }').offScaleSpace.length, 0);
  assert.strictEqual(findings('.a { border-radius: 9px; }').rawCorner.length, 1);
  assert.strictEqual(findings('.a { border-top-left-radius: 50%; }').rawCorner.length, 1);
  assert.strictEqual(findings('.a { border-radius: var(--mh-radius, 16px); }').rawCorner.length, 0);
  assert.strictEqual(findings('.a { margin: -8px 0 0; }').negativeMargin.length, 1);
  assert.strictEqual(findings('.a { margin: 0 calc(-1 * var(--mh-bleed)); }').negativeMargin.length, 0);
  assert.strictEqual(findings('/* .a { margin: -9px; } */').negativeMargin.length, 0);
  assert.strictEqual(findings('.a { font-size: 13.5px; }').offScaleText.length, 1);
  assert.strictEqual(findings('.a { font: 500 14px/20px var(--mh-sans); }').offScaleText.length, 1);
  assert.strictEqual(findings('.a { font: 500 15px/22px var(--mh-sans); font-size: 11px; }').offScaleText.length, 0);
});
