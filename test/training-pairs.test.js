'use strict';
// Advisor training pairs: rules (lib/training-pairs.js), de-identification and
// collection (services/training-pairs.js), and the gateway labels they record.
// Deterministic: no DB, fetch stubbed.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.AZURE_OPENAI_ENDPOINT = 'https://unit-test.services.ai.azure.com';
process.env.AZURE_OPENAI_API_KEY = 'azure-test-key';
process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-test';
process.env.LLM_MODEL_STRONG = 'gpt-6-sol';
process.env.ANTHROPIC_API_KEY = 'anthropic-test-key';
process.env.ANTHROPIC_MODEL = 'claude-haiku-5-5';
process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5';
for (const k of ['GROQ_API_KEY', 'AI_API_KEY', 'AI_BASE_URL', 'GATEWAY_BASE_URL', 'GATEWAY_API_KEY']) delete process.env[k];

const rules = require('../lib/training-pairs');
const service = require('../services/training-pairs');
const gateway = require('../services/gateway');
const { POLICY_VERSION } = require('../lib/training-consent');

const PASSED = { verified: true, accepted: true, revised: false, replaced: false, drafter: 'anthropic/claude-haiku-5-5', checker: 'anthropic/claude-haiku-5-5' };
const ANSWER = 'Super guarantee is 12% of ordinary time earnings. On a salary like yours that is a meaningful amount each year, paid with each payday.';
const base = { enabled: true, kind: 'chat', check: PASSED, docsCount: 0, eligible: true, answer: ANSWER };

test('decide: a checked, unrevised answer from an opted-in member is kept', () => {
  assert.deepEqual(rules.decide(base), { collect: true, reason: 'ok' });
});

test('decide: every rule can refuse on its own', () => {
  const cases = [
    [{ enabled: false }, 'off'],
    [{ kind: 'research' }, 'not_chat'],
    [{ check: null }, 'not_checked'],
    [{ check: { ...PASSED, verified: false } }, 'not_checked'],
    [{ check: { ...PASSED, accepted: false } }, 'not_checked'],
    [{ check: { ...PASSED, revised: true } }, 'revised'],
    [{ check: { ...PASSED, replaced: true } }, 'replaced'],
    [{ docsCount: 2 }, 'vault_docs'],
    [{ eligible: false }, 'no_consent'],
    [{ eligible: undefined }, 'no_consent'],
    [{ answer: 'Sure.' }, 'too_short'],
  ];
  for (const [change, reason] of cases) {
    assert.equal(rules.decide({ ...base, ...change }).reason, reason, JSON.stringify(change));
    assert.equal(rules.decide({ ...base, ...change }).collect, false);
  }
});

test('isEnabled needs exactly ADVISOR_TRAINING_PAIRS=1', () => {
  assert.equal(rules.isEnabled({}), false);
  assert.equal(rules.isEnabled({ ADVISOR_TRAINING_PAIRS: 'true' }), false);
  assert.equal(rules.isEnabled({ ADVISOR_TRAINING_PAIRS: ' 1 ' }), true);
});

test('exportable keeps only pairs whose member still consents and consented then', () => {
  const t = (s) => new Date(s);
  const grant = (at, granted = true, v = POLICY_VERSION) => ({ scope: 'general', granted, policy_version: v, created_at: t(at) });
  const consents = new Map([
    ['1', [grant('2026-12-01')]],
    ['2', [grant('2026-12-01'), grant('2026-12-10', false)]],
    ['3', [grant('2026-12-05')]],
    ['4', [grant('2026-12-01', true, 'old-version')]],
  ]);
  const pairs = [
    { id: 'a', user_id: 1, created_at: t('2026-12-02') },
    { id: 'b', user_id: 2, created_at: t('2026-12-02') }, // opted out later
    { id: 'c', user_id: 3, created_at: t('2026-12-02') }, // made before the grant
    { id: 'd', user_id: 4, created_at: t('2026-12-02') }, // old policy version
    { id: 'e', user_id: 5, created_at: t('2026-12-02') }, // no consent rows
  ];
  assert.deepEqual(rules.exportable(pairs, consents, t('2026-12-18')).map((p) => p.id), ['a']);
});

