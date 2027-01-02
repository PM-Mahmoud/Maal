'use strict';
// HEL-300: token counts for every model call, and the daily spend cap per
// feature. Deterministic: fetch, the database and alerts are stand-ins.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

for (const k of Object.keys(process.env)) if (/^(AZURE_OPENAI|ANTHROPIC|AI_|GATEWAY_|LLM_)/.test(k)) delete process.env[k];
delete process.env.DATABASE_URL;
process.env.AZURE_OPENAI_ENDPOINT = 'https://unit-test.services.ai.azure.com';
process.env.AZURE_OPENAI_API_KEY = 'azure-test-key';
process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-test';

const lib = require('../lib/ai-usage');
const usageService = require('../services/ai-usage');
const gateway = require('../services/gateway');

const MESSAGES = [{ role: 'system', content: 'SECRET-SYSTEM' }, { role: 'user', content: 'SECRET-QUESTION about $90,000' }];
const ESTIMATE = lib.estimateUsage([MESSAGES, undefined], 600);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sse = (events) => new Response(events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });

// Everything the gateway records while fn runs.
async function recorded(t, fn) {
  const seen = [];
  t.mock.method(usageService, 'record', (call) => seen.push(call));
  t.mock.method(console, 'warn', () => {});
  try { await fn(seen); } finally { gateway._setFetchForTests(null); }
  return seen.map(({ usage, complete, estimate, ...call }) => ({ ...call, ...lib.settleUsage(usage, { complete, estimate }) }));
}

// ─── Reading and pricing ─────────────────────────────────────────────────────

test('usage: both provider shapes read to the same three counts', () => {
  assert.deepEqual(lib.readUsage({ prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 400 } }), { input: 1000, cached: 400, output: 50 });
  assert.deepEqual(lib.readUsage({ input_tokens: 600, cache_read_input_tokens: 400, cache_creation_input_tokens: 10, output_tokens: 50 }), { input: 1010, cached: 400, output: 50 });
  for (const none of [null, undefined, {}, 'x', { total_tokens: 4 }]) assert.equal(lib.readUsage(none), null);
  assert.deepEqual(lib.readUsage({ prompt_tokens: 'abc', completion_tokens: -4 }), { input: 0, cached: 0, output: 0 });
});

test('cost: per million, cached input at its own rate, and the long-prompt rate for the whole call', () => {
  const { prices } = lib.pricesFromEnv({});
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  near(lib.costUsd('anthropic/claude-sonnet-5', { input: 1_000_000, cached: 500_000, output: 100_000 }, prices), 1 + 0.1 + 1);
  near(lib.costUsd('anthropic/claude-haiku-5-5', { input: 100_000, cached: 0, output: 1000 }, prices), 0.01 + 0.0005);
  near(lib.costUsd('anthropic/claude-haiku-5-5', { input: 100_001, cached: 0, output: 1000 }, prices), 0.0500005 + 0.0025);
  // The eval judge: the first baseline's 3,228,747 input and 58,828 output tokens.
  near(lib.costUsd('anthropic/claude-opus-5-6', { input: 3_228_747, cached: 0, output: 58_828 }, prices), 12.914988 + 1.17656);
  near(lib.costUsd('anthropic/claude-opus-5-6', { input: 1_000_000, cached: 1_000_000, output: 0 }, prices), 0.2);
  assert.equal(lib.costUsd('azure/gpt-6-sol', { input: 1, cached: 0, output: 1 }, prices), null);
  assert.equal(lib.costUsd('azure/constructor', { input: 1, cached: 0, output: 1 }, prices), null);
  const own = lib.pricesFromEnv({ AI_PRICES_USD: 'gpt-6-sol=1/10, other=2/20/0.5' });
  near(lib.costUsd('azure/gpt-6-sol', { input: 1e6, cached: 5e5, output: 1e6 }, own.prices), 11);
  near(lib.costUsd('custom/other', { input: 1e6, cached: 1e6, output: 0 }, own.prices), 0.5);
});

