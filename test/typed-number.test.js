'use strict';
// Typed numbers keep their decimal point (client/src/lib/typed-number.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../client/src/lib/typed-number.mjs');

/** What a field holds after each key press, like the inputs do it. */
async function type(keys, options) {
  const { cleanNumber, numberValue } = await load;
  let text = '';
  for (const k of keys) text = cleanNumber(text + k, options);
  return numberValue(text, options);
}

test('cents and percentages typed key by key keep their value', async () => {
  assert.equal(await type('2450.75'), '2450.75');
  assert.equal(await type('2.8', { decimals: 4 }), '2.8');
  assert.equal(await type('0.05'), '0.05');
  assert.equal(await type('.5'), '0.5');
  assert.equal(await type('12.'), '12');
  assert.equal(await type('19.999'), '19.99');
});

test('whole-number fields drop what follows the point instead of joining it on', async () => {
  assert.equal(await type('65.5', { decimals: 0 }), '65');
});

test('letters are noticed; commas, spaces and a second point are not', async () => {
  const { cleanNumber, hasOtherCharacters } = await load;
  assert.equal(cleanNumber('1o'), '1');
  assert.equal(hasOtherCharacters('1o'), true);
  assert.equal(cleanNumber('$850,000'), '850000');
  assert.equal(hasOtherCharacters('$850,000'), true);
  assert.equal(hasOtherCharacters('850,000.50'), false);
  assert.equal(hasOtherCharacters('1.2.'), false);
  assert.equal(hasOtherCharacters('-250'), true);
  assert.equal(hasOtherCharacters('-250', { negative: true }), false);
});

test('pasted amounts, minus signs and blanks', async () => {
  const { cleanNumber, numberValue, groupNumber } = await load;
  assert.equal(cleanNumber('$2,450.75'), '2450.75');
  assert.equal(cleanNumber('-3.5'), '3.5');
  assert.equal(numberValue(cleanNumber('-3.5', { negative: true })), '-3.5');
  assert.equal(numberValue(cleanNumber('-', { negative: true })), '');
  assert.equal(numberValue(''), '');
  assert.equal(cleanNumber('007'), '7');
  assert.equal(groupNumber('1234567.5'), '1,234,567.5');
  assert.equal(groupNumber('1234.'), '1,234.');
  assert.equal(groupNumber('-1234'), '-1,234');
  assert.equal(groupNumber('0.1234'), '0.1234');
});
