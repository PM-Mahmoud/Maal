'use strict';
// What the will PDFs can print: shared/pdf-text.mjs and its server copy.
const test = require('node:test');
const assert = require('node:assert/strict');

test('Latin text prints, with near matches where the font has no letter', async () => {
  const { pdfText, unprintable } = await import('../shared/pdf-text.mjs');
  for (const [given, printed] of [['Zoë Nguyễn', 'Zoë Nguyen'], ['Łukasz', 'Lukasz'], ['Smith‑Jones', 'Smith-Jones'], ['Qurʾan', 'Qur’an'], ['Œuvre', 'OEuvre']]) {
    assert.equal(pdfText(given), printed);
    assert.equal(unprintable(given), '');
  }
});

test('words that would lose letters are found, and emoji just drop', async () => {
  const { pdfText, unprintable } = await import('../shared/pdf-text.mjs');
  assert.equal(unprintable('Give it to مسجد please'), 'مسجد');
  assert.equal(unprintable('你好'), '你好');
  assert.equal(unprintable('Thank you 👨‍👩‍👧 ❤️ 🇦🇺'), '');
  assert.equal(pdfText('Hi 👋🏽').trim(), 'Hi');
});

test('the server copy behaves the same', async () => {
  const mjs = await import('../shared/pdf-text.mjs');
  const cjs = require('../shared/pdf-text.cjs');
  for (const s of ['Łukasz 你好', 'plain', null, '⅓ of it']) {
    assert.equal(cjs.pdfText(s), mjs.pdfText(s));
    assert.equal(cjs.unprintable(s), mjs.unprintable(s));
  }
});
