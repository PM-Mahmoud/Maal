'use strict';
// Deterministic tests for lib/market-watch.js (Market watch, HEL-146–149).

const assert = require('assert');
const mw = require('../lib/market-watch');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
}

console.log('market-watch');

test('easterSunday matches known dates', () => {
  assert.strictEqual(mw.easterSunday(2024), '2024-03-31');
  assert.strictEqual(mw.easterSunday(2025), '2025-04-20');
  assert.strictEqual(mw.easterSunday(2026), '2026-04-05');
  assert.strictEqual(mw.easterSunday(2027), '2027-03-28');
});

test('asxHolidays 2026 (Anzac Day on Saturday has no substitute)', () => {
  assert.deepStrictEqual(mw.asxHolidays(2026), [
    '2026-01-01', '2026-01-26', '2026-04-03', '2026-04-06', '2026-06-08', '2026-12-25', '2026-12-28',
  ]);
});

test('asxHolidays 2027 (Christmas Saturday → Mon 27, Boxing → Tue 28)', () => {
  const h = mw.asxHolidays(2027);
  assert.ok(h.includes('2027-12-27') && h.includes('2027-12-28'));
  assert.ok(!h.includes('2027-12-25'));
  assert.ok(h.includes('2027-04-26') === false, 'no Anzac substitute');
  assert.ok(h.includes('2027-01-26'));
  assert.ok(h.includes('2027-06-14'), "King's Birthday second Monday in June");
});

test('asxHolidays 2022 (New Year Saturday → Monday 3 Jan; Christmas Sunday)', () => {
  const h = mw.asxHolidays(2022);
  assert.ok(h.includes('2022-01-03'));
  assert.ok(h.includes('2022-12-26') && h.includes('2022-12-27'));
});

test('asxStatus: open on a Monday at 11am Sydney (AEDT)', () => {
  // 30 Nov 2026 11:00 AEDT = 00:00 UTC.
  const s = mw.asxStatus(new Date('2026-11-30T00:00:00Z'));
  assert.strictEqual(s.open, true);
  assert.strictEqual(s.label, 'ASX open');
  assert.strictEqual(s.date, '2026-11-30');
});

test('asxStatus: closed before 10am, at 4pm, weekends and holidays', () => {
  assert.strictEqual(mw.asxStatus(new Date('2026-11-29T22:59:00Z')).reason, 'pre_open'); // 09:59 AEDT Mon
  assert.strictEqual(mw.asxStatus(new Date('2026-11-30T05:00:00Z')).reason, 'after_close'); // 16:00 AEDT
  assert.strictEqual(mw.asxStatus(new Date('2026-11-28T01:00:00Z')).reason, 'weekend'); // Sat
  assert.strictEqual(mw.asxStatus(new Date('2026-12-28T01:00:00Z')).reason, 'holiday'); // Boxing Day sub
  assert.strictEqual(mw.asxStatus(new Date('2026-12-28T01:00:00Z')).label, 'ASX closed');
});

test('asxStatus: AEST in winter (UTC+10)', () => {
  // Wed 15 Jul 2026 10:30 AEST = 00:30 UTC
  assert.strictEqual(mw.asxStatus(new Date('2026-07-15T00:30:00Z')).open, true);
  // 09:30 AEST
  assert.strictEqual(mw.asxStatus(new Date('2026-07-14T23:30:00Z')).open, false);
});

test('sectorBars scales to the largest absolute move and sorts best first', () => {
  const out = mw.sectorBars([
    { name: 'Energy', changePercent: 1 },
    { name: 'Financials', changePercent: -2 },
    { name: 'Utilities', changePercent: '0.5' },
    { name: 'Tech', changePercent: null },
    { name: 'Flat', changePercent: 0 },
  ]);
  assert.deepStrictEqual(out.map((r) => r.name), ['Energy', 'Utilities', 'Flat', 'Financials', 'Tech']);
  assert.deepStrictEqual(out.map((r) => r.barPct), [50, 25, 0, 100, 0]);
  assert.deepStrictEqual(out.map((r) => r.direction), ['up', 'up', 'flat', 'down', 'none']);
});

test('sectorBars handles all-zero and empty input', () => {
  assert.deepStrictEqual(mw.sectorBars([]), []);
  assert.strictEqual(mw.sectorBars([{ changePercent: 0 }])[0].barPct, 0);
  assert.deepStrictEqual(mw.sectorBars(null), []);
});

test('usdToAud divides by the AUD→USD rate', () => {
  assert.strictEqual(mw.usdToAud(65000, 0.65), 100000);
  assert.strictEqual(mw.usdToAud(1, 0.6543), 1.53);
  assert.strictEqual(mw.usdToAud(0.5, 0.65), 0.7692);
  assert.strictEqual(mw.usdToAud(100, 0), null);
  assert.strictEqual(mw.usdToAud(null, 0.65), null);
  assert.strictEqual(mw.usdToAud('abc', 0.65), null);
});

test('rangeStart for each range', () => {
  assert.strictEqual(mw.rangeStart('1W', '2026-11-30'), '2026-11-23');
  assert.strictEqual(mw.rangeStart('1M', '2026-11-30'), '2026-10-30');
  assert.strictEqual(mw.rangeStart('3M', '2026-11-30'), '2026-08-30');
  assert.strictEqual(mw.rangeStart('6M', '2026-11-30'), '2026-05-30');
  assert.strictEqual(mw.rangeStart('YTD', '2026-11-30'), '2026-01-01');
  assert.strictEqual(mw.rangeStart('1Y', '2026-11-30'), '2025-11-30');
  assert.strictEqual(mw.rangeStart('1M', '2026-03-31'), '2026-02-28', 'clamps to month end');
  assert.strictEqual(mw.rangeStart('1M', '2026-01-15'), '2025-12-15', 'crosses the year');
  assert.strictEqual(mw.rangeStart('5Y', '2026-11-30'), null);
  assert.strictEqual(mw.rangeStart('1M', 'nope'), null);
});

