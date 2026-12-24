'use strict';
// test/equity.test.js — deterministic tests for lib/equity.js (HEL-153..156):
// vesting maths, grant value, exercise cost, ESS tax estimate, visible equity
// for net worth, and input validation. No DB.

const assert = require('node:assert/strict');
const test = require('node:test');
const eq = require('../lib/equity');
const { estimateTax } = require('../lib/tax');

const company = { id: 1, name: 'Kestrel Robotics', company_type: 'private', market_value: '4.00', latest_share_price: '5.00' };
const ASOF = '2026-11-30';

const option = {
  id: 11, grant_ref: 'KR-001', grant_type: 'option', quantity: '4800', grant_date: '2024-01-15', exercise_price: '1.00',
  exercised: '0', tax_treatment: 'deferred', has_schedule: true, vesting_start: '2024-01-15', vesting_months: 48,
  cliff_months: 12, vesting_frequency: 'monthly', show_in_net_worth: true,
};

test('dates: addMonths clamps to month end, monthsBetween counts anniversaries', () => {
  assert.equal(eq.addMonths('2024-01-31', 1), '2024-02-29');
  assert.equal(eq.addMonths('2025-01-31', 1), '2025-02-28');
  assert.equal(eq.addMonths('2024-11-15', 2), '2025-01-15');
  assert.equal(eq.addMonths('2024-03-15', -3), '2023-12-15');
  assert.equal(eq.monthsBetween('2024-01-15', '2024-02-14'), 0);
  assert.equal(eq.monthsBetween('2024-01-15', '2024-02-15'), 1);
  assert.equal(eq.monthsBetween('2024-01-31', '2024-02-29'), 1);
  assert.equal(eq.monthsBetween('2024-01-15', '2026-11-30'), 34);
  assert.equal(eq.monthsBetween('2024-01-15', '2023-12-20'), 0);
  assert.equal(eq.parseDay('2025-02-30'), null);
});

test('vesting: no schedule vests in full on the grant date', () => {
  const g = { grant_type: 'share', quantity: 100, grant_date: '2026-03-01', has_schedule: false };
  assert.equal(eq.vestedUnits(g, '2026-02-28'), 0);
  assert.equal(eq.vestedUnits(g, '2026-03-01'), 100);
  assert.deepEqual(eq.vestingEvents(g), [{ date: '2026-03-01', units: 100, cumulative: 100 }]);
  assert.deepEqual(eq.scheduleLabel(g), { title: 'Immediate', detail: 'No cliff' });
});

test('vesting: 4 years monthly with a 1 year cliff', () => {
  assert.equal(eq.vestedUnits(option, '2025-01-14'), 0);          // day before the cliff
  assert.equal(eq.vestedUnits(option, '2025-01-15'), 1200);       // 12/48 at the cliff
  assert.equal(eq.vestedUnits(option, '2025-02-15'), 1300);       // +100 a month
  assert.equal(eq.vestedUnits(option, ASOF), 3400);               // 34 months
  assert.equal(eq.vestedUnits(option, '2028-01-15'), 4800);
  assert.equal(eq.vestedUnits(option, '2030-01-01'), 4800);
  const events = eq.vestingEvents(option);
  assert.equal(events.length, 37);
  assert.deepEqual(events[0], { date: '2025-01-15', units: 1200, cumulative: 1200 });
  assert.deepEqual(events.at(-1), { date: '2028-01-15', units: 100, cumulative: 4800 });
  assert.equal(events.reduce((s, e) => s + e.units, 0), 4800);
  assert.deepEqual(eq.scheduleLabel(option), { title: '4 years, monthly', detail: '1 year cliff' });
});

test('vesting: quarterly rounds down to whole units and finishes exactly', () => {
  const g = { quantity: 1000, grant_date: '2025-01-01', has_schedule: true, vesting_months: 36, cliff_months: 0, vesting_frequency: 'quarterly' };
  assert.equal(eq.vestedUnits(g, '2025-03-31'), 0);
  assert.equal(eq.vestedUnits(g, '2025-04-01'), 83);              // floor(1000 × 3/36)
  assert.equal(eq.vestedUnits(g, '2027-12-31'), 916);             // 33 months
  assert.equal(eq.vestedUnits(g, '2028-01-01'), 1000);
  assert.equal(eq.vestingEvents(g).reduce((s, e) => s + e.units, 0), 1000);
});

