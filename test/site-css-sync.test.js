'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { FILES, expected, root } = require('../scripts/sync-site-css');

test('public/css/hm copies match the React site CSS (run node scripts/sync-site-css.js)', () => {
  for (const [src, dest] of FILES) {
    const actual = fs.readFileSync(path.join(root, dest), 'utf8');
    assert.strictEqual(actual, expected(src), `${dest} is out of date`);
  }
});
