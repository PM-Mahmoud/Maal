'use strict';
// HEL-412: which questions go to the stronger model, since each costs about ten times more.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { needsSecondLook } = require('../lib/advisor-second-look');
const { QUESTIONS } = require('../scripts/compare-advisor');

test('the comparison questions: every hard one, no easy one', () => {
  for (const q of QUESTIONS) assert.equal(needsSecondLook(q.question), q.hard, q.id);
});

test('other ways of asking for a judgement', () => {
  for (const q of [
    'Should I put spare money into super or the mortgage?',
    'Is it worth refinancing my home loan if I plan to change job next year?',
    'Can we afford a second baby on one salary?',
    'Does it make sense to sell my shares to clear the car loan?',
    'Renting vs buying with $60k saved, what are the pros and cons?',
    'Am I better off paying my HECS early or building an emergency fund?',
  ]) assert.equal(needsSecondLook(q), true, q);
});

test('facts, sums, charts and small talk stay with Haiku', () => {
  for (const q of [
    '', undefined, 'Hi', 'Thanks, that helps',
    'How is my spending against last month?',
    'What is the concessional super cap this year?',
    'How much tax do I pay on $95,000?',
    'How long would my cash last?',
    'What is the difference between an offset and a redraw?',
    'Show my bills for the next 30 days',
    'Should I be worried?',
    'When can I get my super?',
  ]) assert.equal(needsSecondLook(q), false, String(q));
});
