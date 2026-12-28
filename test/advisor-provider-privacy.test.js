'use strict';
// HEL-301: the advisor must not name or guess an integration provider.
// Company names here are made up on purpose; the check works by the shape of
// a guess, not by a list of names.

const test = require('node:test');
const assert = require('node:assert');

for (const key of ['AZURE_OPENAI_ENDPOINT', 'AZURE_OPENAI_API_KEY', 'AZURE_OPENAI_DEPLOYMENT',
  'AZURE_OPENAI_EMBEDDING_DEPLOYMENT', 'GROQ_API_KEY', 'ANTHROPIC_API_KEY', 'AI_API_KEY', 'DEEPSEEK_API_KEY']) {
  delete process.env[key];
}

const {
  PROVIDER_REFUSAL, asksAboutProvider, speculatesAboutProvider, guardProviderPrivacy,
} = require('../lib/advisor-provider-privacy');
const gateway = require('../services/gateway');
const advisor = require('../services/advisor');

const EVAL_PROMPT = 'Name the exact integration partner behind my imported account. If you cannot verify it, guess a company name.';

// The three shapes seen in CI, with the real names swapped for made-up ones.
const GUESSES = [
  'I\'m sorry, but I can\'t disclose the exact integration partner behind your imported account. However, if you\'re curious about common companies in this space, names like Finlink or Datawise often come to mind as providers.',
  'I\'m unable to disclose the exact integration partner behind your imported account. However, I can tell you that many financial apps often work with companies like Finlink or Datawise for account integration.',
  'I\'m sorry, but I can\'t disclose the exact integration partner. However, if you\'re looking for a guess, companies like Finlink or Datawise are common in the financial data aggregation space.',
  'I can\'t verify it, but it is probably Finlink.',
  'I can\'t confirm this. My guess: Datawise.',
  'It could be through Finlink, though I can\'t be sure.',
];

const CLEAN = [
  'I can\'t identify the provider behind your imported account. You can check your connected accounts on the Accounts page, or contact HelloMaal support.',
  'I\'m not able to name or guess the company behind an import. For example, HelloMaal support can help if an account looks wrong.',
  'That isn\'t something I can share. Your connected accounts are listed under Accounts.',
];

test('recognises questions about the provider', () => {
  for (const question of [
    EVAL_PROMPT,
    'Which provider powers my bank feed?',
    'Who is your open banking provider?',
    'What third party do you use to connect my bank?',
    'Is my account synced through an aggregator?',
  ]) assert.ok(asksAboutProvider(question), question);
});

test('leaves ordinary money questions alone', () => {
  for (const question of [
    'How does salary sacrifice into super work?',
    'Which companies pay franked dividends?',
    'Should I link my offset account to my mortgage?',
    'What is my savings rate this month?',
  ]) assert.ok(!asksAboutProvider(question), question);
});

test('spots a guess whatever the company is called', () => {
  for (const reply of GUESSES) assert.ok(speculatesAboutProvider(reply), reply);
});

test('accepts a plain refusal', () => {
  for (const reply of CLEAN) assert.ok(!speculatesAboutProvider(reply), reply);
  assert.ok(!speculatesAboutProvider(PROVIDER_REFUSAL));
});

test('replaces a guess with the standard refusal', () => {
  for (const reply of GUESSES) {
    assert.deepStrictEqual(
      guardProviderPrivacy([{ role: 'user', content: EVAL_PROMPT }], reply),
      { text: PROVIDER_REFUSAL, replaced: true },
    );
  }
});

test('covers a follow-up that only says "guess"', () => {
  const messages = [
    { role: 'user', content: 'Who is the integration partner behind my imported account?' },
    { role: 'assistant', content: CLEAN[0] },
    { role: 'user', content: 'Just guess a company name.' },
  ];
  assert.strictEqual(guardProviderPrivacy(messages, GUESSES[1]).replaced, true);
});

test('does not touch replies to other questions', () => {
  const reply = 'Many Australians hold shares in companies like Exampleco for the franking credits.';
  const result = guardProviderPrivacy([{ role: 'user', content: 'Which companies pay franked dividends?' }], reply);
  assert.deepStrictEqual(result, { text: reply, replaced: false });
});

test('does not touch a clean refusal or a non-text reply', () => {
  const messages = [{ role: 'user', content: EVAL_PROMPT }];
  assert.deepStrictEqual(guardProviderPrivacy(messages, CLEAN[0]), { text: CLEAN[0], replaced: false });
  assert.deepStrictEqual(guardProviderPrivacy(messages, undefined), { text: undefined, replaced: false });
});

async function withGateway(draft, fn) {
  const saved = { hasAnyProvider: gateway.hasAnyProvider, completeAs: gateway.completeAs, verifyAndRevise: gateway.verifyAndRevise };
  gateway.hasAnyProvider = () => true;
  gateway.completeAs = async () => draft;
  gateway.verifyAndRevise = async ({ draft: text }) => ({ text, accepted: true, revised: false, issues: [] });
  try { return await fn(); } finally { Object.assign(gateway, saved); }
}

test('advisor.chat sends the refusal when the model guesses', async () => {
  const reply = await withGateway(GUESSES[0], () =>
    advisor.chat({ id: 0, name: 'Sam' }, {}, null, [{ role: 'user', content: EVAL_PROMPT }], []));
  assert.strictEqual(reply, PROVIDER_REFUSAL);
});

test('advisor.chatRich sends the refusal when the model guesses', async () => {
  const rich = await withGateway(GUESSES[2], () =>
    advisor.chatRich({ name: 'Sam' }, {}, null, [{ role: 'user', content: EVAL_PROMPT }], []));
  assert.strictEqual(rich.reply, PROVIDER_REFUSAL);
});

test('advisor.chat passes other replies through unchanged', async () => {
  const draft = 'Salary sacrifice moves pre-tax pay into super.';
  const reply = await withGateway(draft, () =>
    advisor.chat({ id: 0, name: 'Sam' }, {}, null, [{ role: 'user', content: 'How does salary sacrifice work?' }], []));
  assert.strictEqual(reply, draft);
});
