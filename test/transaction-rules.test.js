'use strict';
// Deterministic tests for the PR 6 transactions-depth logic: the 19-group
// taxonomy, keyword auto-categorisation, the rules engine, and subscription
// detection. All pure — no DB, no network.

const assert = require('assert');
const cats = require('../lib/transaction-categories');
const {
  matchRule, computeAssignments, computeLearnedSuggestions,
  detectSubscriptions, inferCadence, normaliseMerchant, normaliseMerchantIdentity,
} = require('../services/transaction-rules');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + e.message); failed++; }
}

console.log('\ntaxonomy');

test('exactly 19 groups, each with sub-categories and keywords', () => {
  assert.strictEqual(cats.TAXONOMY.length, 19);
  for (const t of cats.TAXONOMY) {
    assert.ok(t.categories.length > 0, t.group + ' has categories');
    assert.ok(Array.isArray(t.keywords), t.group + ' has keywords');
  }
});

test('isKnownGroup / isValidCategory validate input', () => {
  assert.ok(cats.isKnownGroup('Food & Dining'));
  assert.ok(!cats.isKnownGroup('Nonsense'));
  assert.ok(cats.isValidCategory('Food & Dining', 'Groceries'));
  assert.ok(!cats.isValidCategory('Food & Dining', 'Rocket fuel'));
});

console.log('\nautoCategorize (AU merchants)');

test('maps common AU merchants to the right group', () => {
  assert.strictEqual(cats.autoCategorize('WOOLWORTHS 1234 SYDNEY', -50).group, 'Food & Dining');
  assert.strictEqual(cats.autoCategorize('BP CONNECT MELBOURNE', -80).group, 'Auto & Transport');
  assert.strictEqual(cats.autoCategorize('NETFLIX.COM', -18).group, 'Recurring & Subscriptions');
  assert.strictEqual(cats.autoCategorize('AGL ENERGY', -220).group, 'Bills & Utilities');
});

test('longest keyword wins: "amazon prime" is a subscription, not shopping', () => {
  assert.strictEqual(cats.autoCategorize('AMAZON PRIME MEMBERSHIP', -9).group, 'Recurring & Subscriptions');
  assert.strictEqual(cats.autoCategorize('AMAZON MARKETPLACE', -40).group, 'Shopping');
});

