'use strict';

// test/goals-plan.test.js — shared/goals.mjs (Goals page, Figma page 25):
// status, projected dates, money needed each month, Monthly plan, page
// totals, milestones, chart points and suggestions. No DB, no network.
// Dates are local and fixed (14 Dec 2026).

const assert = require('assert');

(async () => {
  const m = await import('../shared/goals.mjs');
  let passed = 0;
  const t = (name, fn) => { fn(); passed++; console.log('  ok', name); };
  const today = new Date(2026, 11, 14);
  const ym = (d) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : null);

  const emergency = { id: 1, name: 'Emergency fund', category: 'emergency', source_type: 'account', source_ref: 'cash:7', target_amount: 25200, current_amount: 18900, baseline_amount: 12000, monthly_amount: 900, target_date: '2027-06-30', created_at: '2026-03-01T00:00:00Z' };
  const home = { id: 2, name: 'Home deposit', category: 'home', source_type: 'category', source_ref: 'Home deposit', target_amount: 120000, current_amount: 34500, monthly_amount: 1600, target_date: '2030-12-01', created_at: '2025-03-01T00:00:00Z' };
  const hecs = { id: 3, name: 'Pay off HECS-HELP', category: 'debt', source_type: 'account', source_ref: 'debt:3', target_amount: 18200, current_amount: 3850, baseline_amount: 18200, monthly_amount: null, target_date: null, created_at: '2025-12-14T00:00:00Z' };
  const trip = { id: 4, name: 'Japan trip', category: 'travel', source_type: 'manual', target_amount: 6000, current_amount: 2400, monthly_amount: 400, target_date: '2027-10-01', created_at: '2026-06-01T00:00:00Z' };

  t('monthlyRate: the set amount, else gain per month for linked goals, null for manual', () => {
    assert.strictEqual(m.monthlyRate(emergency, today), 900);
    assert.strictEqual(m.monthlyRate(hecs, today), 320.83); // 3850 cleared over 12 months
    assert.strictEqual(m.monthlyRate({ ...trip, monthly_amount: null }, today), null);
    const grew = { source_type: 'cash', current_amount: 79228, baseline_amount: 73228, created_at: '2026-06-01T00:00:00Z' };
    assert.strictEqual(m.monthlyRate(grew, today), 1000); // 6000 over 6 months
    assert.strictEqual(m.monthlyRate({ ...grew, source_type: 'super' }, today), null); // market goal: no straight line
    assert.strictEqual(m.monthlyRate({ ...grew, source_type: 'super', monthly_amount: 500 }, today), 500);
    assert.strictEqual(m.monthlyRate({ source_type: 'cash', current_amount: 100, baseline_amount: 500, created_at: '2026-01-01' }, today), null);
  });

  t('projectedDate and neededMonthly', () => {
    assert.strictEqual(ym(m.projectedDate(emergency, today)), '2027-07'); // 6300/900 = 7 months
    assert.strictEqual(m.neededMonthly(emergency, today), 1050); // 6300 over 6 months
    assert.strictEqual(ym(m.projectedDate(home, today)), '2031-06'); // 85500/1600 = 53.4 → 54 months
    assert.strictEqual(m.neededMonthly(home, today), 1790); // 85500 / 48 months = 1781.25 → next $10
  });

  t('goalStatus: behind when the projected month is after the target month', () => {
    assert.strictEqual(m.goalStatus(home, today).key, 'behind');
    assert.strictEqual(m.goalStatus({ ...emergency, target_date: '2027-07-31' }, today).key, 'on_track');
    assert.strictEqual(m.goalStatus(emergency, today).key, 'behind');
    assert.strictEqual(m.goalStatus(trip, today).key, 'on_track'); // 3600/400 = 9 months → Sep 2027
    const s = m.goalStatus(hecs, today);
    assert.strictEqual(s.key, 'on_track');
    assert.strictEqual(ym(s.projected), '2030-09'); // 14350 / 320.83 = 44.7 → 45 months
    assert.strictEqual(m.goalStatus({ ...trip, current_amount: 6000 }, today).key, 'reached');
    assert.strictEqual(m.goalStatus({ ...trip, reached: true }, today).key, 'reached');
    assert.strictEqual(m.goalStatus({ ...trip, monthly_amount: null, target_date: null }, today).key, 'no_date');
  });

  t('market goals (super, investments, net worth) without a monthly amount are "tracking"', () => {
    const sup = { source_type: 'super', target_amount: 595000, current_amount: 79228, baseline_amount: 70000, target_date: '2061-03-14', created_at: '2026-02-01' };
    assert.strictEqual(m.goalStatus(sup, today).key, 'tracking');
    assert.strictEqual(m.isMarketGoal(sup), true);
    assert.strictEqual(m.goalStatus({ ...sup, current_amount: 600000 }, today).key, 'reached');
    assert.deepStrictEqual(m.goalsSummary([sup], today), { active: 1, onTrack: 0, behind: 0, saved: 0, planned: 0 });
  });

  t('goalStatus without a rate compares progress with time used', () => {
    const g = { source_type: 'manual', target_amount: 1000, current_amount: 100, target_date: '2027-06-14', created_at: '2026-06-14' };
    assert.strictEqual(m.goalStatus(g, today).key, 'behind'); // 10% done, 50% of the time used
    assert.strictEqual(m.goalStatus({ ...g, current_amount: 480 }, today).key, 'on_track');
  });

  t('goalStatus: a new goal with nothing saved and no monthly amount has not started', () => {
    const g = { source_type: 'manual', target_amount: 2450.75, current_amount: 0, target_date: '2027-12-01', created_at: '2026-12-14' };
    assert.strictEqual(m.goalStatus(g, today).key, 'not_started');
    assert.deepStrictEqual(m.goalsSummary([g], today), { active: 1, onTrack: 0, behind: 0, saved: 0, planned: 0 });
    assert.strictEqual(m.goalStatus({ ...g, created_at: null }, today).key, 'not_started');
    assert.strictEqual(m.goalStatus({ ...g, monthly_amount: 300 }, today).key, 'on_track');
    assert.strictEqual(m.goalStatus({ ...g, current_amount: 50 }, today).key, 'on_track');
    assert.strictEqual(m.goalStatus({ ...g, created_at: '2026-06-14' }, today).key, 'behind');
  });

  t('monthlyPlan splits the savings target by the amounts set', () => {
    const p = m.monthlyPlan([emergency, home, trip, hecs, { ...trip, id: 9, archived: true }], 3800);
    assert.deepStrictEqual(p.parts.map((x) => [x.name, x.amount]), [['Emergency fund', 900], ['Home deposit', 1600], ['Japan trip', 400]]);
    assert.strictEqual(p.assigned, 2900);
    assert.strictEqual(p.unassigned, 900);
    assert.strictEqual(m.monthlyPlan([emergency, home], 2000).unassigned, -500);
  });

  t('goalsSummary counts active goals and savings-funded totals', () => {
    const s = m.goalsSummary([emergency, home, hecs, trip, { ...trip, id: 8, archived: true }], today);
    assert.deepStrictEqual(s, { active: 4, onTrack: 2, behind: 2, saved: 55800, planned: 2900 });
  });

  t('goalMilestones marks reached ones and estimates the rest', () => {
    const ms = m.goalMilestones(home, today);
    assert.deepStrictEqual(ms.map((x) => [x.pct, x.amount, x.reached]), [[25, 30000, true], [50, 60000, false], [75, 90000, false], [100, 120000, false]]);
    assert.strictEqual(ym(ms[1].est), '2028-04'); // 25500/1600 = 15.9 → 16 months after Dec 2026
    assert.strictEqual(ms[0].est, null);
  });

  t('progressSeries: start → today, then projected to the target', () => {
    const s = m.progressSeries(trip, today);
    assert.deepStrictEqual(s.past, [{ date: '2026-06-01', value: 0 }, { date: '2026-12-14', value: 2400 }]);
    assert.deepStrictEqual(s.projected, [{ date: '2026-12-14', value: 2400 }, { date: '2027-09-01', value: 6000 }]);
    const h = m.progressSeries(emergency, today, [{ date: '2026-10-01', value: 16000 }, { date: '2026-12-14', value: 99 }]);
    assert.deepStrictEqual(h.past, [{ date: '2026-10-01', value: 16000 }, { date: '2026-12-14', value: 18900 }]);
    assert.deepStrictEqual(m.progressSeries({ ...trip, monthly_amount: null }, today).projected, []);
  });

  t('isSavingsGoal / isPayoff', () => {
    assert.strictEqual(m.isPayoff(hecs), true);
    assert.strictEqual(m.isSavingsGoal(hecs), false);
    assert.strictEqual(m.isSavingsGoal(emergency), true);
    assert.strictEqual(m.isSavingsGoal({ source_type: 'super' }), false);
  });

  t('emergencyTarget and goalSuggestions', () => {
    assert.strictEqual(m.emergencyTarget(4200), 25200);
    assert.strictEqual(m.emergencyTarget(4123), 24800);
    assert.strictEqual(m.emergencyTarget(0), 0);
    const s = m.goalSuggestions([emergency, home], { unassigned: 900, monthlyExpenses: 4200, debts: [{ name: 'HECS-HELP', balance: 18200 }] });
    assert.deepStrictEqual(s.map((x) => x.id), ['unassigned', 'debt', 'education']);
    assert.strictEqual(s[0].title, 'Give your unassigned $900 a goal');
    const fresh = m.goalSuggestions([], { monthlyExpenses: 4200 });
    assert.deepStrictEqual(fresh.map((x) => x.id), ['emergency', 'home', 'education']);
    assert.strictEqual(fresh[0].text, 'Six months of expenses is $25,200');
  });

  t('a removed account is "missing", not reached or on track', () => {
    const g = { ...hecs, current_amount: 0, source_missing: true };
    assert.strictEqual(m.goalStatus(g, today).key, 'missing');
    assert.strictEqual(m.goalStatus({ ...g, reached: true }, today).key, 'reached');
    const sum = m.goalsSummary([g], today);
    assert.strictEqual(sum.onTrack + sum.behind, 0);
  });

  t('a target date that has passed is behind, but the day itself is not', () => {
    const due = (target_date) => m.goalStatus({ ...trip, monthly_amount: null, target_date }, new Date(2026, 11, 14)).key;
    assert.strictEqual(due('2026-12-13'), 'behind');
    assert.strictEqual(m.isPastDue({ target_date: '2026-12-13' }, new Date(2026, 11, 14, 9)), true);
    assert.strictEqual(m.isPastDue({ target_date: '2026-12-14' }, new Date(2026, 11, 14, 23)), false);
    const sup = { source_type: 'super', target_amount: 595000, current_amount: 79228, baseline_amount: 70000, target_date: '2026-01-01', created_at: '2025-02-01' };
    assert.strictEqual(m.goalStatus(sup, today).key, 'behind');
  });

  t('saved so far counts each balance once', () => {
    const on = (id, source_ref, current_amount) => ({ id, name: `Goal ${id}`, source_type: 'account', source_ref, target_amount: 90000, current_amount });
    const saved = (goals) => m.goalsSummary(goals, today).saved;
    assert.strictEqual(saved([on(1, 'cash:1', 5000), on(2, 'cash:1', 5000), on(3, 'cash:2', 700.5)]), 5700.5);
    // Total cash already holds both accounts; an amount entered by hand is separate.
    const cash = { id: 4, source_type: 'cash', target_amount: 90000, current_amount: 6000 };
    assert.strictEqual(saved([on(1, 'cash:1', 5000), cash, { ...cash, id: 5 }, { ...trip, current_amount: 2400 }]), 8400);
  });

  t('a new goal starts on an account no active goal follows', () => {
    const accounts = [{ key: 'cash:1' }, { key: 'cash:2' }];
    const g = { id: 1, source_type: 'account', source_ref: 'cash:1' };
    assert.strictEqual(m.defaultAccount(accounts, [g]).key, 'cash:2');
    assert.strictEqual(m.defaultAccount(accounts, [{ ...g, archived: true }]).key, 'cash:1');
    assert.strictEqual(m.defaultAccount(accounts, [g, { ...g, id: 2, source_ref: 'cash:2' }]).key, 'cash:1');
    assert.strictEqual(m.defaultAccount([], [g]), null);
    assert.strictEqual(m.goalsOnAccount([g], 'cash:1', '1').length, 0);
  });

  t('average expenses use full months only', () => {
    const rows = [{ key: '2026-08', expenses: 0 }, { key: '2026-09', expenses: 900 }, { key: '2026-10', expenses: 4000 }, { key: '2026-11', expenses: 4200 }, { key: '2026-12', expenses: 1500 }];
    assert.strictEqual(m.averageFullMonths(rows, '2026-09-21', '2026-12-10', '2026-12'), 4100);
    assert.strictEqual(m.averageFullMonths(rows, '2026-09-03', '2026-12-10', '2026-12'), 3033);
    assert.strictEqual(m.averageFullMonths(rows.slice(4), '2026-12-05', '2026-12-10', '2026-12'), 1500); // nothing full yet
    assert.strictEqual(m.averageFullMonths(rows, null, null), 0);
    // Imports that stopped: the empty months since then don't pull it down.
    const old = [900, 5000, 5000, 5000, 1000, 0, 0].map((expenses, i) => ({ key: `2026-0${i + 1}`, expenses }));
    assert.strictEqual(m.averageFullMonths(old, '2026-01-20', '2026-05-09', '2026-12'), 5000);
    assert.strictEqual(m.averageFullMonths(old, '2026-01-20', '2026-04-30', '2026-12'), 5000);
  });

  console.log(`goals-plan: ${passed} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
