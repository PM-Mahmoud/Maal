'use strict';
// Opt-in PostgreSQL contract test for db/admin-metrics.js: every tracker must
// run against the migrated tables. Reads only. CI runs it straight after the
// migrations, before the suites that reset the database.
const assert = require('assert');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('↷ Admin dashboard PostgreSQL contract skipped: set DATABASE_URL to a migrated local *_test database');
    return;
  }
  const url = new URL(process.env.DATABASE_URL);
  if (!new Set(['localhost', '127.0.0.1', '::1']).has(url.hostname) || !url.pathname.endsWith('_test')) {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }
  const pool = require('../db/pool');
  const m = require('../db/admin-metrics');
  try {
    const pages = { overview: await m.overview(7), membership: await m.membership(7), ai: await m.ai(7, { period: '2026-12', nearLimit: 80 }), features: await m.features(), health: await m.health(), security: await m.security(7), waitlist: await m.waitlist(7) };
    for (const [page, trackers] of Object.entries(pages)) {
      for (const [name, value] of Object.entries(trackers)) assert.notEqual(value, null, `${page}.${name}`);
    }
    for (const f of pages.features.adoption) assert.notEqual(f.n, null, f.label);
    assert.equal(pages.overview.signUps.length, 7);
    assert.equal(pages.membership.ending.length, 14);
    for (const filter of Object.keys(m.MEMBER_FILTERS)) assert.ok(Array.isArray(await m.listMembers(filter)), filter);
    console.log('✓ Every admin dashboard tracker runs on the migrated schema');
  } finally {
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
