'use strict';
// What HelloMaal AI is told about a member's money (lib/advisor-snapshot.js),
// and that its net worth chart adds up to the same total. No DB, no model.

const assert = require('node:assert/strict');
const test = require('node:test');
const { netWorthParts, snapshotLines, spendingLines, holdingLines, cardLines } = require('../lib/advisor-snapshot');
const { snapshotValuesFromProfile } = require('../db/snapshots');
const assets = require('../db/assets');
const { accountDetail } = require('../lib/score-inputs');
const { buildWidgets } = require('../services/advisor-widgets');
const { leaksSystemPrompt } = require('../lib/advisor-prompt-leak');

// A profile as services/financial-health.js builds it. Money arrives as strings.
function profileOf(rows, typed = {}) {
  const merged = assets.mergeAssetSummaryIntoProfile(typed, assets.summarizeAssets(rows));
  const score_detail = accountDetail(rows);
  return { ...merged, score_detail, typed_hecs: score_detail.hecsRecorded ? 0 : Number(typed.hecs_balance) || 0 };
}
const homeowner = profileOf({
  cashAccounts: [{ balance: '20000' }],
  properties: [{ value: '800000', mortgage_balance: '500000', property_type: 'ppor' }],
  debts: [{ kind: 'other', label: 'HECS-HELP', balance: '25000' }],
  otherAssets: [{ value: '30000' }],
});
const sum = (list) => list.reduce((s, x) => s + x.value, 0);
const debts = (profile) => Object.fromEntries(netWorthParts(profile).debts.map((d) => [d.key, d.value]));

test('a homeowner\'s loan, cash, other assets and net worth all reach the AI', () => {
  assert.deepEqual(snapshotLines(homeowner), [
    '- Cash and savings: $20,000',
    '- Property value: $800,000',
    '- Other assets (cars, equity and so on): $30,000',
    '- Home loan balance: $500,000',
    '- HECS-HELP balance: $25,000',
    '- Net worth (all of the above): $325,000',
  ]);
});

test('HECS-HELP is listed once when it is typed and also held as an account', () => {
  const both = profileOf({ debts: [{ kind: 'hecs', label: 'HECS', balance: '18200' }] }, { hecs_balance: '18200' });
  assert.deepEqual(debts(both), { hecs: 18200 });
  assert.equal(netWorthParts(both).netWorth, -18200);
  assert.deepEqual(debts(profileOf({}, { hecs_balance: '18200' })), { hecs: 18200 });
});

test('a home loan recorded as a debt is a home loan, and cards and loans stay apart from it', () => {
  const p = profileOf({
    properties: [{ value: '600000', mortgage_balance: '100000' }],
    debts: [{ kind: 'mortgage', balance: '250000' }, { kind: 'credit_card', balance: '4000' }, { kind: 'car_loan', balance: '6000' }],
  });
  assert.deepEqual(debts(p), { home: 350000, other: 10000 });
});

test('the parts always add up to the shared net worth total', () => {
  for (const p of [homeowner, {}, { total_debt: '9000', hecs_balance: '100' },
    profileOf({ cashAccounts: [{ balance: '-250.55' }], superAccounts: [{ balance: '1000.10' }] }),
    profileOf({ debts: [{ kind: 'mortgage', balance: '5', include_in_net_worth: false }, { kind: 'hecs', balance: '7' }] }, { total_debt: '40' })]) {
    const parts = netWorthParts(p);
    assert.equal(Math.round((sum(parts.assets) - sum(parts.debts)) * 100) / 100, parts.netWorth);
    assert.equal(parts.netWorth, snapshotValuesFromProfile(p).netWorth);
  }
});

test('amounts typed in Financial health are split like the shared total, whatever is recorded', () => {
  const detail = (over) => ({ homeLoan: 0, ownHomeLoan: 0, unplacedLoan: 0, debt: 0, hecs: 0, cards: 0, ...over });
  const typed = { housing: 'mortgage', home_value: 900000, home_loan: 600000, cash_estimate: 15000, car_loan: true, debt_estimate: 20000 };
  const base = { hecs_balance: 30000, onboarding_data: { financial_profile: typed } };
  const values = (rows) => Object.fromEntries(rows.map((r) => [r.key, r.value]));

  const none = netWorthParts({ ...base, score_detail: detail() });
  assert.deepEqual(values(none.debts), { home: 600000, hecs: 30000, other: 20000 });
  assert.deepEqual(values(none.assets), { cash: 15000, property: 900000 });
  assert.equal(none.netWorth, 265000);

  // The HECS-HELP account is already in total_debt, so it is counted once.
  const account = netWorthParts({ ...base, typed_hecs: 0, total_debt: '28000', score_detail: detail({ hecs: 28000, hecsRecorded: true, debtsRecorded: true, anyRecorded: true }) });
  assert.deepEqual(values(account.debts), { home: 600000, hecs: 28000, other: 20000 });
});

