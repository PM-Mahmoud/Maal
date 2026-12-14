'use strict';
// Deterministic tests for lib/estate-plan.js (Estate planning organiser, HEL-160 to HEL-168).
const assert = require('assert');
const ep = require('../lib/estate-plan');

// ─── equalShares: always totals exactly 100% ───────────────────────────────
assert.deepStrictEqual(ep.equalShares(1), [10000]);
assert.deepStrictEqual(ep.equalShares(2), [5000, 5000]);
assert.deepStrictEqual(ep.equalShares(3), [3334, 3333, 3333]);
assert.deepStrictEqual(ep.equalShares(0), []);
for (let n = 1; n <= 20; n++) {
  const s = ep.equalShares(n);
  assert.strictEqual(s.length, n);
  assert.strictEqual(s.reduce((a, b) => a + b, 0), 10000, `equal split of ${n} totals 100%`);
  assert.ok(Math.max(...s) - Math.min(...s) <= 1);
}

// ─── percentToBps / bpsToPercent ───────────────────────────────────────────
assert.strictEqual(ep.percentToBps('25'), 2500);
assert.strictEqual(ep.percentToBps('33.33'), 3333);
assert.strictEqual(ep.percentToBps('12.5%'), 1250);
assert.strictEqual(ep.percentToBps(' 100 '), 10000);
assert.strictEqual(ep.percentToBps(40), 4000);
assert.strictEqual(ep.percentToBps('0'), 0);
assert.strictEqual(ep.percentToBps('100.01'), null);
assert.strictEqual(ep.percentToBps('-5'), null);
assert.strictEqual(ep.percentToBps('1.234'), null);
assert.strictEqual(ep.percentToBps('abc'), null);
assert.strictEqual(ep.percentToBps(''), null);
assert.strictEqual(ep.percentToBps(null), null);
assert.strictEqual(ep.bpsToPercent(3333), '33.33');
assert.strictEqual(ep.bpsToPercent(5000), '50');
assert.strictEqual(ep.bpsToPercent(1250), '12.5');
assert.strictEqual(ep.bpsToPercent(5), '0.05');

// ─── validateShares ────────────────────────────────────────────────────────
assert.deepStrictEqual(ep.validateShares([5000, 5000]), { ok: true, totalBps: 10000, remainingBps: 0, error: null });
let v = ep.validateShares([5000, 4000]);
assert.strictEqual(v.ok, false);
assert.strictEqual(v.remainingBps, 1000);
assert.match(v.error, /10% is still unallocated/);
v = ep.validateShares([6000, 5000]);
assert.strictEqual(v.ok, false);
assert.strictEqual(v.remainingBps, -1000);
assert.match(v.error, /110%/);
assert.strictEqual(ep.validateShares([10000, 0]).ok, false);
assert.strictEqual(ep.validateShares([]).ok, false);
assert.strictEqual(ep.validateShares([33.5, 9966.5]).ok, false, 'fractions of a basis point are rejected');

// ─── resolveDistribution ───────────────────────────────────────────────────
let d = ep.resolveDistribution({ mode: 'equal', beneficiaries: [{ name: 'Aisha' }, { name: 'Omar' }, { name: 'Yusuf' }] });
assert.strictEqual(d.ok, true);
assert.deepStrictEqual(d.beneficiaries.map((b) => b.shareBps), [3334, 3333, 3333]);
d = ep.resolveDistribution({ mode: 'custom', beneficiaries: [{ name: 'Aisha', percent: '60' }, { name: 'Omar', percent: '40' }] });
assert.strictEqual(d.ok, true);
assert.deepStrictEqual(d.beneficiaries, [{ name: 'Aisha', shareBps: 6000 }, { name: 'Omar', shareBps: 4000 }]);
d = ep.resolveDistribution({ mode: 'custom', beneficiaries: [{ name: 'Aisha', percent: '60' }, { name: 'Omar', percent: '30' }] });
assert.strictEqual(d.ok, false);
assert.match(d.error, /10% is still unallocated/);
d = ep.resolveDistribution({ mode: 'custom', beneficiaries: [{ name: 'Aisha', percent: 'sixty' }] });
assert.strictEqual(d.ok, false);
d = ep.resolveDistribution({ mode: 'equal', beneficiaries: [{ name: 'Aisha' }, { name: ' aisha ' }] });
assert.strictEqual(d.ok, false);
assert.match(d.error, /listed twice/);
assert.strictEqual(ep.resolveDistribution({ mode: 'equal', beneficiaries: [{ name: '  ' }] }).ok, false);

