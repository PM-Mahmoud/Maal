'use strict';

// HEL-57: the client entry chunk (what every page loads first) stays under the
// 500 kB Vite warning, and route search constants never pull a feature's whole
// UI into it. Route files keep validateSearch in the entry chunk, so anything
// they import for it lands there too.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LIMIT = 500 * 1000;

test('the client entry chunk is under 500 kB', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public/app/index.html'), 'utf8');
  const m = html.match(/<script[^>]+src="\/assets\/([^"]+\.js)"/);
  assert.ok(m, 'public/app/index.html has no entry script');
  const size = fs.statSync(path.join(ROOT, 'public/app/assets', m[1])).size;
  assert.ok(size < LIMIT, `entry chunk ${m[1]} is ${size} bytes, over ${LIMIT}`);
});

test('estate routes take their search constants from the small search module', () => {
  for (const f of ['app.services.estate-planning.tsx', 'app.services.estate-planning_.plan.tsx']) {
    const src = fs.readFileSync(path.join(ROOT, 'client/src/routes/_authenticated', f), 'utf8');
    assert.match(src, /from "@\/components\/maal\/estate\/search"/, `${f} should import DASH_TABS/BUILDER_SCREENS from estate/search`);
    assert.doesNotMatch(src, /import \{[^}]*(DASH_TABS|BUILDER_SCREENS)[^}]*\} from "@\/components\/maal\/estate\/(EstatePage|Dashboard|builder\/WillBuilder)"/, `${f} imports a search constant from a component module`);
  }
});
