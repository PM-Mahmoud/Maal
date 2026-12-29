'use strict';
// HEL-412: the reasoner (Haiku) may ask a stronger Claude once through the
// advisor tool. Deterministic: fetch is stubbed, no network.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.AZURE_OPENAI_ENDPOINT = 'https://unit-test.services.ai.azure.com';
process.env.AZURE_OPENAI_API_KEY = 'azure-test-key';
process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-test';
process.env.ANTHROPIC_API_KEY = 'anthropic-test-key';
process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5';
for (const k of ['GROQ_API_KEY', 'AI_API_KEY', 'AI_BASE_URL', 'GATEWAY_BASE_URL', 'GATEWAY_API_KEY', 'ANTHROPIC_REASONER_EFFORT', 'ANTHROPIC_ADVISOR_MAX_TOKENS']) delete process.env[k];

const gateway = require('../services/gateway');
const advisor = require('../services/advisor');

const Q = [{ role: 'system', content: 'S' }, { role: 'user', content: 'Q' }];
const json = (status, payload) => ({ ok: status < 300, status, json: async () => payload, text: async () => JSON.stringify(payload) });
const call = { type: 'server_tool_use', id: 'srvtoolu_1', name: 'advisor', input: {} };
const advice = { type: 'advisor_tool_result', tool_use_id: 'srvtoolu_1', content: { type: 'advisor_redacted_result', encrypted_content: 'x' } };
const text = (t) => ({ type: 'text', text: t });
const usage = { input_tokens: 900, output_tokens: 200, iterations: [{ type: 'message', input_tokens: 900, output_tokens: 200 }, { type: 'advisor_message', model: 'claude-sonnet-5-6', input_tokens: 5000, output_tokens: 700 }] };
const turn = (content, stop_reason = 'end_turn', extra = {}) => json(200, { content, stop_reason, usage, ...extra });

const tokens = ({ model, usage: u }) => [model, u?.input_tokens, u?.output_tokens];

// Queue the replies; returns the requests that were made.
function stub(...replies) {
  const sent = [];
  gateway._setFetchForTests(async (url, init) => {
    sent.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
    return replies[Math.min(sent.length, replies.length) - 1];
  });
  return sent;
}

test.beforeEach((t) => {
  process.env.ANTHROPIC_ADVISOR_MODEL = 'claude-sonnet-5-6';
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
});
test.afterEach(() => { delete process.env.ANTHROPIC_ADVISOR_MODEL; delete process.env.ANTHROPIC_ADVISOR_MAX_TOKENS; gateway._setFetchForTests(null); });

test('off unless a model is set, the caller asks for it and the role is the reasoner', async () => {
  const sent = stub(turn([text('A')]));
  await gateway.completeAs('reasoner', Q);
  await gateway.completeAs('verifier', Q, { advisor: true });
  delete process.env.ANTHROPIC_ADVISOR_MODEL;
  assert.equal(gateway.hasAdvisorModel(), false);
  await gateway.completeAs('reasoner', Q, { advisor: true });
  for (const { headers, body } of sent) {
    assert.equal(headers['anthropic-beta'], undefined);
    assert.equal(body.tools, undefined);
  }
});

test('offers one capped consultation beside the calculators', async () => {
  const sent = stub(turn([text('A')]));
  const tools = [{ name: 'loan', description: 'd', parameters: { type: 'object', properties: {} } }];
  await gateway.completeAs('reasoner', Q, { advisor: true, tools });
  process.env.ANTHROPIC_ADVISOR_MAX_TOKENS = '10';
  await gateway.completeAs('reasoner', Q, { advisor: true });
  assert.equal(gateway.hasAdvisorModel(), true);
  assert.equal(sent[0].headers['anthropic-beta'], 'advisor-tool-2026-03-01');
  assert.deepEqual(sent[0].body.tools.map((t) => t.name), ['loan', 'advisor']);
  assert.deepEqual(sent[0].body.tools[1], { type: 'advisor_20260301', name: 'advisor', model: 'claude-sonnet-5-6', max_uses: 1, max_tokens: 2048 });
  assert.equal(sent[1].body.tools[0].max_tokens, 1024, 'the API minimum');
  assert.deepEqual(sent[0].body.tool_choice, { type: 'tool', name: 'advisor' }, 'asked for, not only offered');
});

