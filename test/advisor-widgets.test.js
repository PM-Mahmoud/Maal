'use strict';
// Deterministic tests for services/advisor-widgets.js — the generative-UI layer
// for Ask Maal. No model/network: we test directive parsing, source whitelist
// enforcement, server-side data computation, and internal-only citations.

const assert = require('assert');
const W = require('../services/advisor-widgets');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + e.message); failed++; }
}

const ctx = {
  profile: { cash_savings: 20000, investment_portfolio: 30000, super_balance: 50000, property_value: 0 },
  maal: { hasData: true, score: 72, band: 'Good', pillars: [{ label: 'Savings buffer', score: 80 }, { label: 'Debt', score: 60 }] },
  snapshots: [
    { snap_date: new Date(2026, 4, 1), net_worth: 90000 },
    { snap_date: '2026-06-01', net_worth: 95000 },
    { snap_date: '2026-07-01', net_worth: 100000 },
  ],
  transactions: [{ amount: 5000 }, { amount: -1200 }, { amount: -800 }],
  goals: [{ name: 'House deposit', current: 40000, target: 100000 }],
};

console.log('\nparseDirectives');

test('extracts a widget request and strips the fenced block from the reply', () => {
  const raw = 'Here is your split.\n```maal-widget {"source":"networth_composition","title":"Your money"}```\nHope that helps.';
  const p = W.parseDirectives(raw);
  assert.strictEqual(p.widgetRequests.length, 1);
  assert.strictEqual(p.widgetRequests[0].source, 'networth_composition');
  assert.strictEqual(p.widgetRequests[0].title, 'Your money');
  assert.ok(!p.text.includes('maal-widget'), 'block stripped from visible text');
  assert.ok(p.text.includes('Here is your split.') && p.text.includes('Hope that helps.'));
});

test('extracts follow-up questions (max 3) and strips them', () => {
  const raw = 'Answer.\n```maal-followups ["A?","B?","C?","D?"]```';
  const p = W.parseDirectives(raw);
  assert.deepStrictEqual(p.followUps, ['A?', 'B?', 'C?']);
  assert.ok(!p.text.includes('maal-followups'));
});

test('a heading written for the follow-up questions goes with them (HEL-417)', () => {
  const block = '```maal-followups ["A?","B?"]```';
  for (const heading of ['Follow-up questions:', 'Other questions you might have next:', '**Follow-up questions:**', 'Questions you might ask next:', 'FOLLOW-UP QUESTIONS:']) {
    for (const raw of ['Check the page.\n\n' + heading + '\n' + block, 'Check the page. ' + heading + '\n\n' + block]) {
      const p = W.parseDirectives(raw);
      assert.strictEqual(p.text, 'Check the page.', JSON.stringify(raw));
      assert.deepStrictEqual(p.followUps, ['A?', 'B?']);
    }
  }
});

test('a follow-up heading on its own line needs no colon (HEL-417)', () => {
  for (const heading of ['Follow-up questions', '**Follow-up questions**', '## Follow-up questions', '_Follow-up questions_']) {
    assert.strictEqual(W.parseDirectives('Check the page.\n\n' + heading + '\n```maal-followups ["A?"]```').text, 'Check the page.', heading);
  }
});

test('text before the follow-up block that is part of the answer stays (HEL-417)', () => {
  const block = '\n```maal-followups ["A?"]```';
  for (const text of [
    'A financial counsellor can answer your questions.',
    'Ask your fund these questions:\n- What is the age limit?\n- What does it cost?',
    'Follow-up questions:\n1. What is your income?',
    'You asked two questions: the first is about tax.',
    '**Take these questions to your broker**',
    'Before you lodge, ask your agent these two questions:',
  ]) assert.strictEqual(W.parseDirectives(text + block).text, text);
  // No block: nothing is removed.
  assert.strictEqual(W.parseDirectives('Done.\n\nFollow-up questions:').text, 'Done.\n\nFollow-up questions:');
});