test('unmatched positive amount defaults to Income; unmatched debit → null', () => {
  assert.strictEqual(cats.autoCategorize('MYSTERY DEPOSIT', 500).group, 'Income');
  assert.strictEqual(cats.autoCategorize('zzz obscure', -12), null);
  // Money in is income, whatever name it carries, unless it was moved or refunded.
  const of = (text, amount, relationship) => { const c = cats.autoCategorize(text, amount, relationship); return c && [c.group, c.category]; };
  // A transfer nobody else in the member's accounts received counts, by what its text says.
  const sent = ['Transfers to Others', 'Sent to someone'];
  const own = ['Transfers', 'External transfer'];
  for (const [text, amount, want, relationship] of [
    ['Transfer Monthly Rent', -640, ['Housing', 'Rent']],
    ['TRANSFER TO J SMITH', -50, sent],
    ['Osko payment to parent', -50, sent],
    ['Transfer to Stan Lee', -50, sent],
    ['PAYID J SMITH', -50, ['Transfers to Others', 'PayID']],
    ['BPAY 12345', -50, ['Transfers to Others', 'BPAY']],
    ['Transfer to Vanguard', -500, ['Savings & Investments', 'Investment']],
    ['Transfer from Goliath Pty Ltd', 1340, ['Income', 'Other income']],
    ['Transfer salary', 1340, ['Income', 'Salary & wages']],
    ['Transfer from J Smith rent', 300, ['Income', 'Other income']],
    ['Transfer to my savings', -500, ['Transfers', 'External transfer']],
    ['Transfer to Bonus Saver', -500, own],
    ['Transfer returned', 50, own],
    ['Transfer Monthly Rent', -640, own, 'internal_transfer'],
    ['Transfer from Everyday', 640, own, 'internal_transfer'],
    ['EasyPay monthly instalment repayment', 30, ['Credit Card Payments', 'Card payment'], 'card_repayment'],
    ['Loan top up', 900, ['Transfers', 'Internal transfer'], 'internal_transfer'],
    ['EasyPay monthly instalment repayment', 30, ['Income', 'Other income']],
    ['JB HI-FI SYDNEY', 100, ['Shopping', 'Electronics'], 'refund'],
  ]) assert.deepStrictEqual(of(text, amount, relationship), want, `${text} ${amount} ${relationship || ''}`);
  assert.deepStrictEqual(of('Uber Eats Income', 351.13), ['Income', 'Other income']);
  assert.deepStrictEqual(of('Uber Eats Sydney', -31), ['Food & Dining', 'Delivery']);
  assert.deepStrictEqual(of('St Marys School payment', 900), ['Income', 'Other income']);
  assert.deepStrictEqual(of('ACME PAYROLL', 900), ['Income', 'Salary & wages']);
  assert.deepStrictEqual(of('WOOLWORTHS REFUND', 12), ['Food & Dining', 'Groceries']);
  assert.deepStrictEqual(of('Transfer from savings', 100), ['Transfers', 'Internal transfer']);
  assert.deepStrictEqual(of('COMMSEC SALE', 100), ['Savings & Investments', 'Brokerage']);
  assert.deepStrictEqual(of('Transport for NSW Travel', -4.2), ['Auto & Transport', 'Public transport']);
  assert.deepStrictEqual(of('SYNERGY PERTH', -210), ['Bills & Utilities', 'Electricity']);
  assert.deepStrictEqual(of('Allianz Australia', -88), ['Financial', 'Insurance']);
});

test('each keyword resolves to its OWN sub-category (not the group default)', () => {
  assert.deepStrictEqual(pick(cats.autoCategorize('ANZ INTEREST PAID', 3)), ['Income', 'Interest']);
  assert.deepStrictEqual(pick(cats.autoCategorize('THE COFFEE CLUB', -6)), ['Food & Dining', 'Cafes']);
  assert.deepStrictEqual(pick(cats.autoCategorize('NIB HEALTH INSURANCE', -180)), ['Financial', 'Insurance']);
  assert.deepStrictEqual(pick(cats.autoCategorize('NETFLIX.COM', -18)), ['Recurring & Subscriptions', 'Streaming']);
});

function pick(x) { return x ? [x.group, x.category] : null; }

console.log('\nmatchRule');

test('contains / equals / starts_with, case-insensitive', () => {
  assert.ok(matchRule({ match_type: 'contains', match_text: 'uber' }, { description: 'UBER *EATS' }));
  assert.ok(matchRule({ match_type: 'equals', match_text: 'rent' }, { description: 'Rent' }));
  assert.ok(!matchRule({ match_type: 'equals', match_text: 'rent' }, { description: 'Rentokil' }));
  assert.ok(matchRule({ match_type: 'starts_with', match_text: 'tfr' }, { description: 'TFR to savings' }));
  assert.ok(!matchRule({ match_type: 'contains', match_text: '' }, { description: 'anything' }));
});

test('rules can target debit or credit direction', () => {
  const debitRule = { match_type: 'contains', match_text: 'acme', amount_direction: 'debit' };
  assert.ok(matchRule(debitRule, { description: 'ACME', amount: -20 }));
  assert.ok(!matchRule(debitRule, { description: 'ACME', amount: 20 }));
});

console.log('\ncomputeAssignments (first matching rule wins)');

