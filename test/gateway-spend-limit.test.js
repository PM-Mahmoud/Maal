'use strict';
// When Anthropic's spend limit or credit balance runs out, the advisor keeps
// answering (and checking) on Azure, and Claude is skipped for a while.
// Deterministic: fetch is stubbed, no network.

const test = require('node:test');
const assert = require('node:assert');

process.env.AZURE_OPENAI_ENDPOINT = 'https://unit-test.services.ai.azure.com';
process.env.AZURE_OPENAI_API_KEY = 'azure-test-key';
process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-test';
process.env.LLM_MODEL_STRONG = 'gpt-6-sol';
process.env.ANTHROPIC_API_KEY = 'anthropic-test-key';
process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5';
process.env.ANTHROPIC_MODEL = 'claude-haiku-5-5';
for (const k of ['GROQ_API_KEY', 'AI_API_KEY', 'AI_BASE_URL', 'GATEWAY_BASE_URL', 'GATEWAY_API_KEY', 'ANTHROPIC_PAUSE_MS', 'AZURE_OPENAI_REASONING_EFFORT']) delete process.env[k];

const gateway = require('../services/gateway');

const json = (status, payload) => ({ ok: status < 300, status, json: async () => payload, text: async () => JSON.stringify(payload) });
const azure = (text) => json(200, { choices: [{ message: { content: text }, finish_reason: 'stop' }] });
const ownLimit = () => json(400, { type: 'error', error: { type: 'invalid_request_error', message: 'You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.' } });
const tierCap = () => json(429, { type: 'error', error: { type: 'rate_limit_error', message: 'You have reached your API usage limits', details: { error_code: 'enforced_spend_limit_reached' } } });
const noCredit = () => json(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } });
const quiet = (fn) => async () => {
  const w = console.warn; const e = console.error; console.warn = () => {}; console.error = () => {};
  try { await fn(); } finally { console.warn = w; console.error = e; }
};

test.afterEach(() => { gateway._resetAnthropicPauseForTests(); gateway._setFetchForTests(null); delete process.env.ANTHROPIC_PAUSE_MS; });

test('verifier has Azure behind Claude', () => {
  assert.deepStrictEqual(gateway.resolveRoleCandidates('verifier').map(c => c.kind), ['anthropic', 'azure']);
});

for (const [name, reply] of [['our own spend limit (400)', ownLimit], ['the tier spend cap (429)', tierCap], ['an empty credit balance (400)', noCredit]]) {
  test('Claude hitting ' + name + ' fails over and pauses Claude', quiet(async () => {
    const urls = [];
    gateway._setFetchForTests(async (url) => { urls.push(String(url)); return String(url).includes('anthropic') ? reply() : azure('from sol'); });
    assert.strictEqual(await gateway.completeAs('reasoner', [{ role: 'user', content: 'Q' }]), 'from sol');
    assert.strictEqual(gateway.anthropicPaused(), true);
    // The next call goes straight to Azure: no wasted Claude round trip.
    urls.length = 0;
    assert.strictEqual(await gateway.completeAs('reasoner', [{ role: 'user', content: 'Q' }]), 'from sol');
    assert.deepStrictEqual(urls.map(u => u.includes('azure.com')), [true]);
  }));
}

test('an ordinary rate limit or outage does not pause Claude', quiet(async () => {
  gateway._setFetchForTests(async (url) => String(url).includes('anthropic')
    ? json(429, { type: 'error', error: { type: 'rate_limit_error', message: 'Number of request tokens has exceeded your per-minute rate limit' } })
    : azure('from sol'));
  assert.strictEqual(await gateway.completeAs('reasoner', [{ role: 'user', content: 'Q' }]), 'from sol');
  assert.strictEqual(gateway.anthropicPaused(), false);
}));

test('the pause ends after ANTHROPIC_PAUSE_MS', quiet(async () => {
  process.env.ANTHROPIC_PAUSE_MS = '0';
  gateway._setFetchForTests(async (url) => String(url).includes('anthropic') ? ownLimit() : azure('ok'));
  await gateway.completeAs('reasoner', [{ role: 'user', content: 'Q' }]);
  assert.strictEqual(gateway.anthropicPaused(), false);
  assert.strictEqual(gateway.resolveRole('reasoner').kind, 'anthropic');
}));

test('with Claude out of credit, a required check still passes on Azure', quiet(async () => {
  gateway._setFetchForTests(async (url) => String(url).includes('anthropic') ? noCredit() : azure('{"pass": true}'));
  const out = await gateway.verifyAndRevise({
    messages: [{ role: 'system', content: 'grounding' }, { role: 'user', content: 'Q' }],
    draft: 'Answer',
    opts: { requireVerification: true },
  });
  assert.strictEqual(out.accepted, true);
  assert.strictEqual(out.text, 'Answer');
  assert.strictEqual(gateway.hasRole('verifier'), true);
}));