test('drafterAllowed filters by provider prefix', () => {
  assert.equal(rules.drafterAllowed('anthropic/claude-haiku-5-5', []), true);
  assert.equal(rules.drafterAllowed('anthropic/claude-haiku-5-5', ['groq/']), false);
  assert.equal(rules.drafterAllowed('groq/llama-3.3-70b', ['groq/', 'custom/']), true);
  assert.equal(rules.drafterAllowed(null, ['groq/']), false);
});

test('exportLine writes chat messages with no member id', () => {
  const line = JSON.parse(rules.exportLine({
    user_id: 42, question: 'Q?', answer: 'A.', drafter: 'd', checker: 'c', review_status: 'approved',
    created_at: new Date('2026-12-18T10:00:00Z'), context: [{ role: 'user', content: 'earlier' }, { role: 'system', content: 'x' }],
  }));
  assert.deepEqual(line.messages, [{ role: 'user', content: 'earlier' }, { role: 'user', content: 'Q?' }, { role: 'assistant', content: 'A.' }]);
  assert.deepEqual(line.meta, { drafter: 'd', checker: 'c', month: '2026-12', review: 'approved' });
  assert.ok(!JSON.stringify(line).includes('42'));
});

test('extraLines takes only pairs a named person approved', () => {
  const pair = (meta = {}, messages = [{ role: 'user', content: 'Q?' }, { role: 'assistant', content: 'A.' }]) =>
    JSON.stringify({ messages, meta: { drafter: 'silvia', review: 'approved', approvedBy: 'Reviewer', month: '2026-12', validFor: '2026-27', note: 'private', ...meta } });
  const [line, ...rest] = rules.extraLines(pair() + '\n\n', []).lines.map((l) => JSON.parse(l));
  assert.equal(rest.length, 0);
  assert.deepEqual(line, {
    messages: [{ role: 'user', content: 'Q?' }, { role: 'assistant', content: 'A.' }],
    meta: { drafter: 'silvia', checker: null, month: '2026-12', review: 'approved', validFor: '2026-27' },
  });
  assert.deepEqual(rules.extraLines('', []), { lines: [], total: 0 });
  assert.equal(rules.extraLines(pair(), ['groq/']).lines.length, 0);
  assert.equal(rules.extraLines(pair(), ['groq/']).total, 1);
  assert.equal(rules.extraLines(pair(), ['groq/', 'silvia']).lines.length, 1);
  const bad = [
    pair({ review: 'pending' }), pair({ approvedBy: '' }), pair({ approvedBy: ' ' }), pair({ approvedBy: true }), pair({ checker: { a: 1 } }), pair({ drafter: undefined }), 'not json', 'null',
    pair({}, [{ role: 'user', content: 'Q?' }]),
    pair({}, [{ role: 'user', content: 'Q?' }, { role: 'assistant', content: ' ' }]),
    pair({}, [{ role: 'system', content: 'x' }, { role: 'assistant', content: 'A.' }]),
  ];
  for (const b of bad) assert.throws(() => rules.extraLines(pair() + '\n' + b, []), /extra pair on line 2/, b);
});

test('buildPair removes the member name, contact details, account numbers and amounts', () => {
  const p = service.buildPair({
    userName: 'Jane Citizen',
    question: 'I am Jane Citizen, email jane@example.com, BSB 062-000 account 12345678. I have $90,000 saved.',
    history: [{ role: 'user', content: 'Call me on 0412 345 678' }, { role: 'assistant', content: 'Hi Jane!' }, { role: 'system', content: 'secret' }],
    answer: 'Jane, with $90,000 at 12 Smith Street Parramatta NSW 2150 you could…',
  });
  const all = JSON.stringify(p);
  for (const leak of ['Jane', 'Citizen', 'jane@example.com', '062-000', '12345678', '90,000', '0412', 'Smith Street', '2150', 'secret']) {
    assert.ok(!all.includes(leak), `leaked ${leak}: ${all}`);
  }
  assert.equal(p.context.length, 2);
});