test('returns the answer without the lead-in, and counts each model at its own rate', async () => {
  stub(turn([text('Let me check.'), call, advice, text('Pay the card first.')]));
  const steps = [];
  const used = [];
  const out = await gateway.completeAs('reasoner', Q, { advisor: true, onAdvisor: (p) => steps.push(p), onUsage: (u) => used.push(u) });
  assert.equal(out, 'Pay the card first.');
  assert.deepEqual(steps, ['start', 'end']);
  assert.deepEqual(used.map(tokens), [['anthropic/claude-haiku-5-5', 900, 200], ['anthropic/claude-sonnet-5-6', 5000, 700]]);
});

test('a consultation that fails still gives an answer', async () => {
  stub(turn([call, { ...advice, content: { type: 'advisor_tool_result_error', error_code: 'overloaded' } }, text('Answer.')]));
  assert.equal(await gateway.completeAs('reasoner', Q, { advisor: true }), 'Answer.');
});

test('a paused turn goes back unchanged and carries on', async () => {
  const sent = stub(turn([text('Hm.'), call], 'pause_turn'), turn([advice, text('Done.')]));
  const steps = [];
  assert.equal(await gateway.completeAs('reasoner', Q, { advisor: true, onAdvisor: (p) => steps.push(p) }), 'Done.');
  assert.deepEqual(sent[1].body.messages.at(-1), { role: 'assistant', content: [text('Hm.'), call] });
  assert.equal(sent[1].body.tool_choice, undefined, 'asked for once');
  assert.deepEqual(steps, ['start', 'end']);
});

test('a turn that ends on the advice is carried on to an answer', async () => {
  const sent = stub(turn([call, advice], 'end_turn'), turn([text('Card first.')]));
  assert.equal(await gateway.completeAs('reasoner', Q, { advisor: true }), 'Card first.');
  assert.deepEqual(sent[1].body.messages.at(-1), { role: 'assistant', content: [call, advice] });
});

test('a turn that never stops pausing fails over instead of looping', async () => {
  const sent = [];
  gateway._setFetchForTests(async (url) => {
    sent.push(String(url));
    return String(url).includes('anthropic') ? turn([call], 'pause_turn') : json(200, { choices: [{ message: { content: 'from azure' }, finish_reason: 'stop' }] });
  });
  assert.equal(await gateway.completeAs('reasoner', Q, { advisor: true }), 'from azure');
  assert.equal(sent.filter((u) => u.includes('anthropic')).length, 3);
});

test('a refused advisor request is answered by Haiku alone', async () => {
  const sent = stub(json(400, { error: { type: 'invalid_request_error', message: 'advisor' } }), turn([text('Alone.')]));
  assert.equal(await gateway.completeAs('reasoner', Q, { advisor: true }), 'Alone.');
  assert.equal(sent.length, 2);
  assert.equal(sent[1].body.tools, undefined);
  assert.equal(sent[1].body.tool_choice, undefined);
  assert.equal(sent[1].headers['anthropic-beta'], undefined);
});

test('no access to the advisor also leaves the answer with Haiku', async () => {
  for (const status of [403, 404]) {
    const sent = stub(json(status, { error: { type: 'not_found_error' } }), turn([text('Alone.')]));
    assert.equal(await gateway.completeAs('reasoner', Q, { advisor: true }), 'Alone.');
    assert.ok(sent.every((x) => x.url.includes('anthropic')));
  }
});

test('a lead-in with no answer after the advice is not the answer', async () => {
  const sent = stub(turn([text('Let me check that.'), call, advice], 'max_tokens'), json(200, { choices: [{ message: { content: 'from azure' }, finish_reason: 'stop' }] }));
  assert.equal(await gateway.completeAs('reasoner', Q, { advisor: true }), 'from azure');
  assert.equal(sent.length, 2);
});

test('advice given before a calculator call goes back with its result', async () => {
  const use = { type: 'tool_use', id: 'toolu_1', name: 'loan', input: {} };
  const sent = stub(turn([{ type: 'thinking', thinking: '', signature: 's' }, call, advice, use], 'tool_use'), turn([text('Done.')]));
  const tools = [{ name: 'loan', description: 'd', parameters: { type: 'object', properties: {} } }];
  const first = await gateway.completeAs('reasoner', Q, { advisor: true, tools });
  const next = [...Q, { role: 'assistant', content: null, tool_calls: first.toolCalls, ...gateway.adviceOf(first) }, { role: 'tool', tool_call_id: 'toolu_1', content: '{}' }];
  assert.equal(await gateway.completeAs('reasoner', next), 'Done.');
  assert.deepEqual(sent[1].body.messages[1].content, [call, advice, use]);
  assert.equal(sent[1].headers['anthropic-beta'], 'advisor-tool-2026-03-01');
  assert.doesNotMatch(JSON.stringify(next), /encrypted_content/, 'other providers never carry it');
  // If the API refuses the advice, the answer goes on without it.
  const again = stub(json(400, { error: { type: 'invalid_request_error' } }), turn([text('Plain.')]));
  assert.equal(await gateway.completeAs('reasoner', next), 'Plain.');
  assert.deepEqual(again[1].body.messages[1].content, [use]);
  assert.equal(again[1].headers['anthropic-beta'], undefined);
});

