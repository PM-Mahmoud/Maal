'use strict';
// scripts/export-training-pairs.js — writes approved advisor training pairs as
// chat-format JSONL for fine-tuning. Operator-run only, against the database in
// DATABASE_URL. Re-checks every member's consent at export time and never
// writes member ids.
//
//   node scripts/export-training-pairs.js --out pairs.jsonl [--status approved|pending|all] [--drafter anthropic/,azure/]
//
// --drafter keeps only pairs written by providers whose terms allow training
// on their output for the planned use (see docs/advisor-training-data.md).
// Write --out outside the repo.

const fs = require('fs');
const rules = require('../lib/training-pairs');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const out = arg('out');
  if (!out) { console.error('usage: --out <pairs.jsonl> [--status approved|pending|all] [--drafter prefix,prefix]'); process.exit(2); }
  const status = arg('status') || 'approved';
  const statuses = status === 'all' ? ['approved', 'pending'] : [status];
  if (!statuses.every((s) => s === 'approved' || s === 'pending')) { console.error('bad --status'); process.exit(2); }
  const allow = (arg('drafter') || '').split(',').map((s) => s.trim()).filter(Boolean);
  const db = require('../db/training-pairs');
  const pairs = await db.listForExport({ statuses });
  const consents = await db.consentsForUsers([...new Set(pairs.map((p) => String(p.user_id)))]);
  const keep = rules.exportable(pairs, consents).filter((p) => rules.drafterAllowed(p.drafter, allow));
  fs.writeFileSync(out, keep.map(rules.exportLine).join('\n') + (keep.length ? '\n' : ''));
  console.log(`exported ${keep.length} of ${pairs.length} pairs (${statuses.join('+')})`);
  await require('../db/pool').end();
}

main().catch((e) => { console.error('export failed:', e && e.code ? e.code : 'error'); process.exit(1); });