test('settings: unset means no cap, and an entry that does not read is reported', () => {
  assert.equal(lib.capsFromEnv({}).caps.size, 0);
  const { caps, problems } = lib.capsFromEnv({ AI_DAILY_CAPS_USD: 'advisor=10, research=2.50, radar=0, advsor=5, market_brief=$3, will_wording' });
  assert.deepEqual([...caps], [['advisor', 10], ['research', 2.5], ['radar', 0]]);
  assert.deepEqual(problems, ['will_wording', 'advsor=5', 'market_brief=$3']);
  assert.deepEqual(lib.pricesFromEnv({ AI_PRICES_USD: 'a=1, b=1/x, c=1/2/3/4' }).problems, ['a=1', 'b=1/x', 'c=1/2/3/4']);
});

test('levels: 80% and 100% are inclusive', () => {
  assert.deepEqual([7.99, 8, 9.99, 10, 12].map((usd) => lib.capLevel(usd, 10)), [0, 80, 80, 100, 100]);
  assert.equal(lib.capLevel(0, 0), 100);
});

// ─── Counting in the gateway ─────────────────────────────────────────────────

test('gateway: a plain reply is counted by feature, role and model', async (t) => {
  const calls = await recorded(t, async () => {
    gateway._setFetchForTests(async () => json({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 12, completion_tokens: 3 } }));
    await gateway.completeAs('reasoner', MESSAGES, { feature: 'research' });
  });
  assert.deepEqual(calls, [{ feature: 'research', role: 'reasoner', model: 'azure/gpt-test', usage: { input: 12, cached: 0, output: 3 }, estimated: false }]);
});

test('gateway: a streamed reply asks for its counts and reads them from the last chunk', async (t) => {
  let body;
  const calls = await recorded(t, async () => {
    gateway._setFetchForTests(async (_url, init) => {
      body = JSON.parse(init.body);
      return sse([
        { choices: [{ delta: { content: 'Hi' } }], usage: null },
        { choices: [{ delta: {}, finish_reason: 'stop' }], usage: null },
        { choices: [], usage: { prompt_tokens: 20, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 16 } } },
        '[DONE]',
      ]);
    });
    assert.equal(await gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor', onText() {} }), 'Hi');
  });
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.deepEqual(calls[0].usage, { input: 20, cached: 16, output: 4 });
});

test('gateway: a background job is counted under Claude Haiku, which has a price', async (t) => {
  process.env.ANTHROPIC_API_KEY = 'anthropic-test-key';
  try {
    const calls = await recorded(t, async () => {
      gateway._setFetchForTests(async () => ({ ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: 'Hi' }], stop_reason: 'end_turn', usage: { input_tokens: 7, output_tokens: 2 } }) }));
      await gateway.completeAs('cheap', MESSAGES, { feature: 'budget_wording' });
    });
    assert.deepEqual([calls[0].model, calls[0].usage], ['anthropic/claude-haiku-5-5', { input: 7, cached: 0, output: 2 }]);
    assert.ok(lib.costUsd(calls[0].model, calls[0].usage, lib.DEFAULT_PRICES) > 0);
  } finally { delete process.env.ANTHROPIC_API_KEY; }
});

