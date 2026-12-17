'use strict';
// HEL-309: the gateway streams the reasoner's answer text when asked
// (opts.onText), and still returns the same result as a non-streamed call.
// Deterministic: fetch is stubbed, no network.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.AZURE_OPENAI_ENDPOINT = 'https://unit-test.services.ai.azure.com';
process.env.AZURE_OPENAI_API_KEY = 'azure-test-key';
process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-test';
process.env.LLM_MODEL_STRONG = 'gpt-6-sol';
process.env.ANTHROPIC_API_KEY = 'anthropic-test-key';
process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5';
for (const k of ['GROQ_API_KEY', 'AI_API_KEY', 'AI_BASE_URL', 'GATEWAY_BASE_URL', 'GATEWAY_API_KEY', 'ANTHROPIC_REASONER_EFFORT', 'AZURE_OPENAI_REASONING_EFFORT']) delete process.env[k];

const gateway = require('../services/gateway');

// A streamed response, split at awkward places to test the parser.
function sse(events, { split = 7 } = {}) {
  const raw = events.map(([name, data]) => (name ? `event: ${name}\n` : '') + `data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`).join('');
  const bytes = new TextEncoder().encode(raw);
  const body = new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += split) controller.enqueue(bytes.slice(i, i + split));
      controller.close();
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}
const claudeStream = (blocks, stop = 'end_turn') => {
  const events = [['message_start', { type: 'message_start', message: { content: [] } }]];
  blocks.forEach((b, index) => {
    if (b.type === 'text') {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'text', text: '' } }]);
      for (const piece of b.pieces) events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: piece } }]);
    } else if (b.type === 'thinking') {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '' } }]);
      events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: 'sig' } }]);
    } else {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } }]);
      for (const piece of b.json) events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: piece } }]);
    }
    events.push(['content_block_stop', { type: 'content_block_stop', index }]);
  });
  events.push(['message_delta', { type: 'message_delta', delta: { stop_reason: stop } }]);
  events.push(['message_stop', { type: 'message_stop' }]);
  return sse(events);
};
const openAIStream = (chunks) => sse([...chunks.map((c) => [null, c]), [null, '[DONE]']]);
const MESSAGES = [{ role: 'system', content: 'S' }, { role: 'user', content: 'Q' }];
const quiet = (fn) => async () => { const w = console.warn; console.warn = () => {}; try { await fn(); } finally { console.warn = w; } };

test.afterEach(() => gateway._setFetchForTests(null));

test('Claude: streams text pieces and returns the joined answer', async () => {
  let body;
  gateway._setFetchForTests(async (_url, init) => {
    body = JSON.parse(init.body);
    return claudeStream([{ type: 'thinking' }, { type: 'text', pieces: ['Hi ', 'Sam, ', 'your super…'] }]);
  });
  const pieces = [];
  const out = await gateway.completeAs('reasoner', MESSAGES, { maxTokens: 700, onText: (t) => pieces.push(t) });
  assert.equal(body.stream, true);
  assert.deepEqual(pieces, ['Hi ', 'Sam, ', 'your super…']);
  assert.equal(out, 'Hi Sam, your super…');
});

test('Claude: a streamed tool call comes back whole, like a non-streamed one', async () => {
  gateway._setFetchForTests(async () => claudeStream([
    { type: 'text', pieces: ['Let me work that out.'] },
    { type: 'tool_use', id: 'toolu_1', name: 'loan_repayment', json: ['{"princ', 'ipal": 50', '0000}'] },
  ], 'tool_use'));
  const out = await gateway.completeAs('reasoner', MESSAGES, {
    maxTokens: 700, onText: () => {},
    tools: [{ name: 'loan_repayment', description: 'Loan maths', parameters: { type: 'object', properties: {} } }],
  });
  assert.equal(out.text, 'Let me work that out.');
  assert.deepEqual(out.toolCalls, [{ id: 'toolu_1', type: 'function', function: { name: 'loan_repayment', arguments: '{"principal":500000}' } }]);
});

test('Claude: a streamed refusal is still a content-filter refusal', async () => {
  gateway._setFetchForTests(async () => claudeStream([{ type: 'text', pieces: ['I'] }], 'refusal'));
  const resets = [];
  await assert.rejects(
    gateway.completeAs('reasoner', MESSAGES, { maxTokens: 700, onText: () => {}, onTextReset: () => resets.push(1) }),
    (e) => e.code === 'content_filter',
  );
  assert.equal(resets.length, 1, 'what was shown is cleared');
});