test('assigns categories; earlier rules take precedence', () => {
  const rules = [
    { match_type: 'contains', match_text: 'netflix', category_group: 'Recurring & Subscriptions', category: 'Streaming' },
    { match_type: 'contains', match_text: 'flix', category_group: 'Other', category: null },
  ];
  const txns = [
    { id: 1, description: 'NETFLIX.COM' },
    { id: 2, description: 'GROCERIES' },
  ];
  const a = computeAssignments(rules, txns);
  assert.strictEqual(a.length, 1);
  assert.deepStrictEqual(a[0], { transaction_id: 1, category_group: 'Recurring & Subscriptions', category: 'Streaming' });
});

console.log('\nlearned suggestions');

test('suggests a dominant manually learned merchant category without persisting it', () => {
  const preferences = [
    { merchant_key: 'corner market', amount_direction: 'debit', category_group: 'Food & Dining', category: 'Groceries', confirmations: 3, total: 4 },
    { merchant_key: 'corner market', amount_direction: 'debit', category_group: 'Other', category: 'Uncategorised', confirmations: 1, total: 4 },
  ];
  const suggestions = computeLearnedSuggestions(preferences, [
    { id: 9, description: 'EFTPOS CORNER MARKET 4412', amount: -32 },
  ]);
  assert.deepStrictEqual(suggestions[0], {
    transaction_id: 9,
    category_group: 'Food & Dining',
    category: 'Groceries',
    confidence: 0.75,
    merchant_key: 'corner market',
  });
});

test('does not learn from one example or conflicting feedback', () => {
  assert.deepStrictEqual(computeLearnedSuggestions([
    { merchant_key: 'rare shop', amount_direction: 'debit', category_group: 'Shopping', category: 'General retail', confirmations: 1, total: 1 },
  ], [{ id: 1, description: 'RARE SHOP', amount: -2 }]), []);
  assert.equal(normaliseMerchantIdentity('VISA 1234 Corner Market Sydney'), 'corner market');
});

test('learned merchant identity avoids common-prefix collisions', () => {
  assert.equal(normaliseMerchantIdentity('THE COFFEE CLUB'), 'coffee club');
  assert.equal(normaliseMerchantIdentity('THE COFFEE EMPORIUM'), 'coffee emporium');
  assert.equal(normaliseMerchant('SPOTIFY ALPHA AU'), normaliseMerchant('SPOTIFY BRAVO AU'));
});

test('zero-value transactions neither match directional rules nor receive suggestions', () => {
  assert.ok(!matchRule({ match_type: 'contains', match_text: 'zero', amount_direction: 'credit' }, { description: 'ZERO', amount: 0 }));
  assert.deepStrictEqual(computeLearnedSuggestions([
    { merchant_key: 'zero merchant', amount_direction: 'credit', category_group: 'Income', category: 'Other income', confirmations: 2, total: 2 },
  ], [{ id: 3, description: 'ZERO MERCHANT', amount: 0 }]), []);
});

test('learned debit categories are not suggested for credits from the same merchant', () => {
  assert.deepStrictEqual(computeLearnedSuggestions([
    { merchant_key: 'corner market', amount_direction: 'debit', category_group: 'Food & Dining', category: 'Groceries', confirmations: 2, total: 2 },
  ], [{ id: 2, description: 'CORNER MARKET REFUND', amount: 20 }]), []);
});

console.log('\ninferCadence + detectSubscriptions');

test('infers cadence from median gap', () => {
  const monthly = ['2026-01-01', '2026-02-01', '2026-03-03', '2026-04-01'].map((d) => new Date(d));
  assert.strictEqual(inferCadence(monthly), 'monthly');
  const weekly = ['2026-01-01', '2026-01-08', '2026-01-15'].map((d) => new Date(d));
  assert.strictEqual(inferCadence(weekly), 'weekly');
  const irregular = ['2026-01-01', '2026-01-03', '2026-05-01'].map((d) => new Date(d));
  assert.strictEqual(inferCadence(irregular), null);
});