test('collect stores a pair only when the rules allow, and never throws', async () => {
  const stored = [];
  const deps = (eligible, env = { ADVISOR_TRAINING_PAIRS: '1' }) => ({ env, isChatEligible: async () => eligible, insert: async (uid, pair) => { stored.push([uid, pair]); } });
  const turn = { userId: 7, userName: 'Sam', kind: 'chat', question: 'What is SG?', history: [], answer: ANSWER, check: PASSED, docsCount: 0 };
  assert.equal(await service.collect(turn, deps(true, {})), 'off');
  assert.equal(await service.collect(turn, deps(false)), 'no_consent');
  assert.equal(await service.collect({ ...turn, check: { ...PASSED, revised: true } }, deps(true)), 'revised');
  assert.equal(stored.length, 0);
  assert.equal(await service.collect(turn, deps(true)), 'stored');
  assert.equal(stored.length, 1);
  assert.equal(stored[0][0], 7);
  assert.equal(stored[0][1].drafter, 'anthropic/claude-haiku-5-5');
  assert.equal(await service.collect(turn, { ...deps(true), insert: async () => { throw new Error('db down'); } }), 'error');
  assert.equal(await service.collect(turn, { ...deps(true), isChatEligible: async () => { throw new Error('x'); } }), 'error');
});

const json = (status, payload) => ({ ok: status < 300, status, json: async () => payload, text: async () => JSON.stringify(payload) });
const claude = (text) => json(200, { content: [{ type: 'text', text }], stop_reason: 'end_turn' });
const azure = (text) => json(200, { choices: [{ message: { content: text }, finish_reason: 'stop' }] });

test('completeAs reports which provider answered, including after failover', async (t) => {
  t.after(() => gateway._setFetchForTests(null));
  const seen = [];
  gateway._setFetchForTests(async () => claude('hi'));
  await gateway.completeAs('reasoner', [{ role: 'user', content: 'Q' }], { onProvider: (l) => seen.push(l) });
  const warn = console.warn; console.warn = () => {};
  gateway._setFetchForTests(async (url) => (String(url).includes('anthropic') ? json(529, { error: { type: 'overloaded_error' } }) : azure('sol')));
  try {
    await gateway.completeAs('reasoner', [{ role: 'user', content: 'Q' }], { onProvider: (l) => seen.push(l) });
  } finally { console.warn = warn; }
  assert.equal(seen[0], 'anthropic/claude-haiku-5-5');
  assert.match(seen[1], /^azure/);
});

test('verifyAndRevise records the checker and only a first-time pass is unrevised', async (t) => {
  t.after(() => gateway._setFetchForTests(null));
  gateway._setFetchForTests(async () => claude('{"pass": true, "issues": []}'));
  const ok = await gateway.verifyAndRevise({ messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'Q' }], draft: 'D', opts: {} });
  assert.equal(ok.accepted, true);
  assert.equal(ok.revised, false);
  assert.equal(ok.checker, 'anthropic/claude-haiku-5-5');
  let n = 0;
  gateway._setFetchForTests(async () => (n++ === 0 ? claude('{"pass": false, "issues": ["wrong cap"]}') : claude('fixed')));
  const fixed = await gateway.verifyAndRevise({ messages: [{ role: 'user', content: 'Q' }], draft: 'D', opts: {} });
  assert.equal(fixed.revised, true);
  assert.equal(rules.decide({ ...base, check: { ...PASSED, ...fixed, replaced: false } }).reason, 'revised');
});
