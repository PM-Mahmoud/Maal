'use strict';
// The k6 load test (scripts/load) names API paths by hand. This keeps the list
// honest: every path must still be a registered GET route (HEL-242).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('every load-test endpoint is a registered GET route', async () => {
  const { DASHBOARD, BANK_SYNC, BASELINE } = await import('../scripts/load/endpoints.mjs');
  const api = read('routes/api.js');
  const bankFeeds = read('routes/bank-feeds.js');
  assert.ok(DASHBOARD.length >= 4, 'the dashboard group should cover the main page calls');
  for (const endpoint of DASHBOARD) {
    assert.ok(endpoint.startsWith('/api/v1/'), endpoint);
    assert.ok(api.includes(`router.get('${endpoint.replace(/^\/api/, '').split('?')[0]}',`), `${endpoint} is not a GET route in routes/api.js`);
  }
  for (const endpoint of BANK_SYNC) {
    assert.ok(bankFeeds.includes(`router.get('${endpoint}',`), `${endpoint} is not a GET route in routes/bank-feeds.js`);
  }
  assert.deepEqual(BASELINE, ['/favicon.png', '/health']);
  assert.ok(read('server.js').includes("app.get('/health'"), '/health route is missing');
  assert.ok(fs.existsSync(path.join(root, 'public', 'favicon.png')), 'public/favicon.png is missing');
});

test('the k6 script only reads, and takes its target and session from the environment', () => {
  const script = read('scripts/load/dashboard.k6.js');
  assert.doesNotMatch(script, /http\.(post|put|patch|del)\b/, 'the load test must not write');
  assert.doesNotMatch(script, /\['(POST|PUT|PATCH|DELETE)'/, 'the load test must not write');
  assert.doesNotMatch(script, /hellomaal\.com/, 'no hard-coded production host');
  assert.match(script, /__ENV\.BASE_URL/);
  assert.match(script, /__ENV\.SESSION_COOKIE/);
});