test('a stray <br> and questions repeated from the buttons are cut from the end (HEL-426)', () => {
  const qs = ['What would my repayment be on $90,000?', 'How does a voluntary repayment change this?', "Does HECS indexation apply before or after my repayment?"];
  const block = '```maal-followups ' + JSON.stringify(qs) + '```';
  const answer = 'You would repay about $9,077.';
  for (const raw of [
    answer + '\n\n<br>',
    answer + '\n\n<br>\n' + block,
    answer + '\n' + block + '\n\n<br/>',
    answer + '\n\n' + qs.join(' ') + '\n\n' + block,
    answer + '\n\n' + block + '\n\n' + qs.join(' '),
    answer + '\n\n- ' + qs.join('\n- ') + '\n' + block,
    answer + '\n\n1. ' + qs[0] + '\n2. ' + qs[1] + '\n\n<br>\n\n' + block,
    answer + '\n\n**Follow-up questions:**\n' + qs.join('\n') + '\n' + block,
    answer + '\n\nYou might also ask:\n- ' + qs[0] + '\n' + block,
    answer + '\n\n' + qs[0] + '<br>' + qs[1] + '\n' + block,
    answer + '\n\n**' + qs[0] + '** ' + qs[1] + '\n' + block,
  ]) assert.strictEqual(W.parseDirectives(raw).text, answer, JSON.stringify(raw));
  assert.deepStrictEqual(W.parseDirectives(answer + '\n' + qs.join(' ') + block).followUps, qs);
});

test('a closing question of the answer itself stays, and an answer is never emptied (HEL-426)', () => {
  const block = '\n```maal-followups ["What is a HELP debt?","How is it indexed?"]```';
  for (const text of [
    'It depends on your visa.\n\nWhich visa do you hold?',
    'It depends.\n\nWhich visa do you hold? What is a HELP debt?',
    'Ask your provider: What is a HELP debt?',
    'Line one<br>line two.',
    'What is a HELP debt?',
  ]) assert.strictEqual(W.parseDirectives(text + block).text, text);
  const long = 'What happens to my repayments ' + 'and my balance '.repeat(8) + 'next year?';
  assert.strictEqual(W.parseDirectives('Done.\n\n' + long + '\n```maal-followups [' + JSON.stringify(long) + ']```').text, 'Done.');
  // A long run of spaces is not slow to trim.
  const started = Date.now();
  W.parseDirectives('a' + ' '.repeat(50000) + 'b');
  assert.ok(Date.now() - started < 500);
  // No buttons: questions at the end are part of the answer.
  assert.strictEqual(W.parseDirectives('Done.\n\nHow is it indexed?').text, 'Done.\n\nHow is it indexed?');
});

test('malformed JSON in a directive is ignored, not thrown', () => {
  const p = W.parseDirectives('Text\n```maal-widget {not json}```');
  assert.strictEqual(p.widgetRequests.length, 0);
  assert.strictEqual(p.text, 'Text');
});

test('plain reply with no directives passes through unchanged', () => {
  const p = W.parseDirectives('Just words.');
  assert.strictEqual(p.text, 'Just words.');
  assert.strictEqual(p.widgetRequests.length, 0);
  assert.deepStrictEqual(p.followUps, []);
});

console.log('\nbuildWidgets (whitelist + server-side data)');

test('unknown sources are dropped (whitelist is authoritative)', () => {
  const built = W.buildWidgets([{ source: 'drop_tables' }, { source: 'networth_composition' }], ctx);
  assert.strictEqual(built.length, 1);
  assert.strictEqual(built[0].source, 'networth_composition');
});

test('donut data is computed from the user profile, not the model', () => {
  const [w] = W.buildWidgets([{ source: 'networth_composition' }], ctx);
  assert.strictEqual(w.type, 'donut');
  assert.strictEqual(w.data.total, 100000);
  const cash = w.data.segments.find((s) => s.label === 'Cash & savings');
  assert.strictEqual(cash.value, 20000);
  assert.strictEqual(cash.pct, 20);
  assert.ok(!w.data.segments.some((s) => s.label === 'Property'), 'zero-value segment excluded');
});

