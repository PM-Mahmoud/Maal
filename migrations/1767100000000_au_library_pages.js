'use strict';
// AU library (advisor plan step 3): one row per official Australian page the
// advisor can look up (ATO, Services Australia, Moneysmart, APRA, state
// revenue offices). The page text is split into knowledge_chunks rows with
// source 'au-library' and article_slug = au_library_pages.slug, so the
// existing vector search finds it. Shared by every member: no user_id, no
// member data. content_hash lets a refresh skip unchanged pages.
// Additive side table only: references nothing and does not alter users,
// linked_accounts, transactions or session. NEEDS HUMAN REVIEW before merge.
module.exports = {
  name: 'au_library_pages',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS au_library_pages (
        id SERIAL PRIMARY KEY,
        url TEXT NOT NULL UNIQUE,
        slug TEXT NOT NULL UNIQUE,
        publisher TEXT NOT NULL,
        topic TEXT NOT NULL DEFAULT 'general',
        title TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ok', 'failed', 'gone')),
        content_hash TEXT,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        fetched_at TIMESTAMPTZ,
        changed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query('CREATE INDEX IF NOT EXISTS au_library_pages_fetched_idx ON au_library_pages (fetched_at NULLS FIRST)');
  },
};
