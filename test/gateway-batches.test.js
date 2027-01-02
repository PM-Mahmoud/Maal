'use strict';
// Batched calls through the gateway (HEL-413). fetch is stubbed, no network.

const test = require('node:test');
const assert = require('node:assert');

process.env.ANTHROPIC_API_KEY = 'anthropic-test-key';
for (const k of ['GATEWAY_BASE_URL', 'GATEWAY_API_KEY', 'ANTHROPIC_CHEAP_MODEL', 'ANTHROPIC_PAUSE_MS', 'AI_DAILY_CAPS_USD', 'DATABASE_URL']) delete process.env[k];

const gateway = require('../services/gateway');
const { costUsd, DEFAULT_PRICES } =require('../lib/ai-usage');

const OPTS = { feature: 'weekly_recap', maxTokens: 700 };
const ITEMS = [{ id: 'a-1', messages: [{ role: 'system', content: 'Rules' }, { role: 'user', content: 'Facts' }] }];
const reply = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const quiet = (fn) => async () => {
  const saved = [console.log, console.warn, console.error];
  console.log = (...a) => logged.push(a.join(' ')); console.warn = () => {}; console.error = () => {};
  try { await fn(); } finally { [console.log, console.warn, console.error] = saved; }
};
let calls = [];
let logged = [];
const answerWith = (...replies) => gateway._setFetchForTests(async (url, init) => { calls.push({ url, ...init }); return replies.shift(); });
test.beforeEach(() => { calls = []; logged = []; });
test.afterEach(() => { gateway._setFetchForTests(null); gateway._resetAnthropicPauseForTests(); delete process.env.GATEWAY_BASE_URL; delete process.env.GATEWAY_API_KEY; delete process.env.AI_DAILY_CAPS_USD; });

test('sends each request with the same body as a normal Claude call', async () => {
  answerWith(reply(200, { id: 'msgbatch_01', processing_status: 'in_progress' }));
  assert.strictEqual(await gateway.batches.send(ITEMS, OPTS), 'msgbatch_01');
  assert.strictEqual(calls[0].url, 'https://api.anthropic.com/v1/messages/batches');
  assert.strictEqual(calls[0].headers['anthropic-version'], '2023-06-01');
  const { requests } = JSON.parse(calls[0].body);
  assert.strictEqual(requests[0].custom_id, 'a-1');
  const { max_tokens: maxTokens, ...params } = requests[0].params;
  assert.deepStrictEqual(params, { model: 'claude-haiku-5-5', output_config: { effort: 'low' }, system: 'Rules', messages: [{ role: 'user', content: 'Facts' }] });
  assert.ok(maxTokens > 700); // room for thinking
});

test('reads answers in any order; failed, refused and cut-off ones are null', quiet(async () => {
  const ok = (id, text, stop = 'end_turn') => JSON.stringify({ custom_id: id, result: { type: 'succeeded', message: { model: 'claude-haiku-5-5', stop_reason: stop, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }], usage: { input_tokens: 1000, output_tokens: 200 } } } });
  answerWith(reply(200, [ok('b', 'two'), 'not json', JSON.stringify({ custom_id: 'c', result: { type: 'expired' } }), JSON.stringify({ custom_id: 'd', result: { type: 'errored', error: {} } }), ok('e', 'cut', 'max_tokens'), ok('f', 'no', 'refusal'), ok('a', 'one'), ''].join('\n')));
  const out = await gateway.batches.results('msgbatch_01', OPTS);
  assert.deepStrictEqual(Object.fromEntries(out), { b: 'two', c: null, d: null, e: null, f: null, a: 'one' });
  const counted = logged.filter((l) => l.startsWith('[ai-usage]'));
  assert.strictEqual(counted.length, 4); // the billed ones only
  assert.ok(counted.every((l) => l.includes('"weekly_recap"') && l.includes('anthropic/claude-haiku-5-5:batch')));
}));

test('a batch costs half of the same normal call', () => {
  const usage = { input: 50000, cached: 0, output: 10000 };
  assert.strictEqual(costUsd('anthropic/claude-haiku-5-5', usage, DEFAULT_PRICES), 0.01);
  assert.strictEqual(costUsd('anthropic/claude-haiku-5-5:batch', usage, DEFAULT_PRICES), 0.005);
  assert.strictEqual(costUsd('azure/unknown:batch', usage, DEFAULT_PRICES), null);
});

test('the full-price call goes to Claude with the same body, whatever other providers are set', quiet(async () => {
  answerWith(reply(200, { model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'one' }], usage: { input_tokens: 10, output_tokens: 5 } }), reply(200, { stop_reason: 'max_tokens', content: [{ type: 'text', text: 'cut' }] }));
  assert.strictEqual(await gateway.batches.single(ITEMS[0].messages, OPTS), 'one');
  assert.strictEqual(calls[0].url, 'https://api.anthropic.com/v1/messages');
  assert.strictEqual(JSON.parse(calls[0].body).model, 'claude-haiku-5-5');
  assert.ok(logged.some((l) => l.includes('"anthropic/claude-haiku-5-5"')));
  assert.strictEqual(await gateway.batches.single(ITEMS[0].messages, OPTS), null);
}));

test('status and delete cope with a batch that is already gone', async () => {
  answerWith(reply(200, { processing_status: 'in_progress' }), reply(200, { processing_status: 'ended' }), reply(404, {}), reply(404, {}));
  assert.deepStrictEqual([await gateway.batches.status('msgbatch_01'), await gateway.batches.status('msgbatch_01'), await gateway.batches.status('msgbatch_01')], ['running', 'ended', 'gone']);
  await gateway.batches.remove('msgbatch_01');
  assert.strictEqual(calls[3].method, 'DELETE');
  await assert.rejects(gateway.batches.status('../messages'), /not a batch id/);
});

test('errors carry no response text, and an empty balance pauses Claude', quiet(async () => {
  answerWith(reply(400, { error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API. SECRET' } }));
  await assert.rejects(gateway.batches.send(ITEMS, OPTS), (e) => e.status === 400 && !/SECRET/.test(e.message));
  assert.strictEqual(gateway.anthropicPaused(), true);
  assert.strictEqual(gateway.batches.available(), false);
}));

test('the daily cap stops a batch before it is sent, and a proxy has no batches', async () => {
  process.env.AI_DAILY_CAPS_USD = 'weekly_recap=0';
  answerWith();
  await assert.rejects(gateway.batches.send(ITEMS, OPTS), (e) => e.code === require('../lib/ai-usage').CAP_REACHED);
  assert.strictEqual(calls.length, 0);
  process.env.GATEWAY_BASE_URL = 'https://proxy.example'; process.env.GATEWAY_API_KEY = 'k';
  assert.strictEqual(gateway.batches.available(), false);
});
