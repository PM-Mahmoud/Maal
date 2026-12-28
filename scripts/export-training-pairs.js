'use strict';
// scripts/export-training-pairs.js — writes approved advisor training pairs as
// chat-format JSONL for fine-tuning. Operator-run only, against the database in
// DATABASE_URL. Re-checks every member's consent at export time and never
// writes member ids.
//
//   node scripts/export-training-pairs.js --out pairs.jsonl [--status approved|pending|all] [--drafter anthropic/,azure/] [--extra approved.jsonl]
//
// --drafter keeps only pairs written by providers whose terms allow training
// on their output for the planned use (see docs/advisor-training-data.md).
// --extra adds approved pairs that did not come from a member, such as a
// benchmark answer (lib/training-pairs.js extraLines). --drafter applies to them.
// Write --out outside the repo, and keep the --extra file outside it too.

const fs = require('fs');
const path = require('path');
const rules = require('../lib/training-pairs');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const out = arg('out');
  if (!out) { console.error('usage: --out <pairs.jsonl> [--status approved|pending|all] [--drafter prefix,prefix] [--extra approved.jsonl]'); process.exit(2); }
  const status = arg('status') || 'approved';
  const statuses = status === 'all' ? ['approved', 'pending'] : [status];
  if (!statuses.every((s) => s === 'approved' || s === 'pending')) { console.error('bad --status'); process.exit(2); }
  const allow = (arg('drafter') || '').split(',').map((s) => s.trim()).filter(Boolean);
  // Read first, so a bad file stops the export before anything is written.
  const extraPath = arg('extra');
  let extra = null;
  if (process.argv.includes('--extra')) {
    if (!extraPath) { console.error('--extra needs a file'); process.exit(2); }
    const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
    if (real(extraPath) === real(out)) { console.error('--out would overwrite the --extra file'); process.exit(2); }
    try { extra = rules.extraLines(fs.readFileSync(extraPath, 'utf8'), allow); } catch (e) {
      console.error('--extra:', e.code ? 'cannot read the file (' + e.code + ')' : e.message);
      process.exit(2);
    }
  }
  const db = require('../db/training-pairs');
  const pairs = await db.listForExport({ statuses });
  const consents = await db.consentsForUsers([...new Set(pairs.map((p) => String(p.user_id)))]);
  const keep = rules.exportable(pairs, consents).filter((p) => rules.drafterAllowed(p.drafter, allow));
  const lines = keep.map(rules.exportLine).concat(extra ? extra.lines : []);
  fs.writeFileSync(out, lines.join('\n') + (lines.length ? '\n' : ''));
  console.log(`exported ${keep.length} of ${pairs.length} pairs (${statuses.join('+')})${extra ? ` and ${extra.lines.length} of ${extra.total} from --extra` : ''}`);
  await require('../db/pool').end();
}

main().catch((e) => { console.error('export failed:', e && e.code ? e.code : 'error'); process.exit(1); });
