'use strict';
// Deterministic tests for lib/invest-returns.js (Invest pages, redesign session 3).
const assert = require('assert');
const r = require('../lib/invest-returns');

// Range starts
assert.equal(r.rangeStartDate('1W', '2026-11-30'), '2026-11-23');
assert.equal(r.rangeStartDate('1M', '2026-11-30'), '2026-10-30');
assert.equal(r.rangeStartDate('3M', '2026-11-30'), '2026-08-30');
assert.equal(r.rangeStartDate('6M', '2026-11-30'), '2026-05-30');
assert.equal(r.rangeStartDate('YTD', '2026-11-30'), '2026-01-01');
assert.equal(r.rangeStartDate('1Y', '2026-11-30'), '2025-11-30');
// Month-end clamp: 31 March minus one month is 28 Feb, not 3 March.
assert.equal(r.rangeStartDate('1M', '2026-03-31'), '2026-02-28');
assert.equal(r.rangeStartDate('1Y', '2028-02-29'), '2027-02-28');
assert.throws(() => r.rangeStartDate('5Y', '2026-11-30'));
assert.equal(r.rangeDays('1W', '2026-11-30'), 8);

// Slicing and change
const pts = [
  { date: '2026-10-01', value: 900 },
  { date: '2026-11-01', value: 1000 },
  { date: '2026-11-15', value: 1100 },
  { date: '2026-11-30', value: 1250 },
];
assert.deepEqual(r.sliceSeries(pts, '1M', '2026-11-30').map((p) => p.date), ['2026-11-01', '2026-11-15', '2026-11-30']);
assert.deepEqual(r.seriesChange(r.sliceSeries(pts, '1M', '2026-11-30')), { amount: 250, pct: 25 });
assert.deepEqual(r.seriesChange([{ date: 'a', value: 5 }]), { amount: 0, pct: null });
assert.deepEqual(r.seriesChange([{ date: 'a', value: 0 }, { date: 'b', value: 10 }]), { amount: 10, pct: null });

// Rebase for benchmark comparison: leading zeros dropped, first positive is 0 %.
assert.deepEqual(r.rebaseSeries([
  { date: '2026-11-01', value: 0 },
  { date: '2026-11-02', value: 200 },
  { date: '2026-11-03', value: 210 },
  { date: '2026-11-04', value: 190 },
]), [
  { date: '2026-11-02', pct: 0 },
  { date: '2026-11-03', pct: 5 },
  { date: '2026-11-04', pct: -5 },
]);
assert.deepEqual(r.rebaseSeries([]), []);

// Growth: adding or removing a holding is not a gain or a loss
const days = [{ date: '2026-11-01', value: 1000 }, { date: '2026-11-02', value: 1100 }, { date: '2026-11-03', value: 3600 }, { date: '2026-11-04', value: 3240 }];
assert.deepEqual(r.portfolioGrowth(days, {
  '2026-11-01': { a: 1000 }, '2026-11-02': { a: 1100 },
  '2026-11-03': { a: 1100, b: 2500 }, // $2,500 added
  '2026-11-04': { a: 990, b: 2250 },  // both down 10 %
}), {
  amount: -260, pct: -1, holdings_changed: true, // 1.1 x 0.9 = 0.99
  points: [{ date: '2026-11-01', pct: 0 }, { date: '2026-11-02', pct: 10 }, { date: '2026-11-03', pct: 10 }, { date: '2026-11-04', pct: -1 }],
});
assert.deepEqual(r.portfolioGrowth([{ date: '2026-11-01', value: 3000 }, { date: '2026-11-02', value: 1000 }],
  { '2026-11-01': { a: 1000, b: 2000 }, '2026-11-02': { a: 1000 } }).amount, 0); // sold b
// No per-holding record: the change in the total, as before
assert.deepEqual(r.portfolioGrowth(days.slice(0, 2)), { amount: 100, pct: 10, holdings_changed: false, points: [{ date: '2026-11-01', pct: 0 }, { date: '2026-11-02', pct: 10 }] });
assert.deepEqual(r.portfolioGrowth([{ date: '2026-11-01', value: 0 }, { date: '2026-11-02', value: 500 }]), { amount: 0, pct: null, holdings_changed: false, points: [{ date: '2026-11-02', pct: 0 }] });
assert.deepEqual(r.portfolioGrowth([]), { amount: 0, pct: null, holdings_changed: false, points: [] });