test('grant value: options at the spread, exercised options and rights at full price', () => {
  const v = eq.grantView(option, company, ASOF);
  assert.equal(v.vested, 3400);
  assert.equal(v.unvested, 1400);
  assert.equal(v.vestedValue, 13600);                              // 3400 × (5 − 1)
  assert.equal(v.unvestedValue, 5600);
  assert.equal(v.value, 19200);
  assert.equal(v.nextVestDate, '2026-12-15');
  assert.equal(v.finalVestDate, '2028-01-15');
  assert.equal(v.deferralDeadline, '2039-01-15');                  // 15 years from grant

  const exercised = eq.grantView({ ...option, exercised: 400 }, company, ASOF);
  assert.equal(exercised.vestedValue, 400 * 5 + 3000 * 4);

  const underwater = eq.grantView({ ...option, exercise_price: 9 }, company, ASOF);
  assert.equal(underwater.value, 0);

  const right = { id: 12, grant_type: 'right', quantity: 200, grant_date: '2025-07-01', exercise_price: 0, has_schedule: false, tax_treatment: 'deferred' };
  assert.equal(eq.grantView(right, company, ASOF).vestedValue, 1000);
  const share = { id: 13, grant_type: 'share', quantity: 10, grant_date: '2026-03-01', exercise_price: 2, has_schedule: false, tax_treatment: 'upfront', exercised: 5 };
  const s = eq.grantView(share, company, ASOF);
  assert.equal(s.exercised, 0);                                     // shares are never exercised
  assert.equal(s.vestedValue, 50);
  assert.equal(s.deferralDeadline, null);
});

test('company summary and vesting chart', () => {
  const share = { id: 13, grant_ref: 'KR-002', grant_type: 'share', quantity: 10, grant_date: '2026-03-01', exercise_price: 2, has_schedule: false };
  const views = [option, share].map((g) => eq.grantView(g, company, ASOF));
  const s = eq.companySummary(views);
  assert.deepEqual(s, { netGrantValue: 19250, vestedValue: 13650, unvestedValue: 5600, vestedUnits: 3410, unvestedUnits: 1400, totalUnits: 4810 });

  const points = eq.vestingSchedule([option, share], company, ASOF);
  assert.equal(points[0].month, '2024-12');
  assert.equal(points[0].vested, 0);
  assert.equal(points[0].total, 4800);
  assert.equal(points.at(-1).month, '2028-01');
  assert.equal(points.at(-1).vested, 4810);
  const march = points.find((p) => p.month === '2026-03');
  assert.equal(march.monthUnits, 110);
  assert.deepEqual(march.events.map((e) => [e.grantRef, e.units, e.value]), [['KR-001', 100, 400], ['KR-002', 10, 50]]);
  assert.equal(eq.vestingSchedule([], company, ASOF).length, 0);
});