test('gateway: a streamed Claude reply takes the prompt from the start and the answer from the end', async (t) => {
  process.env.ANTHROPIC_API_KEY = 'anthropic-test-key';
  try {
    const events = [
      { type: 'message_start', message: { usage: { input_tokens: 30, cache_read_input_tokens: 5, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } },
      { type: 'message_stop' },
    ];
    const whole = await recorded(t, async () => {
      gateway._setFetchForTests(async () => sse(events));
      await gateway.completeAs('verifier', MESSAGES, { feature: 'advisor', onText() {} });
    });
    assert.deepEqual(whole, [{ feature: 'advisor', role: 'verifier', model: 'anthropic/claude-sonnet-5', usage: { input: 35, cached: 5, output: 9 }, estimated: false }]);
    t.mock.restoreAll();
    // Cut off part way: the prompt was paid for, so it is still counted, and so is the provider that took over.
    const cut = await recorded(t, async () => {
      gateway._setFetchForTests(async (url) => (String(url).includes('anthropic') ? sse(events.slice(0, 3))
        : json({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 8, completion_tokens: 1 } })));
      await gateway.completeAs('verifier', MESSAGES, { feature: 'advisor', onText() {} });
    });
    assert.deepEqual(cut.map((c) => [c.model, c.usage]), [
      ['anthropic/claude-sonnet-5', { input: 35, cached: 5, output: 600 }], // the answer's length is unknown: its full allowance
      ['azure/gpt-test', { input: 8, cached: 0, output: 1 }],
    ]);
  } finally { delete process.env.ANTHROPIC_API_KEY; }
});

