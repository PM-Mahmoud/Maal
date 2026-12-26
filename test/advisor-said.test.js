'use strict';
// lib/advisor-said.js (HEL-383): a saved fact that differs from what the member
// just said never reaches the advisor's prompt.

const assert = require('node:assert/strict');
const test = require('node:test');
const { savedFactsFor, whatTheySaid } = require('../lib/advisor-said');
const { promptLines } = require('../lib/financial-profile');

const user = (content) => ({ role: 'user', content });
const said = (...texts) => whatTheySaid(texts.map(user));

const RENTER = {
  employment_status: 'self_employed',
  partner: { name: 'Alex' },
  financial_profile: { has_partner: true, partner_annual_income: 90000, has_dependants: false, housing: 'rent' },
};
const MEMORY = [
  '- Is 34 years old.', '- Lives with their partner in a rented flat.', '- Runs their own design business.',
  '- Permanent resident since 2024.', '- Mother is 74 and owns her home.',
].join('\n');
const facts = (question, onboarding = RENTER, memory = MEMORY) => {
  const kept = savedFactsFor([user(question)], { onboarding, memory });
  return { profile: promptLines(kept.onboarding).join('\n'), memory: kept.memory };
};

test('a home owner is not described as renting', () => {
  const { profile, memory } = facts('My house was flooded last week. What can I claim?');
  assert.doesNotMatch(profile, /rents/);
  assert.match(profile, /Has a partner/);
  assert.doesNotMatch(memory, /rented/);
  assert.match(memory, /Permanent resident/);
  assert.match(memory, /Mother is 74 and owns her home/);
});

test('a single member loses the saved partner and the partner\'s income', () => {
  const { profile } = facts("I'm single, own my home. What does retirement cost?");
  assert.doesNotMatch(profile, /partner|rents|90,000/i);
  assert.match(profile, /self-employed/);
});

test('an employee is not described as self-employed', () => {
  const { profile, memory } = facts('I have two jobs and drive between them. Can I claim it?');
  assert.doesNotMatch(profile, /self-employed/);
  assert.doesNotMatch(memory, /business/);
  assert.match(profile, /rents their home/);
});

test('a stated age replaces a remembered one, but not after a birthday', () => {
  assert.doesNotMatch(facts("I'm 74 and on the Age Pension.").memory, /34 years/);
  assert.match(facts("I'm 35 now.").memory, /34 years/);
});

test('facts that agree with the member, or that they did not mention, stay', () => {
  const all = promptLines(RENTER).join('\n');
  for (const question of ['Where should I keep my will?', 'My partner and I rent. Can we get help?', 'I am self-employed. Do I pay super?']) {
    assert.deepEqual(facts(question), { profile: all, memory: MEMORY }, question);
  }
});

test('the other way round: a saved owner who says they rent, a saved single with a wife and children', () => {
  const owner = { employment_status: 'full_time', financial_profile: { has_partner: false, has_dependants: false, housing: 'mortgage', home_loan: 400000 } };
  assert.doesNotMatch(facts('My landlord put up my rent.', owner).profile, /owns|Home loan/);
  assert.doesNotMatch(facts('My wife and my kids need cover. My son is 4.', owner).profile, /No partner|No dependants/);
  assert.doesNotMatch(facts("I'm a sole trader.", owner).profile, /full time/);
  assert.doesNotMatch(facts('I have no kids.', { dependants: 2, financial_profile: { dependant_ages: [4, 7] } }).profile, /Dependants/);
});

