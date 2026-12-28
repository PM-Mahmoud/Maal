'use strict';
// HEL-306: Claude as the advisor's reasoner, with Azure as failover.
// Deterministic: fetch is stubbed, no network.

const test = require('node:test');
const assert = require('node:assert');

process.env.AZURE_OPENAI_ENDPOINT = 'https://unit-test.services.ai.azure.com';
process.env.AZURE_OPENAI_API_KEY = 'azure-test-key';
process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-test';
process.env.LLM_MODEL_STRONG = 'gpt-6-sol';
process.env.ANTHROPIC_API_KEY = 'anthropic-test-key';
for (const k of ['GROQ_API_KEY', 'AI_API_KEY', 'AI_BASE_URL', 'GATEWAY_BASE_URL', 'GATEWAY_API_KEY', 'ANTHROPIC_REASONER_MODEL', 'ANTHROPIC_REASONER_EFFORT', 'AZURE_OPENAI_REASONING_EFFORT']) delete process.env[k];

const gateway = require('../services/gateway');

const json = (status, payload) => ({ ok: status < 300, status, json: async () => payload, text: async () => JSON.stringify(payload) });
const claude = (content, stop_reason = 'end_turn') => json(200, { content, stop_reason });
const azure = (text) => json(200, { choices: [{ message: { content: text }, finish_reason: 'stop' }] });
const quiet = (fn) => async () => { const w = console.warn; console.warn = () => {}; try { await fn(); } finally { console.warn = w; } };

const TOOL = { name: 'loan_repayment', description: 'Loan maths', parameters: { type: 'object', properties: { principal: { type: 'number' } }, required: ['principal'], additionalProperties: false } };

test.afterEach(() => { delete process.env.ANTHROPIC_REASONER_MODEL; delete process.env.ANTHROPIC_REASONER_EFFORT; gateway._setFetchForTests(null); });

test('without ANTHROPIC_REASONER_MODEL the reasoner stays on Azure', () => {
  assert.strictEqual(gateway.resolveRole('reasoner').kind, 'azure');
});