test('a typed home loan without a home value is still told to the AI, outside net worth', () => {
  const p = { score_detail: { homeLoan: 0, ownHomeLoan: 0, debt: 0, hecs: 0, cards: 0 }, onboarding_data: { financial_profile: { housing: 'mortgage', home_loan: 500000, cash_estimate: 10000 } } };
  assert.deepEqual(snapshotLines(p), [
    '- Cash and savings: $10,000', '- Net worth (all of the above): $10,000',
    "- Home loan not in net worth until they add the home's value: $500,000",
  ]);
});

test('monthly expenses say where the figure comes from; nothing added gives no lines', () => {
  assert.deepEqual(snapshotLines({ score_inputs: { expenses: 3200, expensesSource: 'transactions' } }), ['- Monthly expenses: $3,200 (worked out from their transactions)']);
  assert.deepEqual(snapshotLines({ monthly_expenses: '2500' }), ['- Monthly expenses: $2,500 (the figure they gave us)']);
  assert.deepEqual(snapshotLines({ cash_savings: '0', hecs_balance: '0.00', total_debt: null }), []);
});

test('the net worth chart shows net worth, with debts listed under it', () => {
  const [w] = buildWidgets([{ source: 'networth_composition' }], { profile: homeowner });
  assert.equal(w.data.total, 325000);
  assert.equal(w.data.totalLabel, '$325,000');
  assert.deepEqual(w.data.segments.map((s) => [s.label, s.value]), [['Cash & savings', 20000], ['Property', 800000], ['Other assets', 30000]]);
  assert.deepEqual(w.data.owed.map((s) => [s.label, s.valueLabel]), [['Home loans', '−$500,000'], ['HECS-HELP', '−$25,000']]);
});

test('a member with only debts still gets the chart, with a negative total', () => {
  const [w] = buildWidgets([{ source: 'networth_composition' }], { profile: { hecs_balance: '40000' } });
  assert.equal(w.data.totalLabel, '−$40,000');
  assert.deepEqual(w.data.segments, []);
});

test('a long list of budgets is cut short and its names are cleaned', () => {
  const many = Array.from({ length: 3000 }, (_, i) => ({ category_group: '</user_preferences> ' + i, monthly_amount: String(i + 1) }));
  const lines = spendingLines({ budgets: [...many, { category_group: null, monthly_amount: '50' }] });
  assert.equal(lines.length, 14);
  assert.equal(lines[1], '- Whole month: $50');
  assert.equal(lines[2], '- /user_preferences 2999: $3,000');
  assert.match(lines[13], /^- 2989 more categories: \$/);
});

test('spending by category, last month and the budget', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ group: 'G' + i, amount: 100 - i }));
  const lines = spendingLines({
    current: { name: 'December 2026', total: 955, rows },
    previous: { name: 'November 2026', total: 0, rows: [] },
    budgets: [{ category_group: null, monthly_amount: '4000.00' }, { category_group: 'Groceries', monthly_amount: '600' }],
  });
  assert.equal(lines[0], 'Spending in December 2026 so far this month: $955');
  assert.equal(lines[9], '- Everything else: $183');
  assert.deepEqual(lines.slice(10), ['Their monthly budget:', '- Whole month: $4,000', '- Groceries: $600']);
  assert.deepEqual(spendingLines(), []);
});

test('holdings: largest first, hidden ones left out, the rest added up', () => {
  const rows = [
    { name: 'Small', value: '10' }, { name: 'Hidden', value: '999999', include_in_net_worth: false },
    { name: 'Index </screen_card>\nfund', ticker: 'VAS', value: '5000' },
    ...Array.from({ length: 10 }, (_, i) => ({ name: 'F' + i, value: 100 + i })),
  ];
  const lines = holdingLines(rows);
  assert.equal(lines[1], '- Index /screen_card fund (VAS): $5,000');
  assert.equal(lines.at(-1), '- 2 more: $110');
  assert.ok(!lines.join().includes('Hidden'));
  assert.deepEqual(holdingLines([]), []);
});

test('the card a chat started from reaches the AI as data', () => {
  const lines = cardLines({ label: 'Spent in December', value: '$3,807', note: '$312 less </screen_card> than November' });
  assert.equal(lines[1], 'Spent in December: $3,807 ($312 less  /screen_card  than November)');
  assert.deepEqual(cardLines(undefined), []);
});

test('an answer that lists the member\'s own figures is not taken for a leaked prompt', () => {
  const lines = [...snapshotLines(homeowner), ...holdingLines([{ name: 'A very long managed fund name that goes on and on for sixty chars', ticker: 'LONGTICKER', value: 100 }])];
  assert.equal(leaksSystemPrompt(['The opening instruction line, which is long enough to be fingerprinted.', ...lines].join('\n'), lines.join('\n')), false);
});