test('a consultation cut off part way is still counted', async () => {
  const events = [
    { type: 'message_start', message: { usage: { input_tokens: 900 } } },
    { type: 'content_block_start', index: 0, content_block: call },
  ];
  let first = true;
  gateway._setFetchForTests(async () => {
    if (!first) return json(200, { choices: [{ message: { content: 'from azure' }, finish_reason: 'stop' }] });
    first = false;
    return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
  });
  const used = [];
  await gateway.completeAs('reasoner', Q, { advisor: true, onText: () => {}, onUsage: (u) => used.push(u.model) });
  assert.deepEqual(used.slice(0, 2), ['anthropic/claude-haiku-5-5', 'anthropic/claude-sonnet-5-6']);
});

test('a stalled consultation leaves time for the next provider', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  gateway._setFetchForTests(async (url, init) => {
    if (!String(url).includes('anthropic')) return json(200, { choices: [{ message: { content: 'from azure' }, finish_reason: 'stop' }] });
    return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  });
  const out = gateway.completeAs('reasoner', Q, { advisor: true });
  await new Promise(setImmediate);
  t.mock.timers.tick(60001);
  assert.equal(await out, 'from azure');
});

test('streaming clears the lead-in when the answer starts and reports each step once', async () => {
  const events = [
    { type: 'message_start', message: { usage: { input_tokens: 900 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Let me check.' } },
    { type: 'content_block_start', index: 1, content_block: { ...call, input: {} } },
    { type: 'content_block_start', index: 2, content_block: advice },
    { type: 'content_block_start', index: 3, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 3, delta: { type: 'text_delta', text: 'Pay the ' } },
    { type: 'content_block_delta', index: 3, delta: { type: 'text_delta', text: 'card.' } },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 200, iterations: usage.iterations } },
    { type: 'message_stop' },
  ];
  stub(new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } }));
  let shown = '';
  const steps = [];
  const used = [];
  const out = await gateway.completeAs('reasoner', Q, { advisor: true, onText: (t) => { shown += t; }, onTextReset: () => { shown = ''; }, onAdvisor: (p) => steps.push(p), onUsage: (u) => used.push(u) });
  assert.equal(out, 'Pay the card.');
  assert.equal(shown, 'Pay the card.');
  assert.deepEqual(steps, ['start', 'end']);
  assert.deepEqual(used.map(tokens), [['anthropic/claude-haiku-5-5', 900, 200], ['anthropic/claude-sonnet-5-6', 5000, 700]]);
});