test('ESS tax estimate: incremental lib/tax.js tax on the discount', () => {
  const base = estimateTax({ annual_income: 120000, hecs_balance: 0 }, ASOF).total;
  const withDiscount = estimateTax({ annual_income: 130200, hecs_balance: 0 }, ASOF).total;
  assert.equal(eq.incrementalTax(120000, 10200, 0, ASOF), withDiscount - base);
  assert.equal(eq.incrementalTax(120000, 0, 0, ASOF), 0);
  // No income on the profile: the whole discount is taxed from $0.
  assert.equal(eq.incrementalTax(0, 30000, 0, ASOF), estimateTax({ annual_income: 30000 }, ASOF).total);

  const est = eq.exerciseEstimate([option], company, { income: 120000, asOf: ASOF });
  assert.equal(est.units, 3400);
  assert.equal(est.cost, 3400);                                    // 3400 × $1
  assert.equal(est.discount, 10200);                               // 3400 × (4 − 1) market value spread
  assert.equal(est.tax, withDiscount - base);
  assert.equal(est.total, est.cost + est.tax);

  const startup = eq.exerciseEstimate([{ ...option, tax_treatment: 'startup' }], company, { income: 120000, asOf: ASOF });
  assert.equal(startup.tax, 0);
  assert.equal(startup.cost, 3400);
  const upfront = eq.exerciseEstimate([{ ...option, tax_treatment: 'upfront' }], company, { income: 120000, asOf: ASOF });
  assert.equal(upfront.tax, 0);
  const shares = eq.exerciseEstimate([{ grant_type: 'share', quantity: 10, grant_date: '2026-01-01', exercise_price: 2 }], company, { asOf: ASOF });
  assert.deepEqual([shares.units, shares.cost, shares.tax], [0, 0, 0]);
});

test('visible equity: only vested value of grants shown in net worth', () => {
  const hidden = { ...option, id: 14, show_in_net_worth: false };
  const r = eq.visibleEquity([{ ...company, grants: [option, hidden] }], ASOF);
  assert.deepEqual(r, { total: 13600, accounts: [{ id: 'equity:11', label: 'Kestrel Robotics KR-001', value: 13600 }] });
  assert.deepEqual(eq.visibleEquity([], ASOF), { total: 0, accounts: [] });
  // String NUMERIC columns from Postgres are coerced.
  assert.equal(eq.visibleEquity([{ ...company, latest_share_price: '5', grants: [{ ...option, quantity: '4800' }] }], ASOF).total, 13600);
});

test('validateCompany', () => {
  assert.deepEqual(eq.validateCompany({ name: ' Kestrel ', company_type: 'private', market_value: '4', latest_share_price: 5 }).value,
    { name: 'Kestrel', company_type: 'private', market_value: 4, latest_share_price: 5, employment_status: 'employed' });
  assert.match(eq.validateCompany({ name: 'X', company_type: 'public', market_value: 1, latest_share_price: 1 }).error, /listed or private/);
  assert.match(eq.validateCompany({ name: 'X', company_type: 'listed', market_value: 0, latest_share_price: 1 }).error, /more than \$0/);
  assert.match(eq.validateCompany({ user_id: 2 }, { partial: true }).error, /Unknown fields: user_id/);
  assert.deepEqual(eq.validateCompany({ employment_status: 'left' }, { partial: true }).value, { employment_status: 'left' });
  assert.match(eq.validateCompany({}, { partial: true }).error, /Nothing/);
});

test('validateGrant', () => {
  const base = { grant_type: 'option', grant_ref: 'KR-001', quantity: 4800, grant_date: '2024-01-15', exercise_price: '1', has_schedule: false };
  const r = eq.validateGrant(base);
  assert.equal(r.value.tax_treatment, 'deferred');
  assert.equal(r.value.exercised, 0);
  assert.equal(r.value.vesting_months, null);
  const sched = eq.validateGrant({ ...base, has_schedule: true, vesting_months: 48, cliff_months: 12, vesting_frequency: 'monthly' }).value;
  assert.deepEqual([sched.vesting_start, sched.vesting_months, sched.cliff_months], ['2024-01-15', 48, 12]);
  assert.match(eq.validateGrant({ ...base, has_schedule: true, vesting_months: 12, cliff_months: 13 }).error, /cliff/);
  assert.match(eq.validateGrant({ ...base, quantity: 1.5 }).error, /whole number/);
  assert.match(eq.validateGrant({ ...base, exercised: 5000 }).error, /more than the quantity/);
  assert.match(eq.validateGrant({ ...base, grant_type: 'share', exercised: 1 }).error, /can’t be exercised/);
  assert.match(eq.validateGrant({ ...base, tax_treatment: 'startup' }, { companyType: 'listed' }).error, /unlisted/);
  assert.match(eq.validateGrant({ ...base, grant_type: 'nso' }).error, /option, right or share/);
  // Patch: merged with the stored row for cross-field checks.
  const existing = { ...base, exercised: 0, tax_treatment: 'deferred' };
  assert.deepEqual(eq.validateGrant({ show_in_net_worth: true }, { partial: true, existing }).value, { show_in_net_worth: true });
  assert.match(eq.validateGrant({ exercised: 9999 }, { partial: true, existing }).error, /more than the quantity/);
  assert.match(eq.validateGrant({ show_in_net_worth: 'yes' }, { partial: true, existing }).error, /true or false/);
});

