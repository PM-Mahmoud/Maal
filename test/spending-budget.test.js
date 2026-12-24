'use strict';

// test/spending-budget.test.js — shared/spending-budget.mjs (Spending › Budget):
// goal split, months until a date, month elapsed, cash flow outlook, pace.
// No DB, no network. Dates are local and fixed.

const assert = require('assert');

(async () => {
  const m = await import('../shared/spending-budget.mjs');
  let passed = 0;
  const t = (name, fn) => { fn(); passed++; console.log('  ok', name); };
  const today = new Date(2026, 11, 14); // 14 Dec 2026

  t('monthsUntil counts whole months, at least 1, null for past or missing', () => {
    assert.strictEqual(m.monthsUntil('2027-04-13', today), 4);
    assert.strictEqual(m.monthsUntil('2026-12-20', today), 1);
    assert.strictEqual(m.monthsUntil('2026-12-01', today), null);
    assert.strictEqual(m.monthsUntil(null, today), null);
    assert.strictEqual(m.monthsUntil('nope', today), null);
  });

  t('goalSplit gives each dated goal its monthly need, rest unassigned', () => {
    const goals = [
      { id: 1, name: 'Emergency fund', target_amount: '25200', current_amount: '18900', target_date: '2027-04-13' }, // 6300/4 = 1575 → 1580
      { id: 2, name: 'Japan trip', target_amount: 6000, current_amount: 2400, target_date: '2027-07-02' },        // 3600/7 = 514.3 → 520
      { id: 3, name: 'No date', target_amount: 1000, current_amount: 0 },
      { id: 4, name: 'Done', target_amount: 500, current_amount: 600, target_date: '2027-01-01' },
    ];
    const s = m.goalSplit(goals, 3800, today);
    assert.deepStrictEqual(s.parts.map((p) => [p.name, p.amount]), [['Emergency fund', 1580], ['Japan trip', 520]]);
    assert.strictEqual(s.unassigned, 1700);
    assert.strictEqual(s.total, 3800);
  });

  t('goalSplit scales down when needs exceed the target and never overspends', () => {
    const goals = [
      { id: 1, name: 'A', target_amount: 3000, current_amount: 0, target_date: '2027-01-20' }, // 1 month → 3000
      { id: 2, name: 'B', target_amount: 1000, current_amount: 0, target_date: '2027-01-20' }, // 1000
    ];
    const s = m.goalSplit(goals, 1000, today);
    assert.deepStrictEqual(s.parts.map((p) => p.amount), [750, 250]);
    assert.strictEqual(s.unassigned, 0);
    const z = m.goalSplit(goals, -200, today);
    assert.deepStrictEqual(z.parts.map((p) => p.amount), [0, 0]);
    assert.strictEqual(z.total, 0);
  });

  t('goalSplit uses Monthly plan amounts first and skips archived or reached goals', () => {
    const goals = [
      { id: 1, name: 'Emergency fund', target_amount: 25200, current_amount: 18900, monthly_amount: 900, target_date: '2027-06-30' },
      { id: 2, name: 'Home deposit', target_amount: 120000, current_amount: 34500, monthly_amount: '1600' },
      { id: 3, name: 'Auto', target_amount: 2000, current_amount: 0, target_date: '2027-04-20' }, // 2000/4 = 500
      { id: 4, name: 'Archived', target_amount: 9000, current_amount: 0, monthly_amount: 400, archived: true },
      { id: 5, name: 'Reached', target_amount: 6000, current_amount: 6000, monthly_amount: 400, reached: true },
      { id: 6, name: 'Zero', target_amount: 900, current_amount: 0, monthly_amount: 0, target_date: '2027-04-20' },
    ];
    const s = m.goalSplit(goals, 3800, today);
    assert.deepStrictEqual(s.parts.map((p) => [p.name, p.amount]), [['Emergency fund', 900], ['Home deposit', 1600], ['Auto', 500]]);
    assert.strictEqual(s.unassigned, 800);
    // Fixed amounts are never scaled; auto goals share only what is left.
    const tight = m.goalSplit(goals, 2700, today);
    assert.deepStrictEqual(tight.parts.map((p) => p.amount), [900, 1600, 200]);
    assert.strictEqual(tight.unassigned, 0);
    assert.strictEqual(tight.over, 0);
    // The member planned more than they can save: say by how much.
    const over = m.goalSplit(goals.filter((g) => g.id !== 3), 2260, today);
    assert.deepStrictEqual([over.unassigned, over.over], [0, 240]);
  });

  t('monthElapsedPct', () => {
    assert.strictEqual(m.monthElapsedPct(new Date(2026, 11, 4)), 13);
    assert.strictEqual(m.monthElapsedPct(new Date(2026, 1, 28)), 100);
  });

  t('cashOutlook works balances back from today and projects forward', () => {
    const history = [
      { key: '2026-10', year: 2026, month: 9, income: 7300, expenses: 3400, net: 3900 },
      { key: '2026-11', year: 2026, month: 10, income: '7300', expenses: '3200', net: 4100 },
      { key: '2026-12', year: 2026, month: 11, income: 3650, expenses: 2486, net: 1164 },
    ];
    const o = m.cashOutlook({ history, cashToday: 43210, monthlyIncome: 7300, monthlyBudget: 3500, ahead: 2 });
    assert.deepStrictEqual(o.months.map((x) => x.balance), [37946, 42046, 43210, 47010, 50810]);
    assert.deepStrictEqual(o.months.map((x) => x.projected), [false, false, false, true, true]);
    assert.deepStrictEqual(o.months.slice(3).map((x) => x.key), ['2027-01', '2027-02']);
    assert.strictEqual(o.cashEnd, 50810);
    assert.strictEqual(o.change, 7600);
    assert.strictEqual(o.monthlySavings, 3800);
  });

  t('cashOutlook with spending above income projects a fall', () => {
    const o = m.cashOutlook({ history: [], cashToday: 1000, monthlyIncome: 0, monthlyBudget: 300, ahead: 3 });
    assert.strictEqual(o.cashEnd, 100);
    assert.strictEqual(o.change, -900);
  });

  t('budgetPace', () => {
    assert.deepStrictEqual(m.budgetPace({ spent: 2486, budget: 3500, today: new Date(2026, 11, 4) }), { usedPct: 71, elapsedPct: 13, status: 'ahead' });
    assert.strictEqual(m.budgetPace({ spent: 1000, budget: 3500, today: new Date(2026, 11, 14) }).status, 'under');
    assert.strictEqual(m.budgetPace({ spent: 4000, budget: 3500, today }).status, 'over');
    assert.strictEqual(m.budgetPace({ spent: 10, budget: 0, today }), null);
  });

  console.log(`spending-budget: ${passed} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