// ─── Executors ─────────────────────────────────────────────────────────────
let e = ep.validateExecutors({ executors: ['  Mahmoud   Abumarzouq ', 'Sara Ali'], backups: ['Omar Ali'] });
assert.deepStrictEqual(e, { ok: true, executors: ['Mahmoud Abumarzouq', 'Sara Ali'], backups: ['Omar Ali'], guardians: [], error: null });
e = ep.validateExecutors({ executors: ['Sara Ali'], guardians: ['Sara Ali', 'Omar Ali'] });
assert.deepStrictEqual(e.guardians, ['Sara Ali', 'Omar Ali'], 'an executor may also be a guardian');
assert.strictEqual(ep.validateExecutors({ executors: [] }).ok, false);
e = ep.validateExecutors({ executors: ['Sara Ali'], backups: ['sara ali'] });
assert.strictEqual(e.ok, false);
assert.match(e.error, /already an executor/);
assert.strictEqual(ep.validateExecutors({ executors: ['A', 'a'] }).ok, false);

// ─── Phone, email, date of birth ───────────────────────────────────────────
assert.strictEqual(ep.normaliseAuPhone('0412 345 678'), '+61412345678');
assert.strictEqual(ep.normaliseAuPhone('+61 412 345 678'), '+61412345678');
assert.strictEqual(ep.normaliseAuPhone('412345678'), '+61412345678');
assert.strictEqual(ep.normaliseAuPhone('(02) 9876 5432'), '+61298765432');
assert.strictEqual(ep.normaliseAuPhone('12345'), null);
assert.strictEqual(ep.normaliseAuPhone('+1 415 555 0100'), null);
assert.strictEqual(ep.formatAuPhone('+61412345678'), '+61 412 345 678');
assert.strictEqual(ep.formatAuPhone('+61298765432'), '+61 2 9876 5432');
assert.strictEqual(ep.isValidEmail('mahmoud@example.com.au'), true);
assert.strictEqual(ep.isValidEmail('mahmoud.example'), false);
assert.strictEqual(ep.isValidEmail('a@b'), false);
assert.strictEqual(ep.parseDob('07/03/1990'), '1990-03-07');
assert.strictEqual(ep.parseDob('1990-03-07'), '1990-03-07');
assert.strictEqual(ep.parseDob(['1990-03-07']), null);
assert.strictEqual(ep.parseDob(Object.create(null)), null);
assert.strictEqual(ep.parseDob('31/02/1990'), null);
assert.strictEqual(ep.parseDob('03-07-1990'), null);
assert.strictEqual(ep.ageOn('2008-12-01', '2026-11-30'), 17);
assert.strictEqual(ep.ageOn('2008-11-30', '2026-11-30'), 18);
assert.strictEqual(ep.formatDobAu('1990-03-07'), '07/03/1990');

// ─── validateBasicInfo (today injected) ────────────────────────────────────
let b = ep.validateBasicInfo({ legal_name: 'Mahmoud Abumarzouq', preferred_name: 'Mahmoud', phone: '0412 345 678', date_of_birth: '07/03/1990', relationship_status: 'married', state: 'nsw' }, '2026-11-30');
assert.strictEqual(b.ok, true);
assert.deepStrictEqual(b.value, { legal_name: 'Mahmoud Abumarzouq', preferred_name: 'Mahmoud', phone: '+61412345678', date_of_birth: '1990-03-07', relationship_status: 'married', state: 'NSW' });
b = ep.validateBasicInfo({ legal_name: '', phone: '123', date_of_birth: '01/01/2010', relationship_status: 'engaged', state: 'XX' }, '2026-11-30');
assert.strictEqual(b.ok, false);
assert.deepStrictEqual(Object.keys(b.errors).sort(), ['date_of_birth', 'legal_name', 'phone', 'relationship_status', 'state']);
assert.match(b.errors.date_of_birth, /18 or older/);
assert.strictEqual(ep.validateBasicInfo({ legal_name: 'Mahmoud' }, '2026-11-30').ok, true, 'optional fields may be blank');

// ─── Instructions ──────────────────────────────────────────────────────────
let ins = ep.cleanInstructions({ wanted: true, funeral_wishes: '  A simple burial within 24 hours where possible. ', other_wishes: '' });
assert.deepStrictEqual(ins.value, { instructions_wanted: true, funeral_wishes: 'A simple burial within 24 hours where possible.', other_wishes: null });
ins = ep.cleanInstructions({ wanted: false, funeral_wishes: 'ignored' });
assert.deepStrictEqual(ins.value, { instructions_wanted: false, funeral_wishes: null, other_wishes: null });
assert.strictEqual(ep.cleanInstructions({ wanted: true, other_wishes: 'x'.repeat(5001) }).ok, false);

