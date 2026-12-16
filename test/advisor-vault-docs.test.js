'use strict';
// HEL-307: the advisor reads every Vault document, not just the first 8,000 characters.

const test = require('node:test');
const assert = require('node:assert');
const { buildDocsSection, docAllowances } = require('../services/advisor');

const doc = (filename, len, mark) => ({ filename, extracted_text: mark + 'x'.repeat(len - mark.length) });

test('three normal-length documents are all read in full', () => {
  const section = buildDocsSection([doc('lease.pdf', 13000, 'LEASE'), doc('contract.pdf', 11000, 'CONTRACT'), doc('policy.pdf', 10500, 'POLICY')]);
  for (const name of ['lease.pdf', 'contract.pdf', 'policy.pdf']) assert.ok(section.includes('<document name="' + name + '">'));
  assert.ok(!section.includes('[document shortened]'));
});

test('a very long first document no longer hides the others', () => {
  const section = buildDocsSection([doc('statement.pdf', 200000, 'STATEMENT'), doc('contract.pdf', 9000, 'CONTRACT')]);
  assert.ok(section.includes('CONTRACT'));
  assert.ok(section.includes('<document name="contract.pdf">\nCONTRACT'));
  assert.ok(section.includes('[document shortened]'));
});

test('the budget is shared fairly and never exceeded', () => {
  const a = docAllowances([100, 50000, 50000, 0], 60000);
  assert.deepStrictEqual(a, [100, 29950, 29950, 0]);
  assert.ok(a.reduce((x, y) => x + y, 0) <= 60000);
});

test('no documents, or only empty ones, add nothing', () => {
  assert.strictEqual(buildDocsSection([]), '');
  assert.strictEqual(buildDocsSection([{ filename: 'a.pdf', extracted_text: '' }]), '');
});