test('two-digit years: refused, and rows already saved still load', () => {
  const base = { grant_type: 'option', grant_ref: 'KR-001', quantity: 4800, grant_date: '0020-01-07', exercise_price: '1', has_schedule: false };
  assert.match(eq.validateGrant(base).error, /year of the grant date/);
  assert.match(eq.validateGrant({ ...base, grant_date: '2204-01-07' }).error, /year of the grant date/);
  const sched = { has_schedule: true, vesting_months: 48, cliff_months: 12, vesting_frequency: 'monthly' };
  assert.match(eq.validateGrant({ ...base, ...sched, grant_date: '2020-01-07', vesting_start: '0020-01-07' }).error, /year of the vesting start/);
  for (const year of ['0001', '0020', '0024']) {
    const bad = { ...option, grant_date: `${year}-01-01`, vesting_start: `${year}-01-01` };
    const o = eq.equityOverview([{ ...company, grants: [bad] }], { asOf: ASOF });
    assert.equal(o.companies[0].grants[0].view.vested, 4800);
    assert.equal(o.companies[0].schedule[0].month, '1970-01');
    assert.equal(o.companies[0].schedule.at(-1).month, '2026-11');
    // It can still be hidden from net worth, and fixed.
    assert.equal(eq.validateGrant({ show_in_net_worth: false }, { partial: true, existing: bad }).value.show_in_net_worth, false);
    assert.equal(eq.validateGrant({ grant_date: '2020-01-07', vesting_start: '2020-01-07' }, { partial: true, existing: bad }).value.grant_date, '2020-01-07');
  }
});

test('vesting chart reaches today for a grant from 1970', () => {
  const old = { ...option, has_schedule: false, grant_date: '1970-06-01' };
  assert.equal(eq.vestingSchedule([old], company, ASOF).at(-1).month, '2026-11');
});

test('exercised units: no more than have vested', () => {
  const grant = { ...option, exercised: 0 };
  const patch = (exercised) => eq.validateGrant({ exercised }, { partial: true, existing: grant, asOf: ASOF });
  assert.equal(patch(3400).value.exercised, 3400);
  assert.match(patch(4000).error, /3,400 units vested/);
  assert.ok(eq.validateGrant({ show_in_net_worth: true }, { partial: true, existing: { ...grant, exercised: 4000 }, asOf: ASOF }).value);
});

test('today is the Sydney day, whatever the server time zone', () => {
  assert.equal(eq.toDay(new Date('2026-12-14T20:00:00Z')), '2026-12-15'); // 7 am AEDT
  assert.equal(eq.toDay(new Date('2026-06-14T13:59:00Z')), '2026-06-14'); // 11:59 pm AEST
});

test('typed prices: $ and commas are read, anything else is refused', async () => {
  const { readPrice, priceText } = await import('../client/src/components/maal/equity/price-input.mjs');
  const cases = [['$2.0525', 2.0525], ['1,234.50', 1234.5], ['A$ 3', 3], [' 0.045 ', 0.045], ['.5', 0.5], ['0', 0], ['0.00004', null],
    ['', null], ['$', null], ['.', null], ['abc', null], ['1,23', null], ['-1', null], ['2.05 USD', null], ['1e3', null]];
  for (const [text, want] of cases) assert.equal(readPrice(text), want, text);
  assert.deepEqual(['0.0450', '2.0525', '4', 1234.5, 0].map(priceText), ['0.045', '2.0525', '4.00', '1234.50', '0.00']);
});
