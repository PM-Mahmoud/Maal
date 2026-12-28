'use strict';
// HEL-195: shared logo cache. One row per logo key ('domain:vanguard.com.au',
// 'ticker:CBA.AX', 'crypto:BTC', 'isin:...'), shared by every member: no
// user_id, no member data. status 'found' keeps the image bytes (logo.dev
// PNGs are a few KB, capped at 256 KB in services/logos.js); 'missing' caches
// "no logo" so misses are not re-asked for 30 days. logo_api_usage counts
// logo.dev calls per UTC day so usage can be checked against the plan.
// Additive side tables only: references nothing and does not alter users,
// linked_accounts, transactions or session. NEEDS HUMAN REVIEW before merge.
module.exports = {
  name: 'logo_cache',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS logo_cache (
        logo_key TEXT PRIMARY KEY,
        status TEXT NOT NULL CHECK (status IN ('found', 'missing')),
        content_type TEXT,
        image BYTEA,
        fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (status = 'missing' OR (image IS NOT NULL AND content_type IS NOT NULL))
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS logo_api_usage (
        day DATE PRIMARY KEY,
        calls INTEGER NOT NULL DEFAULT 0
      )
    `);
  },
};