test('seriesChange from first to last close', () => {
  assert.deepStrictEqual(mw.seriesChange([{ close: 100 }, { close: 90 }, { close: 110 }]), { change: 10, changePercent: 10 });
  assert.deepStrictEqual(mw.seriesChange([50, 'x', 25]), { change: -25, changePercent: -50 });
  assert.deepStrictEqual(mw.seriesChange([{ close: 1 }]), { change: null, changePercent: null });
  assert.deepStrictEqual(mw.seriesChange([0, 5]), { change: 5, changePercent: null });
});

test('weekStart returns the Monday', () => {
  assert.strictEqual(mw.weekStart('2026-11-30'), '2026-11-30');
  assert.strictEqual(mw.weekStart('2026-12-06'), '2026-11-30'); // Sunday
  assert.strictEqual(mw.weekStart('2026-12-02'), '2026-11-30');
  assert.strictEqual(mw.weekStart('bad'), null);
});

test('earningsWeek groups, dedupes and puts the user\'s tickers first', () => {
  const rows = [
    { symbol: 'AAA', date: '2026-12-01', revenueEstimate: 10 },
    { symbol: 'BBB', date: '2026-12-01', revenueEstimate: 500 },
    { symbol: 'BHP', date: '2026-12-01', revenueEstimate: null },
    { symbol: 'BBB', date: '2026-12-01', revenueEstimate: 500 },
    { symbol: 'OUT', date: '2026-12-09' },
    { symbol: 'CCC', date: '2026-12-03' },
  ];
  const week = mw.earningsWeek(rows, '2026-11-30', { mine: ['bhp.ax'], perDay: 2 });
  assert.strictEqual(week.length, 7);
  assert.strictEqual(week[0].weekday, 'Mon');
  assert.strictEqual(week[6].weekday, 'Sun');
  assert.strictEqual(week[1].total, 3);
  assert.deepStrictEqual(week[1].items.map((i) => i.symbol), ['BHP', 'BBB']);
  assert.strictEqual(week[1].items[0].mine, true);
  assert.strictEqual(week[3].total, 1);
  assert.strictEqual(week.reduce((n, d) => n + d.total, 0), 4, 'out-of-week row dropped');
});

test('earningsWeek spans a fortnight when asked', () => {
  const f = mw.earningsWeek([{ symbol: 'OUT', date: '2026-12-09' }], '2026-11-30', { days: 14 });
  assert.strictEqual(f.length, 14);
  assert.strictEqual(f[9].total, 1);
  assert.strictEqual(f[13].date, '2026-12-13');
});

test('reportingSeason only in February and August', () => {
  assert.strictEqual(mw.reportingSeason('2027-02-15').month, 'February');
  assert.strictEqual(mw.reportingSeason('2026-08-03').month, 'August');
  assert.strictEqual(mw.reportingSeason('2026-11-30'), null);
  assert.strictEqual(mw.reportingSeason('x'), null);
});

test('normaliseTicker and cleanSymbol', () => {
  assert.strictEqual(mw.normaliseTicker(' asx:bhp.ax '), 'BHP');
  assert.strictEqual(mw.normaliseTicker('CBA.AX'), 'CBA');
  assert.strictEqual(mw.normaliseTicker('aapl'), 'AAPL');
  assert.strictEqual(mw.normaliseTicker(null), '');
  assert.strictEqual(mw.cleanSymbol('brk.b'), 'BRK.B');
  assert.strictEqual(mw.cleanSymbol('DROP TABLE'), null);
  assert.strictEqual(mw.cleanSymbol(''), null);
});

test('positionSummary sums BIGINT strings and computes gain', () => {
  const p = mw.positionSummary([
    { units: '10', value: '1500', cost_basis: '1000' },
    { units: 5.5, value: 750, cost_basis: '500' },
  ]);
  assert.deepStrictEqual(p, { units: 15.5, value: 2250, costBasis: 1500, gain: 750, gainPercent: 50, accounts: 2 });
  assert.strictEqual(mw.positionSummary([]), null);
  const noCost = mw.positionSummary([{ units: 1, value: '100', cost_basis: '0' }]);
  assert.strictEqual(noCost.gain, null);
  assert.strictEqual(noCost.gainPercent, null);
  // One row without a cost: no gain, rather than counting its value as profit
  assert.strictEqual(mw.positionSummary([{ units: 1, value: '100', cost_basis: '80' }, { units: 1, value: '100', cost_basis: '0' }]).gain, null);
});

test('coins are marked so they never match a fund with the same ticker', () => {
  assert.strictEqual(mw.coinSymbol('BTC'), null);
  assert.strictEqual(mw.coinSymbol('crypto:btc').name, 'Bitcoin');
  assert.strictEqual(mw.coinSymbol('CRYPTO:DOGE').pair, null);
  assert.deepStrictEqual(mw.searchCoins('bit').map((c) => c.symbol), ['CRYPTO:BTC']);
  assert.deepStrictEqual(mw.searchCoins('eth').map((c) => [c.symbol, c.type]), [['CRYPTO:ETH', 'Crypto']]);
  assert.deepStrictEqual(mw.searchCoins(''), []);
  assert.strictEqual(mw.cleanSymbol('crypto:btc'), 'CRYPTO:BTC');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