test('cashflow summary sums the real transactions', () => {
  const [w] = W.buildWidgets([{ source: 'cashflow_summary' }], ctx);
  assert.strictEqual(w.type, 'stat-cards');
  const byLabel = Object.fromEntries(w.data.cards.map((c) => [c.label, c.value]));
  assert.strictEqual(byLabel['Money in'], '$5,000');
  assert.strictEqual(byLabel['Money out'], '$2,000');
  assert.ok(byLabel['Net'].includes('3,000'));
});

test('line trend needs ≥2 points; empty data renders nothing', () => {
  const [w] = W.buildWidgets([{ source: 'net_worth_trend' }], ctx);
  assert.strictEqual(w.data.points.length, 3);
  assert.deepStrictEqual(w.data.labels, ['2026-05-01', '2026-06-01', '2026-07-01']);
  const none = W.buildWidgets([{ source: 'net_worth_trend' }], { snapshots: [{ net_worth: 1 }] });
  assert.strictEqual(none.length, 0, 'single-point trend is dropped');
});

test('de-dupes repeated sources and caps at 2 widgets', () => {
  const built = W.buildWidgets(
    [{ source: 'networth_composition' }, { source: 'networth_composition' }, { source: 'score_breakdown' }, { source: 'goals_summary' }],
    ctx
  );
  assert.strictEqual(built.length, 2);
  assert.strictEqual(built[0].source, 'networth_composition');
  assert.strictEqual(built[1].source, 'score_breakdown');
});

test('empty context yields no widgets (never an empty chart)', () => {
  const built = W.buildWidgets([{ source: 'networth_composition' }, { source: 'goals_summary' }], { profile: {}, goals: [] });
  assert.strictEqual(built.length, 0);
});

test('a member with no scored part gets no score table of "Not included yet" rows', () => {
  const maal = { hasData: false, pillars: [{ label: 'Liquidity', score: null }, { label: 'Super', score: null }] };
  assert.strictEqual(W.buildWidgets([{ source: 'score_breakdown' }], { maal }).length, 0);
  maal.pillars[0].score = 0;
  assert.strictEqual(W.buildWidgets([{ source: 'score_breakdown' }], { maal })[0].data.rows[1].Score, 'Not included yet');
});

console.log('\ninternalCitations (cite app data, never web/RAG)');

test('citations come from the widgets used + vault doc, not external sources', () => {
  const built = W.buildWidgets([{ source: 'networth_composition' }], ctx);
  const cites = W.internalCitations(built, { isaacusGrounding: { filename: 'payslip.pdf' } });
  const labels = cites.map((c) => c.label);
  assert.ok(labels.includes('Your portfolio'));
  assert.ok(labels.includes('Vault: payslip.pdf'));
  // Nothing resembling a web/knowledge source.
  assert.ok(!labels.some((l) => /http|knowledge|source \[/i.test(l)));
});

test('no widgets and no vault doc → no citations', () => {
  assert.deepStrictEqual(W.internalCitations([], {}), []);
});

console.log('\nrenderSaved (dashboard live re-render)');

test('renders a saved widget live from its source', () => {
  const spec = W.renderSaved('score_breakdown', 'My score', ctx);
  assert.strictEqual(spec.type, 'table');
  assert.strictEqual(spec.title, 'My score');
  assert.strictEqual(spec.data.rows.length, 2);
});

test('unknown or empty saved source returns null', () => {
  assert.strictEqual(W.renderSaved('bogus', 't', ctx), null);
  assert.strictEqual(W.renderSaved('goals_summary', 't', { goals: [] }), null);
});

console.log('\nwidgetInstructions');

test('instruction block lists only whitelisted sources', () => {
  const instr = W.widgetInstructions();
  Object.keys(W.WIDGET_SOURCES).forEach((s) => assert.ok(instr.includes(s), 'mentions ' + s));
  assert.ok(instr.includes('maal-widget') && instr.includes('maal-followups'));
});

test('calculator figure cards cite the constants set they used', () => {
  const { internalCitations } = require('../services/advisor-widgets');
  const cites = internalCitations([{ source: 'income_tax_estimate', type: 'figures', cite: 'ATO rates for FY 2026-27 (HelloMaal reviewed figures)' }], {});
  assert.deepEqual(cites, [{ label: 'ATO rates for FY 2026-27 (HelloMaal reviewed figures)' }]);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) process.exit(1);
