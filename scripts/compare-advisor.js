'use strict';
// scripts/compare-advisor.js (HEL-412)
// Asks HelloMaal AI the same questions twice, once with Haiku alone and once
// with Sonnet as its advisor, and writes the answers side by side with the time
// and the cost. Invented people only: it reads no database and no member data.
//
//   ANTHROPIC_API_KEY=<dev key> node scripts/compare-advisor.js --out ~/hellomaal-compare          # shows the plan and the likely cost
//   ANTHROPIC_API_KEY=<dev key> node scripts/compare-advisor.js --out ~/hellomaal-compare --yes    # runs it
//   --only id1,id2 runs a few questions.
//
// Use a dev key, never production's (CLAUDE.md), and an --out folder outside
// the repo. answers.md hides which answer had the advisor, so they can be
// judged blind; key.md says which was which.

const fs = require('fs');
const path = require('path');
const { definitions, validateCalculator, runCalculator } = require('../lib/advisor-calculators');

const WRITER = 'claude-haiku-5-5';
const ADVISOR = 'claude-sonnet-5-6';
// US dollars per million tokens: input, output, cache read, cache write.
// platform.claude.com pricing, read 29 December 2026. Haiku's is for prompts up to 100K tokens.
const PRICES = {
  [WRITER]: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  [ADVISOR]: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
};
const LIKELY_COST = { alone: 0.003, consulted: 0.03 }; // rough, per answer

// `hard` questions weigh rules or goals against each other, so the advisor
// should be asked. The others are one fact or one sum, so it should not be.
const QUESTIONS = [
  { id: 'offset-or-super', hard: true, question: 'I earn $140,000, I am 41, and I have $1,500 a month spare. My mortgage is $620,000 at 6.1% with an offset account, and my super is $118,000. Should the spare money go to super or the offset?' },
  { id: 'hecs-job-change', hard: true, question: 'I earn $88,000 with a $34,000 HECS debt and I have been offered $104,000, or $97,000 plus an extra 5% super. Which leaves me better off after tax and HECS?' },
  { id: 'part-time-parent', hard: true, question: 'My partner earns $125,000 and I earn $90,000. If I drop to three days a week after our baby, what should we work out about tax, super, childcare and our $540,000 mortgage?' },
  { id: 'debts-and-buffer', hard: true, question: 'I have $11,000 saved, a $7,500 credit card at 21%, a $16,000 car loan at 9% and a $28,000 HECS debt. I spend $3,900 a month. What order should I deal with these in?' },
  { id: 'sell-shares-deposit', hard: true, question: 'I am on $110,000 and want to buy my first home in 18 months. I have $45,000 in shares that were $27,000 when I bought them two years ago, and $30,000 in cash. When should I sell, and does the First Home Super Saver scheme help me?' },
  { id: 'redundancy', hard: true, question: "I'm 58, earn $140,000 and was just offered a $90,000 redundancy after 12 years. I owe $150,000 on my mortgage and have $420,000 in super. Should I pay off the mortgage, add to super or keep the cash?" }, // Mahmoud's own Playground question; both missed that a genuine redundancy this size is tax-free
  { id: 'profit-based-home', hard: true, question: 'I want to avoid interest. I have $90,000 for a deposit and earn $120,000. How do I weigh renting for longer against profit-based home finance?' },
  { id: 'retire-early', hard: true, question: 'We are 48 and 50 with $610,000 in super between us, $180,000 in shares and a paid-off home. We spend $72,000 a year. Could we stop work at 58, and what would we live on until we can reach our super?' },
  { id: 'tax-on-4000', hard: false, question: 'What is the tax rate for $4,000 of income in a year in 2026 in Australia?' },
  { id: 'super-guarantee', hard: false, question: 'What percentage of my pay does my employer have to put into super?' },
  { id: 'emergency-sum', hard: false, question: 'I spend $3,200 a month. How much is three months of expenses?' },
  { id: 'what-is-an-etf', hard: false, question: 'What is an ETF?' },
];

const arg = (name) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : undefined; };

/** US dollars for a list of { model, input, output, cacheRead, cacheWrite }. Null when a model has no price here. */
function costOf(usage) {
  let total = 0;
  for (const u of usage) {
    const price = PRICES[u.model];
    if (!price) return null;
    total += ['input', 'output', 'cacheRead', 'cacheWrite'].reduce((sum, k) => sum + (u[k] || 0) * price[k], 0) / 1e6;
  }
  return total;
}

const likelyCost = (questions) => questions.reduce((sum, q) => sum + LIKELY_COST.alone * 2 + (q.hard ? LIKELY_COST.consulted : 0), 0);

// The app's own calculators, for a person with no saved data.
const calculators = {
  definitions,
  run: async (name, args) => { validateCalculator(name, args); return runCalculator(name, args, { profile: {}, debts: [] }); },
};

