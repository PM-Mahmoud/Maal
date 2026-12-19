#!/usr/bin/env node
'use strict';
// Refresh the AU library: fetch the official pages on lib/au-library-sources.js,
// keep changed ones as searchable chunks, skip unchanged ones.
//
//   node scripts/refresh-au-library.js --dry-run   fetch only, print what would change
//   node scripts/refresh-au-library.js --limit 20  check the first 20 pages
//   node scripts/refresh-au-library.js             full refresh (needs DATABASE_URL + Azure embeddings)
//   node scripts/refresh-au-library.js --report    page counts and pages that failed or moved
//
// Run on the host after the au_library_pages migration is live.

const { safeError } = require('../lib/safe-log');

async function main() {
  const args = process.argv.slice(2);
  const pool = require('../db/pool');
  try {
    if (args.includes('--report')) {
      const { summary, problems } = await require('../db/au-library').report();
      console.table(summary);
      for (const p of problems) console.log(`${p.status}\t${p.url}\t${p.last_error || ''}`);
      return;
    }
    const at = args.indexOf('--limit');
    const limit = at !== -1 ? Number(args[at + 1]) : undefined;
    if (at !== -1 && !(Number.isInteger(limit) && limit > 0)) throw new Error('--limit needs a whole number above 0');
    const dryRun = args.includes('--dry-run');
    if (!dryRun && !require('../services/embeddings').hasEmbeddings()) throw new Error('Azure embeddings are not configured.');
    const counts = await require('../services/au-library').refresh({ dryRun, limit, log: (m) => console.log(m) });
    console.log(JSON.stringify(counts));
  } finally {
    await pool.end().catch(() => {});
  }
}

main().catch((e) => { console.error('[au-library] refresh failed:', safeError(e)); process.exitCode = 1; });
