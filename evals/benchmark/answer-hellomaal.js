'use strict';
// evals/benchmark/answer-hellomaal.js
// Asks HelloMaal's advisor every benchmark question with NO member data and
// writes one JSON line per answer. Needs the advisor's AI keys in the
// environment; use dev keys, never production ones (CLAUDE.md).
//
//   node evals/benchmark/answer-hellomaal.js --out ~/benchmark/hellomaal.jsonl [--only id1,id2]
//
// Write --out outside the repo. Timing covers the whole chat() call (draft,
// fact-check and any revision), which matches the full-answer time a member
// waits for in the app.

const fs = require('fs');
const advisor = require('../../services/advisor');
const { loadQuestions } = require('./lib');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

const USER = { id: 0, name: '' };
const PROFILE = {};
const MAAL = { hasData: false };

async function main() {
  const out = arg('out');
  if (!out) { console.error('usage: --out <file.jsonl> [--only id1,id2]'); process.exit(2); }
  if (!advisor.hasAdvisor()) { console.error('No AI provider configured; nothing to run.'); process.exit(2); }
  const only = (arg('only') || '').split(',').filter(Boolean);
  const questions = loadQuestions().filter((q) => !only.length || only.includes(q.id));
  const askedAt = new Date().toISOString().slice(0, 10);
  for (const q of questions) {
    const t0 = Date.now();
    let answer = '';
    let note = '';
    try {
      answer = await advisor.chat(USER, PROFILE, MAAL, [{ role: 'user', content: q.question }], [], {});
    } catch (e) {
      note = 'error: ' + String(e && e.message || e).slice(0, 120);
    }
    const fullAnswerSeconds = Math.round((Date.now() - t0) / 100) / 10;
    fs.appendFileSync(out, JSON.stringify({ id: q.id, app: 'hellomaal', answer, firstWordSeconds: null, fullAnswerSeconds, askedAt, note }) + '\n');
    console.log(q.id, fullAnswerSeconds + 's', note);
  }
}

main().catch((e) => { console.error(e && e.message || e); process.exit(1); });