// ─── Assets: BIGINT strings, property equity, super excluded ───────────────
const candidates = ep.buildAssetCandidates({
  cashAccounts: [{ id: 1, label: 'Everyday', institution: 'Commonwealth Bank', balance: '2400' }, { id: 2, label: 'Savings', institution: 'ING', balance: '18600' }],
  investments: [{ id: 5, name: 'VAS', ticker: 'VAS', value: '12400' }],
  properties: [{ id: 7, label: 'Home', value: '850000', mortgage_balance: '520000' }],
  superAccounts: [{ id: 9, fund_name: 'AustralianSuper', balance: '68500' }],
  otherAssets: [{ id: 11, label: 'Car', value: '15000' }],
});
assert.strictEqual(candidates.length, 6);
const sup = candidates.find((c) => c.group === 'super');
assert.strictEqual(sup.selectable, false);
assert.strictEqual(candidates.find((c) => c.group === 'property').value, 330000);

let sel = ep.applySelections(candidates, {});
assert.strictEqual(sel.totals.selected, 2400 + 18600 + 12400 + 330000 + 15000, 'default: everything except super');
assert.strictEqual(sel.totals.selectedCount, 5);
assert.strictEqual(sel.totals.selectableCount, 5);
assert.strictEqual(sel.items.find((i) => i.group === 'super').included, false);

sel = ep.applySelections(candidates, { 'cash_accounts:1': false, 'properties:7': false, 'super_accounts:9': true });
assert.strictEqual(sel.totals.selected, 18600 + 12400 + 15000, 'super stays out even if requested');
assert.deepStrictEqual(sel.totals.byGroup, { cash: 18600, investments: 12400, property: 0, other: 15000 });

const segs = ep.barSegments(sel.totals.byGroup);
assert.deepStrictEqual(segs.map((s) => s.group), ['cash', 'investments', 'other']);
assert.ok(Math.abs(segs.reduce((t, s) => t + s.percent, 0) - 100) < 0.05);
assert.deepStrictEqual(ep.barSegments({ cash: 0, investments: 0, property: -5000, other: 0 }), []);

// ─── Progress, pending changes, roles, filenames ───────────────────────────
let prog = ep.planProgress(null, []);
assert.strictEqual(prog.next, 'basic');
assert.strictEqual(prog.complete, false);
const plan = { legal_name: 'Mahmoud Abumarzouq', relationship_status: 'single', state: 'VIC', assets_confirmed_at: '2026-11-30T00:00:00Z', instructions_wanted: false };
const people = [
  { name: 'Sara', is_executor: true, is_backup_executor: false, is_beneficiary: true, share_bps: '5000' },
  { name: 'Omar', is_executor: false, is_backup_executor: true, is_beneficiary: true, share_bps: '5000' },
];
prog = ep.planProgress(plan, people);
assert.strictEqual(prog.complete, true);
assert.strictEqual(prog.next, null);
prog = ep.planProgress(plan, [{ ...people[0], share_bps: '4000' }, people[1]]);
assert.strictEqual(prog.next, 'distributions', 'shares that do not total 100% leave distributions open');

assert.strictEqual(ep.hasPendingChanges({ updated_at: '2026-11-30T10:00:00Z', documents_generated_at: '2026-11-30T09:00:00Z' }), true);
assert.strictEqual(ep.hasPendingChanges({ updated_at: '2026-11-30T09:00:00Z', documents_generated_at: '2026-11-30T09:00:00Z' }), false);
assert.strictEqual(ep.hasPendingChanges({ updated_at: '2026-11-30T09:00:00Z', documents_generated_at: null }), false);
assert.strictEqual(ep.roleLabel(people[0]), 'Executor · Beneficiary (50%)');
assert.strictEqual(ep.roleLabel(people[1]), 'Backup executor · Beneficiary (50%)');
assert.strictEqual(ep.roleLabel({ is_guardian: true }), 'Guardian');
assert.strictEqual(ep.documentFilename('Estate plan summary', 'Mahmoud Abumarzouq'), 'Estate plan summary - Mahmoud Abumarzouq.pdf');
assert.strictEqual(ep.documentFilename('Estate plan summary', '../../etc/passwd'), 'Estate plan summary - ....etcpasswd.pdf');

console.log('estate-plan tests passed');