test('gateway: a refused reply is counted, a failed request is not, and a missing count is estimated', async (t) => {
  const refused = await recorded(t, async () => {
    gateway._setFetchForTests(async () => json({ choices: [{ message: { content: '' }, finish_reason: 'content_filter' }], usage: { prompt_tokens: 9, completion_tokens: 0 } }));
    await assert.rejects(gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor' }), { code: 'content_filter' });
  });
  assert.deepEqual(refused.map((c) => c.usage), [{ input: 9, cached: 0, output: 0 }]);
  t.mock.restoreAll();
  const failed = await recorded(t, async () => {
    gateway._setFetchForTests(async () => json({ error: 'down' }, 500));
    await assert.rejects(gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor' }));
  });
  assert.deepEqual(failed, []);
  t.mock.restoreAll();
  const silentProvider = await recorded(t, async () => {
    gateway._setFetchForTests(async () => json({ choices: [{ message: { content: 'ok' } }] }));
    await gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor' });
  });
  assert.deepEqual(silentProvider.map((c) => [c.usage, c.estimated]), [[ESTIMATE, true]]);
});

test('gateway: a call that is stopped, times out or is refused before any reply still counts, once', async (t) => {
  const hang = async (_url, init) => new Promise((_resolve, reject) => { init.signal.addEventListener('abort', () => reject(init.signal.reason)); });
  const stopped = await recorded(t, async () => {
    const stop = new AbortController();
    gateway._setFetchForTests(async (url, init) => { setTimeout(() => stop.abort(), 5); return hang(url, init); });
    await assert.rejects(gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor', signal: stop.signal, onText() {} }), { name: 'AbortError' });
  });
  t.mock.restoreAll();
  const timedOut = await recorded(t, async () => {
    gateway._setFetchForTests(hang);
    await assert.rejects(gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor', timeoutMs: 20 }));
  });
  t.mock.restoreAll();
  const filtered = await recorded(t, async () => {
    gateway._setFetchForTests(async () => json({ error: { code: 'content_filter' } }, 400));
    await assert.rejects(gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor' }), { code: 'content_filter' });
  });
  for (const calls of [stopped, timedOut, filtered]) assert.deepEqual(calls.map((c) => [c.usage, c.estimated]), [[ESTIMATE, true]]);
});

test('gateway: the estimate for a thinking model includes its room to think, as sent', async (t) => {
  process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-6-sol';
  try {
    let sent;
    const calls = await recorded(t, async () => {
      gateway._setFetchForTests(async (_url, init) => { sent = JSON.parse(init.body).max_completion_tokens; throw new DOMException('stopped', 'AbortError'); });
      await assert.rejects(gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor' }));
    });
    assert.ok(sent > 600);
    assert.equal(calls[0].usage.output, sent);
  } finally { process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-test'; }
});

test('gateway: an endpoint that refuses stream_options still answers, and is not sent it again', async (t) => {
  for (const status of [400, 422]) try {
    process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-no-stream-options-' + status;
    const bodies = [];
    await recorded(t, async () => {
      gateway._setFetchForTests(async (_url, init) => {
        const body = JSON.parse(init.body);
        bodies.push(Boolean(body.stream_options));
        if (body.stream_options) return json({ error: { message: 'Unknown parameter: stream_options' } }, status);
        return sse([{ choices: [{ delta: { content: 'Hi' }, finish_reason: 'stop' }] }, '[DONE]']);
      });
      for (let i = 0; i < 2; i++) assert.equal(await gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor', onText() {} }), 'Hi');
    });
    assert.deepEqual(bodies, [true, false, false]);
  } finally { t.mock.restoreAll(); process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-test'; }
});

test('gateway: any other 400 keeps its meaning (a safety refusal is not retried)', async (t) => {
  let asked = 0;
  await recorded(t, async () => {
    gateway._setFetchForTests(async () => { asked += 1; return json({ error: { code: 'content_filter' } }, 400); });
    await assert.rejects(gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor', onText() {} }), { code: 'content_filter' });
  });
  assert.equal(asked, 1);
});

test('every model call in the app says which feature it is for', () => {
  const root = path.join(__dirname, '..');
  const unnamed = [];
  for (const dir of ['services', 'routes']) {
    for (const file of fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.js') && f !== 'gateway.js')) {
      const source = fs.readFileSync(path.join(root, dir, file), 'utf8');
      for (const m of source.matchAll(/\b(?:gateway|model|advisor|deps)\.(?:completeAs|complete)\(|[^.\w]await complete\(/g)) {
        const call = source.slice(m.index, source.indexOf(');', m.index));
        // A shared options object (opts / options) must name the feature where it is made.
        const feature = /feature: '(\w+)'/.exec(call) || (/\b(?:opts|options)\b/.test(call) && /(?:opts|options) = \{ feature: '(\w+)'/.exec(source));
        const passesThrough = /completeAs\(role, messages, opts/.test(call) || /complete\(messages, opts/.test(call);
        if (!passesThrough && !(feature && lib.FEATURES.includes(feature[1]))) unnamed.push(`${dir}/${file}: ${call.slice(0, 60)}`);
      }
    }
  }
  assert.deepEqual(unnamed, []);
});

// ─── Storing, alerts and the cap ─────────────────────────────────────────────

function harness(env = {}) {
  const state = { now: 0, day: '2026-12-29', spent: {}, rows: [], reads: 0, alerts: [], lines: [], down: false };
  const store = {
    async addCall(call) { if (state.down) throw new Error('db down'); state.rows.push(call); state.spent[call.feature] = (state.spent[call.feature] || 0) + (call.cost || 0); },
    async spentToday(feature) { state.reads += 1; if (state.down) throw new Error('db down'); return { day: state.day, usd: state.spent[feature] || 0 }; },
  };
  const alerts = { open: async (a) => { state.alerts.push(['open', a.fingerprint, a.severity]); }, resolve: async (f) => { state.alerts.push(['resolve', f]); } };
  const keep = (...a) => state.lines.push(a.join(' '));
  const service = usageService.createAiUsage({ env, now: () => state.now, store, alerts, log: { log: keep, warn: keep, error: keep } });
  // One call that costs exactly `usd` with claude-sonnet-5 output tokens ($10 a million).
  const spend = async (usd, feature = 'advisor') => { service.record({ feature, role: 'reasoner', model: 'anthropic/claude-sonnet-5', usage: { input_tokens: 0, output_tokens: usd * 1e5 } }); await service.flush(); };
  return { state, service, spend };
}

test('record: stores and logs counts only, and an unknown feature counts as other', async () => {
  const { state, service } = harness();
  service.record({ feature: 'typo', role: 'cheap', model: 'other/x', usage: { prompt_tokens: 5, completion_tokens: 2, note: 'SECRET' } });
  await service.flush();
  assert.deepEqual(state.rows, [{ feature: 'other', role: 'cheap', model: 'other/x', usage: { input: 5, cached: 0, output: 2 }, estimated: false, cost: null }]);
  assert.deepEqual(state.lines, ['[ai-usage] {"feature":"other","role":"cheap","model":"other/x","input":5,"cached":0,"output":2}']);
});

test('through the real gateway, no message text or key reaches the log', async (t) => {
  const lines = [];
  for (const level of ['log', 'warn', 'error']) t.mock.method(console, level, (...a) => lines.push(a.join(' ')));
  gateway._setFetchForTests(async () => json({ choices: [{ message: { content: 'SECRET-ANSWER' } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }));
  try { await gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor' }); } finally { gateway._setFetchForTests(null); }
  assert.equal(lines.length, 1, lines.join(" | "));
  assert.doesNotMatch(lines[0], /SECRET|90,000|test-key/);
});

test('no cap set: nothing is stopped, nothing is read back and no alert opens', async () => {
  const { state, service, spend } = harness();
  await spend(5000);
  await service.assertUnderCap('advisor');
  assert.equal(state.reads, 0);
  assert.deepEqual(state.alerts.filter(([kind]) => kind === 'open'), []);
  const closed = state.alerts.length;
  await spend(1);
  assert.equal(state.alerts.length, closed, 'alerts from an earlier cap are closed once, not on every call');
});

test('cap: one alert at 80%, one at 100%, then new work stops for that feature only', async () => {
  const { state, service, spend } = harness({ AI_DAILY_CAPS_USD: 'advisor=10, research=1' });
  await spend(7.9);
  assert.ok(state.alerts.every(([kind]) => kind === 'resolve'));
  state.alerts.length = 0;
  await spend(0.1);
  await spend(1);
  assert.deepEqual(state.alerts.filter(([kind]) => kind === 'open'), [['open', 'ai-spend:advisor:80', 'warning']]);
  await service.assertUnderCap('advisor');
  await spend(1);
  assert.deepEqual(state.alerts.at(-1), ['open', 'ai-spend:advisor:100', 'critical']);
  await assert.rejects(service.assertUnderCap('advisor'), { code: lib.CAP_REACHED });
  await service.assertUnderCap('research');
  await service.assertUnderCap('market_brief');
  // The next Sydney day starts from nothing and closes yesterday's alerts.
  state.day = '2026-12-30'; state.spent = {}; state.alerts.length = 0;
  await service.assertUnderCap('advisor');
  await spend(1);
  assert.deepEqual(state.alerts.map(([kind, name]) => [kind, name]), [['resolve', 'ai-spend:advisor:80'], ['resolve', 'ai-spend:advisor:100']]);
});

test('alerts follow a changed cap, and one that is still true is opened again after half an hour', async () => {
  const env = { AI_DAILY_CAPS_USD: 'advisor=10' };
  const { state, spend } = harness(env);
  const since = async (usd) => { state.alerts.length = 0; await spend(usd); return state.alerts.map(([kind, name]) => `${kind} ${name}`); };
  assert.equal((await since(10)).at(-1), 'open ai-spend:advisor:100');
  assert.deepEqual(await since(0), []);
  state.now += 31 * 60 * 1000; // the webhook may have failed the first time
  assert.deepEqual(await since(0), ['open ai-spend:advisor:100']);
  env.AI_DAILY_CAPS_USD = 'advisor=12';
  assert.deepEqual(await since(0), ['resolve ai-spend:advisor:100', 'open ai-spend:advisor:80']);
  env.AI_DAILY_CAPS_USD = '';
  assert.deepEqual(await since(0), ['resolve ai-spend:advisor:80', 'resolve ai-spend:advisor:100', 'resolve ai-spend:unpriced:advisor:anthropic/claude-sonnet-5']);
});

test('at the cap, reading a document says AI is unavailable, not that the file is unclear', async (t) => {
  t.mock.method(usageService, 'assertUnderCap', async () => { throw Object.assign(new Error('cap'), { code: lib.CAP_REACHED }); });
  assert.deepEqual(await require('../services/advisor').extractFigures('Balance $100'), { fields: [], reason: 'ai-unavailable' });
});

test('cap of 0 switches a feature off', async () => {
  const { service } = harness({ AI_DAILY_CAPS_USD: 'radar=0' });
  await assert.rejects(service.assertUnderCap('radar'), { code: lib.CAP_REACHED });
});

test('an estimated call counts towards the cap, so stopping answers early can not dodge it', async () => {
  const { state, service } = harness({ AI_DAILY_CAPS_USD: 'advisor=1' });
  service.record({ feature: 'advisor', role: 'reasoner', model: 'anthropic/claude-sonnet-5', usage: null, complete: false, estimate: { input: 500000, cached: 0, output: 0 } });
  await service.flush();
  assert.deepEqual([state.rows[0].estimated, state.rows[0].cost], [true, 1]);
  assert.match(state.lines[0], /"counted":false/);
  await assert.rejects(service.assertUnderCap('advisor'), { code: lib.CAP_REACHED });
});

test('a capped feature on a model with no price raises an alert instead of passing as free', async () => {
  const { state, service } = harness({ AI_DAILY_CAPS_USD: 'advisor=10' });
  const call = { feature: 'advisor', role: 'reasoner', model: 'azure/gpt-6-sol', usage: { prompt_tokens: 5, completion_tokens: 2 } };
  service.record(call); await service.flush();
  service.record(call); await service.flush();
  assert.deepEqual(state.alerts.filter(([kind]) => kind === 'open'), [['open', 'ai-spend:unpriced:advisor:azure/gpt-6-sol', 'warning']]);
});

test('a database failure never stops an answer', async () => {
  const { state, service, spend } = harness({ AI_DAILY_CAPS_USD: 'advisor=10' });
  state.down = true;
  await spend(50);
  await service.assertUnderCap('advisor');
  assert.equal(state.lines.filter((l) => /could not/.test(l)).length, 2);
});

test('a setting that does not read is logged once', async () => {
  const { state, spend } = harness({ AI_DAILY_CAPS_USD: 'advsor=10' });
  await spend(1); await spend(1);
  assert.equal(state.lines.filter((l) => /could not be read/.test(l)).length, 1);
});

test('gateway: the cap is checked before a provider is called, and never part way through an answer', async (t) => {
  const asked = [];
  t.mock.method(usageService, 'assertUnderCap', async (feature) => { asked.push(feature); throw Object.assign(new Error('cap'), { code: lib.CAP_REACHED }); });
  t.mock.method(usageService, 'record', () => {});
  let fetched = 0;
  gateway._setFetchForTests(async () => { fetched += 1; return json({ choices: [{ message: { content: '{"pass": true}' } }] }); });
  try {
    await assert.rejects(gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor' }), { code: lib.CAP_REACHED });
    assert.equal(fetched, 0);
    assert.equal(await gateway.completeAs('reasoner', MESSAGES, { feature: 'advisor', continues: true }), '{"pass": true}');
    const checked = await gateway.verifyAndRevise({ messages: MESSAGES, draft: 'D', opts: { feature: 'advisor' } });
    assert.equal(checked.accepted, true);
    assert.deepEqual(asked, ['advisor']);
  } finally { gateway._setFetchForTests(null); }
});

test('advisor: a reached cap is not retried without calculators, and ends the turn', async (t) => {
  const advisor = require('../services/advisor');
  t.mock.method(usageService, 'assertUnderCap', async () => { throw Object.assign(new Error('cap'), { code: lib.CAP_REACHED }); });
  t.mock.method(console, 'warn', () => {});
  let fetched = 0;
  gateway._setFetchForTests(async () => { fetched += 1; return json({ choices: [{ message: { content: 'x' } }] }); });
  try {
    await assert.rejects(advisor.chatRich({ id: 1, name: 'Sam' }, {}, { hasData: false }, [{ role: 'user', content: 'What is super?' }], [], {}), { code: lib.CAP_REACHED });
    assert.equal(fetched, 0);
  } finally { gateway._setFetchForTests(null); }
});