test('ANTHROPIC_REASONER_MODEL puts Claude first, Azure second', async () => {
  process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5';
  assert.strictEqual(gateway.resolveRole('reasoner').label, 'anthropic/claude-haiku-5-5');
  let body;
  gateway._setFetchForTests(async (url, init) => { body = JSON.parse(init.body); return claude([{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Hi ' }, { type: 'text', text: 'Sam' }]); });
  const out = await gateway.completeAs('reasoner', [{ role: 'system', content: 'S' }, { role: 'user', content: 'Q' }], { maxTokens: 700 });
  assert.strictEqual(out, 'Hi Sam');
  assert.strictEqual(body.model, 'claude-haiku-5-5');
  assert.strictEqual(body.system, 'S');
  assert.deepStrictEqual(body.output_config, { effort: 'low' });
  assert.ok(body.max_tokens > 700, 'thinking headroom added');
  assert.strictEqual(body.temperature, undefined);
});

test('Claude outage fails over to Azure (GPT-6 Sol)', quiet(async () => {
  process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5';
  const urls = [];
  gateway._setFetchForTests(async (url) => {
    urls.push(String(url));
    return String(url).includes('anthropic') ? json(529, { error: { type: 'overloaded_error' } }) : azure('from sol');
  });
  assert.strictEqual(await gateway.completeAs('reasoner', [{ role: 'user', content: 'Q' }]), 'from sol');
  assert.ok(urls[1].includes('azure.com'));
}));

test('a Claude refusal is a content_filter error and does not fail over', async () => {
  process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5';
  let calls = 0;
  gateway._setFetchForTests(async () => { calls++; return claude([], 'refusal'); });
  await assert.rejects(gateway.completeAs('reasoner', [{ role: 'user', content: 'Q' }]), e => e.code === 'content_filter');
  assert.strictEqual(calls, 1);
});

test('thinking that uses the whole allowance with no answer fails over', quiet(async () => {
  process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5';
  gateway._setFetchForTests(async (url) => String(url).includes('anthropic') ? claude([{ type: 'thinking', thinking: '' }], 'max_tokens') : azure('from sol'));
  assert.strictEqual(await gateway.completeAs('reasoner', [{ role: 'user', content: 'Q' }]), 'from sol');
}));

test('calculator tools round-trip; the tool turn goes back without thinking blocks', async () => {
  process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5';
  const bodies = [];
  const toolTurn = [
    { type: 'thinking', thinking: '', signature: 'sig-1' },
    { type: 'tool_use', id: 'toolu_1', name: 'loan_repayment', input: { principal: 1000 } },
  ];
  gateway._setFetchForTests(async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return bodies.length === 1 ? claude(toolTurn, 'tool_use') : claude([{ type: 'text', text: 'Repayments are $50.' }]);
  });
  const first = await gateway.completeAs('reasoner', [{ role: 'system', content: 'S' }, { role: 'user', content: 'Q' }], { tools: [TOOL] });
  assert.deepStrictEqual(bodies[0].tools, [{ name: 'loan_repayment', description: 'Loan maths', input_schema: TOOL.parameters }]);
  assert.deepStrictEqual(bodies[0].tool_choice, { type: 'auto' });
  assert.deepStrictEqual(first.toolCalls, [{ id: 'toolu_1', type: 'function', function: { name: 'loan_repayment', arguments: '{"principal":1000}' } }]);

  const second = await gateway.completeAs('reasoner', [
    { role: 'system', content: 'S' }, { role: 'user', content: 'Q' },
    { role: 'assistant', content: null, tool_calls: first.toolCalls },
    { role: 'tool', tool_call_id: 'toolu_1', content: '{"rows":[]}' },
  ]);
  assert.strictEqual(second, 'Repayments are $50.');
  assert.deepStrictEqual(bodies[1].messages[1], { role: 'assistant', content: [toolTurn[1]] });
  assert.deepStrictEqual(bodies[1].messages[2], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{"rows":[]}' }] });
});

test('the verifier is unchanged: no tools, no headroom', async () => {
  process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5';
  let body;
  gateway._setFetchForTests(async (url, init) => { body = JSON.parse(init.body); return claude([{ type: 'text', text: '{"pass": true}' }]); });
  await gateway.completeAs('verifier', [{ role: 'user', content: 'Q' }], { maxTokens: 4000, effort: 'low', tools: [TOOL] });
  assert.strictEqual(body.max_tokens, 4000);
  assert.strictEqual(body.tools, undefined);
});

test('tool calls the advisor did not run still get a tool_result', async () => {
  process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5';
  const bodies = [];
  const toolTurn = ['toolu_a', 'toolu_b', 'toolu_c'].map(id => ({ type: 'tool_use', id, name: 'loan_repayment', input: { principal: 1 } }));
  gateway._setFetchForTests(async (url, init) => { bodies.push(JSON.parse(init.body)); return bodies.length === 1 ? claude(toolTurn, 'tool_use') : claude([{ type: 'text', text: 'Done.' }]); });
  const first = await gateway.completeAs('reasoner', [{ role: 'user', content: 'Q' }], { tools: [TOOL] });
  await gateway.completeAs('reasoner', [
    { role: 'user', content: 'Q' },
    { role: 'assistant', content: null, tool_calls: first.toolCalls },
    { role: 'tool', tool_call_id: 'toolu_a', content: '{}' },
    { role: 'tool', tool_call_id: 'toolu_b', content: '{}' },
  ]);
  const results = bodies[1].messages[2].content;
  assert.deepStrictEqual(results.map(r => r.tool_use_id), ['toolu_a', 'toolu_b', 'toolu_c']);
  assert.strictEqual(results[2].is_error, true);
});
