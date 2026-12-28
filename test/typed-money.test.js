'use strict';
// Typed money: what each way of writing an amount means, and what is refused.
// Before this, "-250" saved +$250 and "10k" saved $0 without a word.
const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../shared/typed-money.mjs');

test('reads the usual ways to write an amount', async () => {
  const { readMoney } = await load();
  for (const [text, amount] of [
    ['2500', 2500], ['2,500', 2500], ['$2,500.50', 2500.5], ['A$1,234,567', 1234567], ['AUD 40', 40], ['10 000', 10000],
    ['10k', 10000], ['1.5M', 1500000], ['$2.35k', 2350], ['.5', 0.5], ['45.', 45], ['0', 0], ['1.005', 1.01], [80000, 80000],
    ['-250', -250], ['−250', -250], ['-$250', -250], ['$-250', -250], ['(250.00)', -250], ['-0', 0],
  ]) assert.equal(readMoney(text), amount, String(text));
});

test('blank is not zero, and unreadable text is neither', async () => {
  const { readMoney } = await load();
  for (const blank of ['', '   ', null, undefined]) assert.equal(readMoney(blank), null);
  for (const text of ['abc', '-', '$', '.', '12,50', '1,2345', '1.2.3', '2-50', '250-', '--5', '-$-5', '(-5)', '10kk', '1e9', 'Infinity', 'NaN', '0x10']) {
    assert.equal(readMoney(text), undefined, text);
  }
});

test('a money field is saved as whole dollars or explains itself', async () => {
  const { checkMoney } = await load();
  assert.deepEqual(checkMoney('$1,999.50'), { value: 2000, error: null });
  assert.deepEqual(checkMoney('-2.5', { allowNegative: true }), { value: -3, error: null });
  assert.equal(Object.is(checkMoney('-0.2', { allowNegative: true }).value, 0), true);
  assert.deepEqual(checkMoney('', { required: false }), { value: null, error: null });
  const error = (raw, opts) => checkMoney(raw, { label: 'Current balance', ...opts }).error;
  assert.equal(error(''), 'Current balance is blank. Enter an amount, or 0.');
  assert.equal(error('abc'), 'Current balance needs to be a number, such as 2,500.');
  assert.equal(error('-40'), 'Current balance can’t be a minus amount.');
  assert.equal(error('999999999'), null);
  assert.equal(error('1000000000'), 'Current balance needs to be under $1 billion.');
  assert.equal(error('-1000m', { allowNegative: true }), 'Current balance needs to be under $1 billion.');
});

test('part-cents round once, and half always rounds away from zero', async () => {
  const { readMoney, checkMoney } = await load();
  for (const [text, amount] of [['8.575', 8.58], ['162.545', 162.55], ['-4.145', -4.15], ['1.005', 1.01], ['8.574', 8.57], ['1.0005k', 1000.5]]) {
    assert.equal(readMoney(text), amount, text);
  }
  // Rounding to $0.50 first and then to whole dollars saved $1.
  for (const [text, whole] of [['0.497', 0], ['-2.499', -2], ['0.5', 1], ['1,999.4999', 1999], ['2.0004999k', 2000]]) {
    assert.equal(checkMoney(text, { allowNegative: true }).value, whole, text);
  }
});

test('typing cents never multiplies the amount by 100', async () => {
  const { maskMoney } = await load();
  let shown = '';
  for (const key of '1234.56') shown = maskMoney(shown + key);
  assert.equal(shown, '$1,234.56');
  assert.equal(maskMoney('$1,234.567'), '$1,234.56');
  assert.equal(maskMoney(''), '');
  assert.equal(maskMoney('$'), '');
  // Left as typed, so the server reads or refuses it instead of saving another number.
  assert.equal(maskMoney('$10k'), '$10k');
  assert.equal(maskMoney('-5'), '-5');
  assert.equal(maskMoney('abc'), 'abc');
});

test('Financial health saves what the money field shows', async () => {
  const { maskMoney } = await load();
  const { parseMoney } = require('../lib/financial-profile');
  assert.equal(parseMoney(maskMoney('1234.56')), 1234.56);
  assert.equal(parseMoney(maskMoney('80000')), 80000);
  assert.equal(parseMoney(maskMoney('10k')), 10000);
  assert.equal(parseMoney(maskMoney('$1.5m')), 1500000);
  for (const text of ['-5', '1e5', '0x10', '2 million', '.']) assert.equal(parseMoney(maskMoney(text)), text === '.' ? 0 : undefined, text);
});