/** One answer, with the advisor on or off, from the same call, tax figures and calculators as the web chat. */
async function ask(chatRich, question, withAdvisor) {
  if (withAdvisor) process.env.ANTHROPIC_ADVISOR_MODEL = ADVISOR;
  else delete process.env.ANTHROPIC_ADVISOR_MODEL;
  const usage = [];
  const started = Date.now();
  const row = { answer: '', consulted: false, note: '' };
  try {
    const out = await chatRich({ id: 0, name: '' }, {}, { hasData: false }, [{ role: 'user', content: question }], [], {}, { calculators, onUsage: (u) => usage.push(u) });
    Object.assign(row, { answer: out.reply, consulted: out.consulted });
  } catch (e) {
    row.note = 'error: ' + String((e && e.message) || e).slice(0, 120);
  }
  return { ...row, seconds: Math.round((Date.now() - started) / 100) / 10, usage, cost: costOf(usage) };
}

const money = (n) => (n === null ? 'unknown' : 'US$' + n.toFixed(4));

/** answers.md (blind) and key.md. The order alternates in a fixed way, so a rerun reads the same. */
function report(rows) {
  const answers = ['# Haiku alone or with Sonnet: answers', '', 'Judge each pair before you open key.md.', ''];
  const key = ['# Which answer had the advisor', '', '| Question | Kind | With advisor | Asked it? | Seconds alone | Seconds with | Cost alone | Cost with |', '|---|---|---|---|---|---|---|---|'];
  rows.forEach((r, i) => {
    const advisorFirst = [1, 0, 0, 1][i % 4] === 1;
    const [a, b] = advisorFirst ? [r.advised, r.alone] : [r.alone, r.advised];
    const text = (x) => x.answer || x.note || 'No answer.';
    answers.push('## ' + (i + 1) + '. ' + r.question, '', '### A', '', text(a), '', '### B', '', text(b), '');
    key.push(`| ${r.id} | ${r.hard ? 'hard' : 'easy'} | ${advisorFirst ? 'A' : 'B'} | ${r.advised.consulted ? 'yes' : 'no'} | ${r.alone.seconds} | ${r.advised.seconds} | ${money(r.alone.cost)} | ${money(r.advised.cost)} |`);
  });
  const sum = (side) => (rows.some((r) => r[side].cost === null) ? null : rows.reduce((s, r) => s + r[side].cost, 0));
  key.push('', `Total: ${money(sum('alone'))} alone, ${money(sum('advised'))} with the advisor. Writing the answers only: the fact-check after each answer is the same either way and is not counted.`);
  return { answers: answers.join('\n') + '\n', key: key.join('\n') + '\n' };
}

async function main() {
  const out = arg('out');
  const repo = path.resolve(__dirname, '..');
  if (!out) { console.error('usage: --out <folder outside the repo> [--only id1,id2] [--yes]'); process.exit(2); }
  const dir = path.resolve(out);
  if (dir === repo || dir.startsWith(repo + path.sep)) { console.error('Choose an --out folder outside the repo, so answers are never committed.'); process.exit(2); }
  const only = (arg('only') || '').split(',').filter(Boolean);
  const questions = QUESTIONS.filter((q) => !only.length || only.includes(q.id));
  console.log(`${questions.length} questions, asked twice: about US$${likelyCost(questions).toFixed(2)} (a rough guess).`);
  if (!process.argv.includes('--yes')) { console.log('Nothing was sent. Add --yes to run it.'); return; }
  if (!process.env.ANTHROPIC_API_KEY) { console.error('ANTHROPIC_API_KEY is not set.'); process.exit(2); }
  process.env.ANTHROPIC_REASONER_MODEL = WRITER;
  process.env.ANTHROPIC_MODEL = WRITER;
  // No failover: another provider's answer would be counted as Haiku's.
  for (const k of Object.keys(process.env)) if (/^(AZURE_OPENAI|GROQ|GATEWAY|AI)_/.test(k)) delete process.env[k];
  const { chatRich } = require('../services/advisor');
  fs.mkdirSync(dir, { recursive: true });
  const rows = [];
  for (const q of questions) {
    // One after the other: the switch is an environment variable, and the times stay fair.
    const row = { ...q, alone: await ask(chatRich, q.question, false), advised: await ask(chatRich, q.question, true) };
    rows.push(row);
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(rows, null, 2));
    const { answers, key } = report(rows);
    fs.writeFileSync(path.join(dir, 'answers.md'), answers);
    fs.writeFileSync(path.join(dir, 'key.md'), key);
    console.log(q.id, `alone ${row.alone.seconds}s`, `with ${row.advised.seconds}s`, row.advised.consulted ? 'asked' : 'not asked', row.alone.note, row.advised.note);
  }
  process.exit(0); // the database pool, never used here, would keep the process open
}

module.exports = { costOf, report, ask, likelyCost, QUESTIONS };
if (require.main === module) main().catch((e) => { console.error((e && e.message) || e); process.exit(1); });
