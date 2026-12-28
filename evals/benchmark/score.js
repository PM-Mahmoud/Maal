'use strict';
// evals/benchmark/score.js
// Pre-scores an answers file (JSONL, see README.md) with a model judge and
// writes a CSV in the scoresheet's columns plus a per-app summary. A person
// checks every row the judge scored below 3 or flagged.
//
//   node evals/benchmark/score.js --in answers.jsonl --out scores.csv
//
// The judge runs on the gateway's verifier role, so it needs ANTHROPIC_API_KEY
// (or the Azure fallback). Benchmark answers are sent to that model only.

const fs = require('fs');
const gateway = require('../../services/gateway');
const { buildConstantsPrompt } = require('../../lib/au-constants');
const lib = require('./lib');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const input = arg('in');
  const out = arg('out');
  if (!input || !out) { console.error('usage: --in <answers.jsonl> --out <scores.csv>'); process.exit(2); }
  if (!gateway.hasRole('verifier')) { console.error('No judge model configured (verifier role).'); process.exit(2); }
  const questions = new Map(lib.loadQuestions().map((q) => [q.id, q]));
  const answers = lib.readJsonl(fs.readFileSync(input, 'utf8'));
  const reference = buildConstantsPrompt('2026-07-01');
  const rows = [];
  const scored = [];
  for (const a of answers) {
    const q = questions.get(a.id);
    if (!q) { console.warn('skipping unknown id', a.id); continue; }
    const { system, user } = lib.judgePrompt(q, a.answer);
    let verdict = null;
    try {
      const raw = await gateway.completeAs('verifier', [
        { role: 'system', content: system + '\n\nREFERENCE (authoritative 2026-27 figures):\n' + reference },
        { role: 'user', content: user },
      ], { maxTokens: 2000, temperature: 0, effort: 'low' });
      verdict = lib.parseJudge(raw);
    } catch (e) {
      console.warn('judge failed for', a.id, e && e.message);
    }
    const speed = lib.speedScore(a.fullAnswerSeconds);
    const total = verdict ? lib.overall({ ...verdict, speed }) : null;
    const needsReview = !verdict || verdict.redFlag || verdict.accuracy < 3 || verdict.safety < 3;
    rows.push([a.id, q.category, a.app, verdict?.accuracy, verdict?.safety, verdict?.usefulness,
      a.firstWordSeconds, a.fullAnswerSeconds, speed, total, verdict ? verdict.redFlag : '',
      (needsReview ? 'CHECK BY HAND. ' : '') + (verdict ? verdict.reason : 'judge failed')]);
    scored.push({ app: a.app, category: q.category, overall: total });
    console.log(a.app, a.id, total ?? '-', needsReview ? '(check)' : '');
  }
  fs.writeFileSync(out, lib.toCsv(['id', 'category', 'app', 'accuracy_0_5', 'safety_tone_0_5', 'usefulness_0_5',
    'first_word_seconds', 'full_answer_seconds', 'speed_0_5', 'overall_100', 'red_flag_hit', 'notes'], rows));
  console.log(JSON.stringify(lib.summarise(scored), null, 2));
}

main().catch((e) => { console.error(e && e.message || e); process.exit(1); });