test('a stream that fails part way is reset, then the next provider streams', quiet(async () => {
  const urls = [];
  gateway._setFetchForTests(async (url) => {
    urls.push(url);
    if (url.includes('anthropic')) {
      return sse([
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Half an ans' } }],
        ['error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }],
      ]);
    }
    return openAIStream([
      { choices: [], prompt_filter_results: [] },
      { choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] },
      { choices: [{ index: 0, delta: { content: 'Azure ' } }] },
      { choices: [{ index: 0, delta: { content: 'answer.' }, finish_reason: 'stop' }] },
    ]);
  });
  const events = [];
  const out = await gateway.completeAs('reasoner', MESSAGES, {
    maxTokens: 700,
    onText: (t) => events.push(t),
    onTextReset: () => events.push('<reset>'),
  });
  assert.equal(urls.length, 2);
  assert.deepEqual(events, ['Half an ans', '<reset>', 'Azure ', 'answer.']);
  assert.equal(out, 'Azure answer.');
}));

test('Azure: streamed tool calls are rebuilt from their pieces', quiet(async () => {
  process.env.ANTHROPIC_REASONER_MODEL = '';
  try {
    let body;
    gateway._setFetchForTests(async (_url, init) => {
      body = JSON.parse(init.body);
      return openAIStream([
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'loan_', arguments: '' } }] } }] },
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { name: 'repayment', arguments: '{"principal":' } }] } }] },
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '1}' } }] }, finish_reason: 'tool_calls' }] },
      ]);
    });
    const out = await gateway.completeAs('reasoner', MESSAGES, {
      maxTokens: 700, onText: () => {},
      tools: [{ name: 'loan_repayment', description: 'Loan maths', parameters: { type: 'object', properties: {} } }],
    });
    assert.equal(body.stream, true);
    assert.equal(body.model, 'gpt-6-sol');
    assert.deepEqual(out, { text: '', toolCalls: [{ id: 'call_1', type: 'function', function: { name: 'loan_repayment', arguments: '{"principal":1}' } }] });
  } finally { process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5'; }
}));

test('a provider that answers with plain JSON still works when streaming was asked for', async () => {
  gateway._setFetchForTests(async () => new Response(JSON.stringify({ content: [{ type: 'text', text: 'Whole answer' }], stop_reason: 'end_turn' }), { headers: { 'content-type': 'application/json' } }));
  const pieces = [];
  const out = await gateway.completeAs('reasoner', MESSAGES, { maxTokens: 700, onText: (t) => pieces.push(t) });
  assert.equal(out, 'Whole answer');
  assert.deepEqual(pieces, []);
});

test('without onText nothing asks for a stream', async () => {
  let body;
  gateway._setFetchForTests(async (_url, init) => { body = JSON.parse(init.body); return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' })); });
  await gateway.completeAs('reasoner', MESSAGES, { maxTokens: 700 });
  assert.equal(body.stream, undefined);
});

test('a stream cut off part way fails over instead of returning half an answer', quiet(async () => {
  gateway._setFetchForTests(async (url) => {
    if (url.includes('anthropic')) {
      return sse([
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Your super balance is $' } }],
      ]);
    }
    // Azure is also cut off: no finish reason and no [DONE].
    return sse([[null, { choices: [{ index: 0, delta: { content: 'Also cut' } }] }]]);
  });
  const events = [];
  await assert.rejects(gateway.completeAs('reasoner', MESSAGES, {
    maxTokens: 700, onText: (t) => events.push(t), onTextReset: () => events.push('<reset>'),
  }), /ended before the answer was complete/);
  assert.deepEqual(events, ['Your super balance is $', '<reset>', 'Also cut', '<reset>']);
}));

test('tool-call pieces without an index join the call they belong to', quiet(async () => {
  process.env.ANTHROPIC_REASONER_MODEL = '';
  try {
    gateway._setFetchForTests(async () => openAIStream([
      { choices: [{ index: 0, delta: { tool_calls: [{ id: 'c1', type: 'function', function: { name: 'tax', arguments: '' } }] } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ function: { arguments: '{"income":90000}' } }] } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ id: 'c2', type: 'function', function: { name: 'super', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] },
    ]));
    const out = await gateway.completeAs('reasoner', MESSAGES, {
      maxTokens: 700, onText: () => {},
      tools: [{ name: 'tax', description: 'Tax', parameters: { type: 'object', properties: {} } }],
    });
    assert.deepEqual(out.toolCalls.map((c) => [c.id, c.function.name, c.function.arguments]), [['c1', 'tax', '{"income":90000}'], ['c2', 'super', '{}']]);
  } finally { process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5'; }
}));