// Holding returns
assert.deepEqual(r.holdingReturn(1160, 1000), { amount: 160, pct: 16 });
assert.deepEqual(r.holdingReturn(900, 1000), { amount: -100, pct: -10 });
assert.deepEqual(r.holdingReturn(900, 0), { amount: null, pct: null });
assert.deepEqual(r.holdingReturn('1500', '1200'), { amount: 300, pct: 25 }); // BIGINT strings
assert.equal(r.averageCost(1000, 8), 125);
assert.equal(r.averageCost(1000, 0), null);
assert.equal(r.averageCost(0, 5), null);

// Day change: worth 1,100 after a +10 % day → moved +100.
assert.equal(r.dayChangeAmount(1100, 10), 100);
assert.equal(r.dayChangeAmount(900, -10), -100);
assert.equal(r.dayChangeAmount(900, null), null);
assert.equal(r.dayChangeAmount(900, -100), null);

// Allocation percentages always sum to exactly 100.0
const thirds = r.allocationPercents([{ key: 'a', value: 1 }, { key: 'b', value: 1 }, { key: 'c', value: 1 }]);
assert.deepEqual(thirds.map((x) => x.pct), [33.4, 33.3, 33.3]);
assert.equal(Math.round(thirds.reduce((a, x) => a + x.pct, 0) * 10), 1000);
const skew = r.allocationPercents([{ key: 'a', value: 2 }, { key: 'b', value: 0 }, { key: 'c', value: -5 }]);
assert.deepEqual(skew.map((x) => x.pct), [100, 0, 0]);
assert.deepEqual(r.allocationPercents([{ key: 'a', value: 0 }]).map((x) => x.pct), [0]);
const many = r.allocationPercents([7, 13, 29, 31, 3, 17].map((v, i) => ({ key: String(i), value: v })));
assert.equal(Math.round(many.reduce((a, x) => a + x.pct, 0) * 10), 1000);

// Asset classes
assert.equal(r.assetClass('etf'), 'etf');
assert.equal(r.assetClass('shares'), 'stock');
assert.equal(r.assetClass('CRYPTO'), 'crypto');
assert.equal(r.assetClass('property'), 'other');
assert.equal(r.assetClass(null), 'other');
const alloc = r.allocationByClass([
  { kind: 'etf', value: 6000, cost_basis: 5000 },
  { kind: 'etf', value: 2000, cost_basis: 2000 },
  { kind: 'crypto', value: 2000, cost_basis: 0 },
]);
assert.deepEqual(alloc, [
  { key: 'etf', label: 'ETFs', value: 8000, pct: 80, return_pct: 14.29 },
  { key: 'crypto', label: 'Crypto', value: 2000, pct: 20, return_pct: null },
]);

// Top movers by absolute day move
const movers = r.topMovers([
  { id: 'a', day_change_pct: 1.2, value: 10 },
  { id: 'b', day_change_pct: -3.4, value: 10 },
  { id: 'c', day_change_pct: null, value: 99 },
  { id: 'd', day_change_pct: 0.5, value: 10 },
], 2);
assert.deepEqual(movers.map((m) => m.id), ['b', 'a']);

// ASX market hours (Sydney time; AEDT is UTC+11 in November)
assert.equal(r.asxMarketStatus(new Date('2026-11-30T00:30:00Z')).open, true);  // Mon 11:30 AEDT
assert.equal(r.asxMarketStatus(new Date('2026-11-30T05:00:00Z')).open, false); // Mon 16:00 AEDT (close)
assert.equal(r.asxMarketStatus(new Date('2026-11-29T00:30:00Z')).open, false); // Sun
assert.equal(r.asxMarketStatus(new Date('2026-06-01T00:30:00Z')).open, true);  // Mon 10:30 AEST (UTC+10)
assert.equal(r.asxMarketStatus(new Date('2026-06-01T23:30:00Z')).label, 'ASX closed'); // Tue 09:30 AEST

// Public holidays: Christmas Day 2026 is a Friday
assert.deepEqual(r.asxMarketStatus(new Date('2026-12-25T01:00:00Z')), { exchange: 'ASX', open: false, label: 'ASX closed' });

// Live value estimate: only when the quote currency matches the holding
assert.deepEqual(r.liveValue({ units: 10, value: 1000, currency: 'AUD' }, { price: 105.5, currency: 'AUD' }), { value: 1055, live: true });
assert.deepEqual(r.liveValue({ units: 10, value: 1000, currency: 'AUD' }, { price: 70, currency: 'USD' }), { value: 1000, live: false });
assert.deepEqual(r.liveValue({ units: 0, value: 1000 }, { price: 70, currency: 'AUD' }), { value: 1000, live: false });

console.log('invest-returns tests passed');
