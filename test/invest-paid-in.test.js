'use strict';
// test/invest-paid-in.test.js — paidIn() in lib/invest-returns.js: the balance
// against the money that went in. No DB, no network.
const { test } = require('node:test');
const assert = require('node:assert');
const R = require('../lib/invest-returns');

const series = [
  { date: '2026-01-01', value: 1000 }, { date: '2026-02-01', value: 1100 },
  { date: '2026-03-01', value: 1700 }, { date: '2026-04-01', value: 1800 },
];
const byDate = {
  '2026-01-01': { a: 1000 }, '2026-02-01': { a: 1100 },
  '2026-03-01': { a: 1200, b: 500 }, '2026-04-01': { a: 1250, b: 550 },
};
const holdings = [
  { key: 'a', value: 1250, cost: 900, purchase_date: '2025-05-01' },
  { key: 'b', value: 550, cost: 500, purchase_date: '2026-02-20' },
];

test('all time: cost price steps up as holdings are added', () => {
  const p = R.paidIn(series, byDate, holdings, 'ALL');
  assert.deepStrictEqual(p.base.map((x) => x.value), [900, 900, 1400, 1400]);
  assert.deepStrictEqual(p.value.map((x) => x.value), [1000, 1100, 1700, 1800]);
  assert.strictEqual(p.amount, 1400);
  assert.strictEqual(p.growth, 400);
  assert.strictEqual(p.pct, 28.57);
  assert.strictEqual(p.missing, 0);
});

test('all time: a holding with no cost price is in neither line', () => {
  const p = R.paidIn(series, byDate, [holdings[0], { ...holdings[1], cost: null }], 'ALL');
  assert.deepStrictEqual(p.base.map((x) => x.value), [900, 900, 900, 900]);
  assert.deepStrictEqual(p.value.map((x) => x.value), [1000, 1100, 1200, 1250]);
  assert.strictEqual(p.growth, 350);
  assert.strictEqual(p.missing, 1);
  assert.strictEqual(R.paidIn(series, byDate, holdings.map((h) => ({ ...h, cost: 0 })), 'ALL'), null);
});

test('all time: one unpriced holding leaves out its whole linked account', () => {
  const p = R.paidIn(series, byDate, [holdings[0], holdings[1], { key: 'b', value: 100, cost: null }], 'ALL');
  assert.strictEqual(p.missing, 2);
  assert.strictEqual(p.amount, 900);
});

test('all time without daily records: purchase dates, and only when every cost is known', () => {
  const p = R.paidIn(series, {}, holdings, 'ALL');
  assert.deepStrictEqual(p.base.map((x) => x.value), [900, 900, 1400, 1400]);
  const gaps = R.paidIn(series, {}, [holdings[0], { ...holdings[1], cost: null }], 'ALL');
  assert.deepStrictEqual(gaps.base.map((x) => x.date), ['2026-04-01']);
  assert.strictEqual(gaps.growth, 350);
});

test('shorter ranges: the gap is the growth the page already shows', () => {
  const p = R.paidIn(series, byDate, holdings, '6M');
  const g = R.portfolioGrowth(series, byDate);
  assert.deepStrictEqual(p.base.map((x) => x.value), [1000, 1000, 1500, 1500]);
  assert.strictEqual(p.growth, 300);
  assert.strictEqual(p.growth, g.amount);
  assert.strictEqual(p.pct, g.pct);
  assert.strictEqual(R.paidIn([series[0]], byDate, holdings, '1M'), null);
  assert.strictEqual(R.paidIn([], {}, [], '1M'), null);
});

test('money taken out lowers the base, not the growth', () => {
  const p = R.paidIn([{ date: '2026-01-01', value: 1500 }, { date: '2026-01-02', value: 1010 }],
    { '2026-01-01': { a: 1000, b: 500 }, '2026-01-02': { a: 1010 } }, [holdings[0]], '1M');
  assert.deepStrictEqual(p.base.map((x) => x.value), [1500, 1000]);
  assert.strictEqual(p.growth, 10);
});

test('ALL covers every snapshot', () => {
  assert.strictEqual(R.sliceSeries(series, 'ALL', '2026-04-01').length, 4);
  assert.ok(R.rangeDays('ALL', '2026-04-01') > 9000);
});