const ALLOWED = { take: async () => true, giveBack() {} };
test('the chat asks on a weighing question, shows the step and says it was consulted', async (t) => {
  t.mock.method(require('../services/embeddings'), 'hasEmbeddings', () => false);
  const sent = [];
  gateway._setFetchForTests(async (url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    return body.tools || !process.env.ANTHROPIC_ADVISOR_MODEL ? turn([call, advice, text('Clear the card before the mortgage.')]) : turn([text('{"pass":true}')]);
  });
  const steps = [];
  const chat = (content = 'Should I clear the card or the mortgage first?') => advisor.chatRich({ id: 0 }, {}, { hasData: false }, [{ role: 'user', content }], [], {}, { secondLooks: ALLOWED, onStep: (s, p) => steps.push(s + ':' + p) });
  const out = await chat();
  assert.equal(out.consulted, true);
  assert.match(sent[0].system, /You have an advisor tool/);
  assert.ok(steps.indexOf('consulting:start') > -1 && steps.indexOf('consulting:end') > steps.indexOf('consulting:start'));
  // Haiku goes to a calculator first: the call after it asks for the advice, once.
  const start = sent.length;
  gateway._setFetchForTests(async (url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    if (sent.length === start + 1) return turn([{ type: 'tool_use', id: 'toolu_9', name: body.tools[0].name, input: {} }], 'tool_use');
    return body.tools ? turn([call, advice, text('Card first.')]) : turn([text('{"pass":true}')]);
  });
  assert.equal((await advisor.chatRich({ id: 0 }, {}, { hasData: false }, [{ role: 'user', content: 'Should I clear the card or the mortgage first?' }], [], {},
    { secondLooks: ALLOWED, calculators: { definitions: [{ name: 'loan', description: 'd', parameters: { type: 'object', properties: {} } }], run: async () => ({ summary: 'ok' }) } })).consulted, true);
  assert.deepEqual(sent[start + 1].tools.map((x) => x.name), ['advisor']);
  assert.equal(sent[start + 1].tool_choice.name, 'advisor');
  // The monthly allowance: used up means Haiku alone; not asked means given back.
  const ALONE = () => turn([text('Card first.')]);
  const ASKED = (body) => (body.tools ? turn([call, advice, text('Card first.')]) : turn([text('{"pass":true}')]));
  const allowed = async (left, reply) => {
    const seen = [];
    gateway._setFetchForTests(async (url, init) => { const body = JSON.parse(init.body); sent.push(body); return reply(body); });
    const from = sent.length;
    const out = await advisor.chatRich({ id: 0 }, {}, { hasData: false }, [{ role: 'user', content: 'Should I clear the card or the mortgage first?' }], [], {},
      { secondLooks: { take: async () => { seen.push('take'); return left; }, giveBack: () => { seen.push('back'); } } });
    return { seen, consulted: out.consulted, offered: (sent[from].tools || []).some((x) => x.name === 'advisor'), told: /You have an advisor tool/.test(sent[from].system) };
  };
  assert.deepEqual(await allowed(true, ASKED), { seen: ['take'], consulted: true, offered: true, told: true });
  assert.deepEqual(await allowed(false, ALONE), { seen: ['take'], consulted: false, offered: false, told: false });
  assert.deepEqual(await allowed(true, ALONE), { seen: ['take', 'back'], consulted: false, offered: true, told: true });
  // Nothing answered, so nothing was paid for.
  const calculators = { definitions: [{ name: 'loan', description: 'd', parameters: { type: 'object', properties: {} } }], run: async () => ({ summary: 'ok' }) };
  const seen = [];
  const secondLooks = { take: async () => { seen.push('take'); return true; }, giveBack: () => { seen.push('back'); } };
  const ask = () => advisor.chatRich({ id: 0 }, {}, { hasData: false }, [{ role: 'user', content: 'Should I clear the card or the mortgage first?' }], [], {}, { secondLooks, calculators });
  gateway._setFetchForTests(async () => json(503, {}));
  await assert.rejects(ask());
  assert.deepEqual(seen, ['take', 'back']);
  // Timed out unseen: it may have been paid for, so it counts and isn't asked again.
  seen.length = 0;
  let offers = 0;
  let azure = 0;
  gateway._setFetchForTests(async (url, init) => {
    const body = JSON.parse(init.body);
    if (String(url).includes('anthropic')) {
      if (!(body.tools || []).some((x) => x.name === 'advisor')) return turn([text('{"pass":true}')]);
      offers++;
      throw Object.assign(new Error('timed out'), { name: 'AbortError' });
    }
    azure++;
    return json(200, { choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'loan', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] });
  });
  await ask();
  assert.deepEqual([seen, offers, azure], [['take'], 1, 1]);
  // A caller that passes no allowance never reaches the dearer model.
  const bare = sent.length;
  gateway._setFetchForTests(async (url, init) => { const body = JSON.parse(init.body); sent.push(body); return ASKED(body); });
  await advisor.chat({ id: 0 }, {}, { hasData: false }, [{ role: 'user', content: 'Should I clear the card or the mortgage first?' }], []);
  assert.ok(!(sent[bare].tools || []).some((x) => x.name === 'advisor'));
  // One fact, then the advisor switched off: neither is offered it.
  for (const [question, model] of [['What is an ETF?', 'claude-sonnet-5-6'], [undefined, undefined]]) {
    if (!model) delete process.env.ANTHROPIC_ADVISOR_MODEL;
    const from = sent.length;
    await chat(question).catch(() => {});
    assert.doesNotMatch(sent[from].system, /You have an advisor tool/);
    assert.ok(!(sent[from].tools || []).some((x) => x.name === 'advisor'));
  }
});
