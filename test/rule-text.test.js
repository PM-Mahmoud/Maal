'use strict';
// The text suggested when a member makes a rule from a transaction
// (shared/rule-text.mjs). No DB, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const { matchRule } = require('../services/transaction-rules');

const CASES = [
  ['TRANSPORT FOR NSW OPAL 0412 SYDNEY', 'TRANSPORT FOR NSW'],
  ['Transport for NSW', 'Transport for NSW'],
  ['TRANSPORTFORNSW TAP SYDNEY AUS', 'TRANSPORTFORNSW'],
  ['SYNERGY PERTH WA', 'SYNERGY'],
  ['Synergy 12345678', 'Synergy'],
  ['EFTPOS WOOLWORTHS 1234 SYDNEY', 'WOOLWORTHS'],
  ['VISA DEBIT PURCHASE CARD 4402 HARVEY NORMAN BONDI', 'HARVEY NORMAN'],
  ['UBER *EATS HELP.UBER.COM', 'UBER *EATS'],
  ['7-ELEVEN 2201 GLEBE', '7-ELEVEN'],
  ['Transfer from xx8652 CommBank app, Uber', 'Uber'],
  ["Transfer to Thomas's NetBank", "Thomas's NetBank"],
  ['JB  HI FI  PTY LTD', 'JB  HI'],
  // The bank's own wording is never the name: a rule on it would catch every transfer.
  ['INTERNET TRANSFER Rent J Smith', 'Rent J Smith'],
  ['Fast Transfer From Jane Smith rent', 'Jane Smith'],
  ['Tap and Pay COLES 0432', 'COLES'],
  ['MISCELLANEOUS DEBIT V1234 01/12 COLES', 'COLES'],
  ['Recurring payment NETFLIX', 'NETFLIX'],
  ['Refund Purchase KMART', 'KMART'],
  ['WITHDRAWAL-OSKO PAYMENT 1234567 John Citizen', 'John Citizen'],
  ['WOOLWORTHS/123 GEORGE ST SYDNEY', 'WOOLWORTHS'],
  ['INTERNET TRANSFER 0412', ''],
  ['EFTPOS 99', ''],
  ['', ''],
  [null, ''],
];

test('suggests the name, and the rule it makes matches the transaction it came from', async () => {
  const { ruleTextFor } = await import('../shared/rule-text.mjs');
  for (const [description, expected] of CASES) {
    const text = ruleTextFor(description);
    assert.equal(text, expected, String(description));
    if (text) assert.ok(matchRule({ match_type: 'contains', match_text: text }, { description, amount: -1 }), `${text} matches`);
  }
});

test('the suggestion covers the next payment, not just this one', async () => {
  const { ruleTextFor } = await import('../shared/rule-text.mjs');
  const rule = { match_type: 'contains', match_text: ruleTextFor('TRANSPORT FOR NSW OPAL 0412 SYDNEY'), amount_direction: 'debit' };
  assert.ok(matchRule(rule, { description: 'Transport for NSW Opal 9981 Parramatta', amount: -4.2 }));
  assert.ok(!matchRule(rule, { description: 'Transport for NSW refund', amount: 4.2 }));
});