test('rules accept the member’s own categories, without a sub-category', () => {
  const { normaliseRuleInput } = require('../services/transaction-rules');
  const input = { match_text: 'vet', category_group: 'Pets', conditions: { categories: ['Pets'] } };
  assert.strictEqual(normaliseRuleInput(input).ok, false);
  const r = normaliseRuleInput(input, { customGroups: ['Pets'] });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.rule.category_group, 'Pets');
  assert.strictEqual(normaliseRuleInput({ ...input, category: 'Food' }, { customGroups: ['Pets'] }).ok, false);
});

test('detects a monthly subscription and estimates the next charge', () => {
  const txns = [
    { id: 1, description: 'NETFLIX.COM SYDNEY', amount: -18.99, post_date: '2026-04-05' },
    { id: 2, description: 'NETFLIX.COM SYDNEY', amount: -18.99, post_date: '2026-05-05' },
    { id: 3, description: 'NETFLIX.COM SYDNEY', amount: -18.99, post_date: '2026-06-05' },
    { id: 4, description: 'WOOLWORTHS', amount: -63.20, post_date: '2026-06-06' }, // one-off, not a sub
  ];
  const subs = detectSubscriptions(txns);
  assert.strictEqual(subs.length, 1);
  assert.strictEqual(subs[0].cadence, 'monthly');
  assert.strictEqual(subs[0].occurrences, 3);
  assert.strictEqual(subs[0].amount, 18.99);
  assert.strictEqual(subs[0].nextEstimate, '2026-07-05');
});

test('ignores credits (money in) and sub-threshold merchants', () => {
  const txns = [
    { id: 1, description: 'SALARY', amount: 5000, post_date: '2026-04-01' },
    { id: 2, description: 'SALARY', amount: 5000, post_date: '2026-05-01' },
    { id: 3, description: 'SALARY', amount: 5000, post_date: '2026-06-01' },
    { id: 4, description: 'SPOTIFY', amount: -12, post_date: '2026-05-01' }, // only 2 occurrences
    { id: 5, description: 'SPOTIFY', amount: -12, post_date: '2026-06-01' },
  ];
  assert.strictEqual(detectSubscriptions(txns).length, 0);
});

test('groups same merchant despite noisy descriptions', () => {
  const txns = [
    { id: 1, description: 'SPOTIFY P1A2B3 AU', amount: -11.99, post_date: '2026-04-10' },
    { id: 2, description: 'SPOTIFY P9Z8Y7 AU', amount: -11.99, post_date: '2026-05-10' },
    { id: 3, description: 'SPOTIFY P4K5J6 AU', amount: -11.99, post_date: '2026-06-10' },
  ];
  const subs = detectSubscriptions(txns);
  assert.strictEqual(subs.length, 1);
  assert.strictEqual(subs[0].occurrences, 3);
});

test('different billers sharing a processor prefix + amount stay SEPARATE', () => {
  // "EFTPOS SPOTIFY" and "EFTPOS NETFLIX" at the same amount must not collapse
  // into one subscription just because they share the EFTPOS prefix.
  const txns = [
    { id: 1, description: 'EFTPOS SPOTIFY AU', amount: -11.99, post_date: '2026-01-01' },
    { id: 2, description: 'EFTPOS NETFLIX AU', amount: -11.99, post_date: '2026-01-02' },
    { id: 3, description: 'EFTPOS SPOTIFY AU', amount: -11.99, post_date: '2026-02-01' },
    { id: 4, description: 'EFTPOS NETFLIX AU', amount: -11.99, post_date: '2026-02-02' },
    { id: 5, description: 'EFTPOS SPOTIFY AU', amount: -11.99, post_date: '2026-03-01' },
    { id: 6, description: 'EFTPOS NETFLIX AU', amount: -11.99, post_date: '2026-03-02' },
  ];
  const subs = detectSubscriptions(txns);
  assert.strictEqual(subs.length, 2, 'spotify and netflix detected as separate subscriptions');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) process.exit(1);
