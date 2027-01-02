'use strict';
// Writes the weekly recap for a few made-up weeks, so the wording can be judged
// before a member sees it. Uses no database and no member data.
//
//   node scripts/try-recap-wording.js            one normal call per week
//   node scripts/try-recap-wording.js --batch    one batch: sent, read, deleted
//   node scripts/try-recap-wording.js --prompt   print the prompts, call nothing
//
// Needs ANTHROPIC_API_KEY, except with --prompt. Costs well under a cent.

const { buildWeeklyRecap } = require('../lib/weekly-recap');
const { recapFacts, recapMessages, parseWording, explainDrop, applyWording, SECTIONS } = require('../lib/recap-wording');

const now = new Date('2026-11-18T23:00:00Z'); // the week of 9 to 15 November
const spend = (day, amount, category) => ({ post_date: day, amount: -amount, category_group: category, description: 'MADE UP SHOP' });
const pay = (day, amount) => ({ post_date: day, amount, category_group: 'Income', description: 'MADE UP PAY' });
const worth = (a, b) => [{ snap_date: '2026-11-08', net_worth: a }, { snap_date: '2026-11-15', net_worth: b }];

const WEEKS = {
  'A quieter week with pay': {
    snapshots: worth(148200, 149735),
    transactions: [pay('2026-11-12', 1840), spend('2026-11-10', 212.4, 'Food & Dining'), spend('2026-11-11', 88, 'Auto & Transport'), spend('2026-11-13', 64.9, 'Shopping'),
      spend('2026-11-03', 171, 'Food & Dining'), spend('2026-11-04', 340, 'Shopping')],
  },
  'Over budget, net worth down': {
    snapshots: worth(20450, 19310),
    transactions: [pay('2026-11-12', 900), spend('2026-11-09', 1150, 'Housing'), spend('2026-11-14', 420, 'Travel & Lifestyle'), spend('2026-11-05', 240, 'Health & Wellness')],
  },
  'First week, no pay': { snapshots: [], transactions: [spend('2026-11-10', 54.2, 'Food & Dining')] },
  'Nothing moved': { snapshots: worth(-3200, -3200), transactions: [spend('2026-11-10', 80, 'Children'), spend('2026-11-03', 80, 'Children')] },
};

async function answers(items) {
  const gateway = require('../services/gateway');
  const opts = { feature: 'weekly_recap', maxTokens: 700 };
  if (!process.argv.includes('--batch')) {
    return new Map(await Promise.all(items.map(async (i) => [i.id, await gateway.batches.single(i.messages, opts)])));
  }
  const id = await gateway.batches.send(items, opts);
  console.log(`Sent ${id}. Waiting, usually a few minutes.`);
  while (await gateway.batches.status(id) === 'running') await new Promise((r) => { setTimeout(r, 20000); });
  const out = await gateway.batches.results(id, opts);
  await gateway.batches.remove(id);
  console.log('Read and deleted.');
  return out;
}

async function main() {
  const items = Object.entries(WEEKS).map(([name, rows], i) => {
    const facts = recapFacts({ now, ...rows });
    return { id: `week-${i}`, name, rows, facts, messages: recapMessages(facts) };
  });
  if (process.argv.includes('--prompt')) {
    console.log(items[0].messages[0].content);
    for (const i of items) console.log(`\n=== ${i.id}: ${i.name}\n${i.messages[1].content}`);
    return;
  }
  const out = await answers(items.map(({ id, messages }) => ({ id, messages })));
  for (const i of items) {
    const wording = parseWording(out.get(i.id), i.facts);
    const recap = applyWording(buildWeeklyRecap({ now, ...i.rows, goals: [] }), wording, i.facts);
    console.log(`\n=== ${i.name}`);
    for (const [key, field] of Object.entries(SECTIONS)) {
      if (!i.facts.sections[key]) continue;
      console.log(`${wording?.[key] ? 'AI   ' : 'RULES'} ${key}: ${recap[field].copy.title}\n      ${recap[field].copy.body.join(' ')}`);
      if (wording?.[key]) continue;
      const { problem, wrote } = explainDrop(out.get(i.id), key, i.facts);
      console.log(`      Dropped: ${problem}\n      Claude wrote: ${JSON.stringify(wrote)}`);
    }
  }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