test('someone else, a plan or a number is not a statement about the member', () => {
  for (const text of [
    'My mum owns her home and is single. She is 80.', 'If I\'m single, what changes?', 'How much do I need when I\'m retired?',
    'Should I work for longer?', 'I rent out a room.', 'I\'m saving for my house deposit.', 'I own an investment property.',
    'I want to buy my own home. Can I use the first home guarantee?', 'How do I save for my own home?', 'What would my mortgage repayments be?',
    'How much can I borrow for my home loan?', 'I don\'t own my own home.', 'I have never owned my own home.', 'I sold my house last year and live with mum.',
    'My ex-wife pays child support.', 'My wife died last month.', 'My partner and I broke up.', 'Suppose I\'m single.',
    'Should I get a second job, or would it cut my pension?', 'Can I start my own business?', 'I don\'t work Fridays.', 'If I lost my job, how long would my savings last?',
    'My landlord insurance went up.', 'I rent a storage unit.', 'I rent a car for work.', 'I\'m 60/40 in shares and bonds.', 'I\'m 15 payments behind.', 'Imagine I\'m 65.',
    'I\'m 20 minutes from the city.', 'I\'m 30 years into my loan.', 'I\'m 20% down on shares.', 'I\'m not single.', 'I work for myself.',
  ]) assert.deepEqual(said(text), {}, text);
  assert.deepEqual(said("I'm 78 and my son uses my card without asking."), { age: 78 });
  assert.deepEqual(said("I've lost my job and my partner earns $1,600 before tax."), { work: 'none', partner: 'partnered' });
  assert.deepEqual(said('I rent a two-bedroom flat.'), { home: 'renter' });
  assert.deepEqual(said('My husband is self-employed.'), { partner: 'partnered' });
});

test('the latest statement wins, and an unclear one changes nothing', () => {
  assert.equal(said('I rent a flat.', 'We just bought. I own my home now.').home, 'owner');
  assert.equal(said('I\'m divorced and my new partner earns more.').partner, undefined);
  assert.equal(whatTheySaid([{ role: 'assistant', content: 'You said: I am single.' }]).partner, undefined);
});

test('nothing is held back when the member asks what is saved', () => {
  for (const question of ['I\'m single. Does my profile say that?', 'I own my home. What do you remember about me?', 'I own my home. What have you got saved for me?', 'I own my home. What does my account say about it?', 'I own my home. What do you know about my situation?']) assert.deepEqual(said(question), {}, question);
});

test('a note is kept or left out whole, and notes about other people or plans stay', () => {
  const memory = (question, note) => facts(question, RENTER, note).memory;
  assert.equal(memory('My house was flooded.', '- Rents a flat.'), '');
  assert.equal(memory("I'm single.", '- Wife is a nurse, earns more than them.'), '');
  assert.equal(memory("I'm single and own my home.", '- Lives with their partner in a rented flat.'), '');
  for (const [question, note] of [
    ['My house was flooded.', '- Rents in Sydney, permanent resident since 2024, has HECS debt.'],
    ["I'm single and own my home.", '- Lives with their partner, who is self-employed and has a HECS debt.'],
    ['I own my home.', '- Plans to stop renting and buy a house in Perth.'],
    ['I have no kids. Who inherits?', '- Sister has three kids.\n- Wants to leave money to nieces, brother\'s children.'],
    ["I'm a sole trader.", '- Wife works at a bank.'],
    ['I work at Coles.', '- Has a partner who is self-employed, two kids.'],
  ]) assert.equal(memory(question, note), note, note);
});

test('a rented-out home, a partner who is gone, grown-up children and past work are unclear', () => {
  for (const text of [
    'My house in Newcastle is tenanted. Can I claim the interest?', 'My house is rented out.', 'My rent from the investment unit is $500 a week.',
    'How much deposit for my own home?', 'I lost my house in the divorce.', 'I separated from my husband in June.', 'My husband left in June.',
    'My husband and I are getting divorced.', 'I lost my husband in March.', 'My wife is deceased.', 'My kids are grown up.',
    'I lost my job in 2020.', 'I run a small business on the side of my day job.',
  ]) assert.deepEqual(said(text), {}, text);
  assert.deepEqual(said("I'm divorced."), { partner: 'single' });
  assert.deepEqual(said('I\'m renting a place.'), { home: 'renter' });
});

test('the inputs are not changed, and missing or odd ones are safe', () => {
  const before = structuredClone(RENTER);
  facts("I'm single and own my home, with two jobs.");
  assert.deepEqual(RENTER, before);
  assert.deepEqual(savedFactsFor([user("I'm single")], {}), { onboarding: undefined, memory: undefined });
  assert.deepEqual(whatTheySaid([user(null), user({ a: 1 }), null]), {});
  const started = Date.now();
  for (const piece of ["i'm ", 'i rent a ', 'my own own ', 'runs a b-']) said(piece.repeat(20000));
  assert.ok(Date.now() - started < 500, 'long text is quick');
});
