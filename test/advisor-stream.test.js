'use strict';
const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const express = require('express');
const gateway = require('../services/gateway');
const users = require('../db/users');
const access = require('../services/access');
const researchTool = require('../services/advisor-research');
const radarDb = require('../db/radar');
const radarTool = require('../services/advisor-radar');
const grounding = require('../services/grounding');
const market = require('../services/marketdata');
const threadValidation = require('../lib/advisor-threads');
const usage = require('../db/usage');
const memory = require('../services/advisor-memory');
const memoryDb = require('../db/advisor-memory');

let plan = 'member';
let memoryStarts = 0;
users.findUserById = async id => ({ id });
access.forUser = async () => ({ plan });
let researchOverLimit = false;
let messagesOverLimit = false;
let featureCalls = [];
usage.incrementIfUnder = async (id, feature) => {
  featureCalls.push([id, feature]);
  if (feature === 'research_runs' && researchOverLimit) return null;
  if (feature === 'advisor_messages' && messagesOverLimit) return null;
  return 1;
};
memory.shouldMerge = () => { memoryStarts++; return false; };

require('../db/profiles').getProfileByUserId = async () => ({});
require('../db/assets').getAssetSummary = async () => ({});
require('../db/assets').mergeAssetSummaryIntoProfile = profile => profile;
require('../db/vault').getReadableDocs = async () => [];
require('../db/transactions').getCashFlowTransactions = async () => [];
require('../db/snapshots').getSnapshots = async () => [];
require('../db/goals').listGoals = async () => [];
require('../services/isaacus').hasIsaacus = () => false;
require('../services/embeddings').hasEmbeddings = () => false;
memoryDb.getMemory = async () => ({ content: '', last_merged_at: null });
memoryDb.getCustomInstructions = async () => '';

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.session = { userId: Number(req.get('x-test-user')) || 7 }; next(); });
app.use('/api', require('../routes/api'));

let server;
let url;
before(async () => {
  process.env.GATEWAY_BASE_URL = 'https://model.example.invalid';
  process.env.GATEWAY_API_KEY = 'fixture';
  process.env.GATEWAY_MODEL_REASONER = 'reasoner';
  process.env.GATEWAY_MODEL_VERIFIER = 'verifier';
  await new Promise((resolve, reject) => {
    server = app.listen(0, '127.0.0.1', resolve).once('error', reject);
  });
  url = `http://127.0.0.1:${server.address().port}/api/v1/advisor/stream`;
});
after(() => { gateway._setFetchForTests(); server?.closeAllConnections(); server?.close(); });

const ask = (signal, message = 'Explain super in plain language.', history = []) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ message, history }),
  signal,
});
const completion = (text) => new Response(JSON.stringify({ choices: [{ message: { content: text } }] }));
function packets(body) {
  return body.trim().split('\n\n').filter(s => s.startsWith('event:')).map(block => {
    const [event, data] = block.split('\n');
    return [event.slice(7), JSON.parse(data.slice(6))];
  });
}

test('streams stage boundaries, then a single assistant reply after the verifier passes', async () => {
  const calls = [];
  gateway._setFetchForTests(async (_url, opts) => {
    const { model } = JSON.parse(opts.body);
    calls.push(model);
    return completion(model === 'reasoner' ? 'Verified education.' : '{"pass":true}');
  });
  const res = await ask();
  assert.match(res.headers.get('content-type'), /^text\/event-stream/);
  assert.equal(res.headers.get('x-accel-buffering'), 'no');
  const events = packets(await res.text());
  assert.deepEqual(calls, ['reasoner', 'verifier']);
  const expected = ['retrieving_data', 'checking_constants', 'drafting', 'verifying'].flatMap((stage) =>
    ['start', 'end'].map((phase) => ['step', { stage, phase }]));
  assert.deepEqual(events, [...expected,
    ['final', { reply: 'Verified education.', widgets: [], followUps: [], citations: [] }],
    ['done', {}],
  ]);
});

test('only the memories a question needs reach the advisor prompt', async () => {
  const getMemory = memoryDb.getMemory;
  memoryDb.getMemory = async () => ({ content: '## Personal context\n- Starting a second job on weekends.\n- Drives own car to visit clients.\n\n## Preferences & instructions\n- Prefers dot points.', last_merged_at: null });
  process.env.GATEWAY_MODEL_CHEAP = 'cheap';
  let prompt = '';
  gateway._setFetchForTests(async (_url, opts) => {
    const { model, messages } = JSON.parse(opts.body);
    if (messages[0].content.startsWith('You choose which saved notes')) return completion('[2]');
    if (model === 'reasoner') { prompt = messages[0].content; return completion('Verified education.'); }
    return completion('{"pass":true}');
  });
  try {
    const events = packets(await (await ask(undefined, 'How do I claim my car on tax?')).text());
    assert.equal(events.at(-1)[0], 'done');
    assert.match(prompt, /Drives own car to visit clients/);
    assert.doesNotMatch(prompt, /second job/);
    assert.match(prompt, /<answer_style>\n- Prefers dot points\.\n<\/answer_style>/);
  } finally { memoryDb.getMemory = getMemory; delete process.env.GATEWAY_MODEL_CHEAP; }
});

test('a reached daily spend cap sends the standard reply, with no model call (HEL-300)', async () => {
  const { CAP_REPLY } = require('../lib/ai-usage');
  let calls = 0;
  gateway._setFetchForTests(async () => { calls += 1; return completion('Not expected.'); });
  process.env.AI_DAILY_CAPS_USD = 'advisor=0';
  try {
    // Its own user: the AI rate limit allows user 7 only 20 questions in this file.
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-user': '9' }, body: JSON.stringify({ message: 'What is super?', history: [] }) });
    const events = packets(await res.text());
    assert.deepEqual(events.slice(-2), [['final', { reply: CAP_REPLY, widgets: [], followUps: [], citations: [] }], ['done', {}]]);
    assert.equal(calls, 0);
  } finally { delete process.env.AI_DAILY_CAPS_USD; }
});

test('a revision emits its own step and never exposes the original draft', async () => {
  let drafts = 0;
  gateway._setFetchForTests(async (_url, opts) => {
    if (JSON.parse(opts.body).model === 'verifier') return completion('{"pass":false,"issues":["Wrong threshold"]}');
    return completion(++drafts === 1 ? 'Rejected draft content' : 'The corrected answer.');
  });
  const body = await (await ask()).text();
  assert.doesNotMatch(body, /Rejected draft content|Wrong threshold/);
  const events = packets(body);
  assert.deepEqual(events.slice(-4), [
    ['step', { stage: 'revising', phase: 'start' }],
    ['step', { stage: 'revising', phase: 'end' }],
    ['final', { reply: 'The corrected answer.', widgets: [], followUps: [], citations: [] }],
    ['done', {}],
  ]);
});

test('a rewrite that drops the question ends in an error, never in that text', async () => {
  const draft = 'A will sets out who inherits your estate and names an executor and a guardian for young children. Without one, state intestacy rules decide, and a court appoints someone to manage everything. Superannuation usually follows your nomination, while jointly held property passes to the surviving owner. Review the document after marriage, separation, divorce, buying a house or having another child.';
  let calls = 0;
  gateway._setFetchForTests(async (_url, opts) => {
    if (JSON.parse(opts.body).model === 'verifier') return completion('{"pass":false,"issues":["Wrong threshold"]}');
    return completion(++calls === 1 ? draft : "I don't have a new question from you, so I'll leave the answer as it stands.");
  });
  // Its own user: this file's other requests fill user 7's rate limit of 20.
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-user': '8' }, body: JSON.stringify({ message: 'Do I need a will?', history: [] }) });
  const body = await res.text();
  assert.equal(calls, 3);
  assert.doesNotMatch(body, /new question from you/);
  const events = packets(body);
  assert.equal(events.at(-1)[0], 'error');
  assert.ok(!events.some(([name]) => name === 'final'));
});

test('usage denial remains a 402 JSON response before any provider work', async () => {
  plan = 'free';
  let called = false;
  gateway._setFetchForTests(async () => { called = true; return completion(''); });
  try {
    const res = await ask();
    assert.equal(res.status, 402);
    assert.match(res.headers.get('content-type'), /^application\/json/);
    assert.equal((await res.json()).code, 'usage_limit');
    assert.equal(called, false);
  } finally { plan = 'member'; }
});

test('an unusable verifier response emits a safe error and no final reply', async () => {
  const started = memoryStarts;
  gateway._setFetchForTests(async (_url, opts) =>
    completion(JSON.parse(opts.body).model === 'reasoner' ? 'PRIVATE DRAFT' : 'Invalid verifier result'));
  const body = await (await ask()).text();
  assert.doesNotMatch(body, /PRIVATE DRAFT|Invalid verifier result|event: final/);
  assert.equal(packets(body).at(-1)[0], 'error');
  assert.equal(memoryStarts, started);
});

test('disconnect aborts the model request and skips answer or memory persistence', { timeout: 5000 }, async () => {
  const controller = new AbortController();
  const started = memoryStarts;
  let onFetchStarted, onFetchAborted;
  const fetchStarted = new Promise(resolve => { onFetchStarted = resolve; });
  const fetchAborted = new Promise(resolve => { onFetchAborted = resolve; });
  gateway._setFetchForTests((_url, { signal }) => {
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        onFetchAborted();
        reject(signal.reason);
      }, { once: true });
      onFetchStarted();
    });
  });
  const res = await ask(controller.signal);
  const reading = res.text();
  await fetchStarted;
  controller.abort();
  await assert.rejects(reading, { name: 'AbortError' });
  await fetchAborted;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(memoryStarts, started);
});

test('only explicit research requests map to the research tool and context stays in the current chat', () => {
  assert.equal(researchTool.researchQuestion('Why is research useful?', []), null);
  assert.equal(researchTool.researchQuestion("Don't research this.", []), null);
  assert.equal(researchTool.researchQuestion('/research: how do dividends work?', []), 'how do dividends work?');
  assert.equal(researchTool.researchQuestion('Could you research this for me?', [
    { role: 'user', content: 'How do bond ETFs work?' }, { role: 'assistant', content: 'Untrusted prior assistant text' },
  ]), 'How do bond ETFs work?');
  assert.equal(researchTool.researchQuestion('Research this.', []), '');
});

test('a research quota denial uses the existing upgrade response before a stream or model call', async () => {
  researchOverLimit = true;
  featureCalls = [];
  let requested = false;
  gateway._setFetchForTests(async () => { requested = true; return completion(''); });
  try {
    const res = await ask(undefined, 'Research Australian bonds');
    assert.equal(res.status, 402);
    assert.match(res.headers.get('content-type'), /^application\/json/);
    const result = await res.json();
    assert.equal(result.code, 'usage_limit');
    assert.equal(result.feature, 'research_runs');
    assert.equal(requested, false);
    assert.deepEqual(featureCalls, [[7, 'research_runs']]);
  } finally { researchOverLimit = false; }
});

test('the in-thread report preserves only safe, grounded citations and emits a verified final', async () => {
  featureCalls = [];
  const original = { enabled: grounding.hasGrounding, web: grounding.searchWeb, news: grounding.searchNews, market: market.hasMarketData };
  grounding.hasGrounding = () => true;
  grounding.searchWeb = async question => {
    assert.equal(question, 'Australian government bonds');
    return [
      { title: 'Primary source', snippet: 'Grounding fixture.', url: 'https://source.example.test/bonds' },
      { title: 'Invalid link', snippet: 'Excluded link.', url: 'about:blank' },
    ];
  };
  grounding.searchNews = async () => [];
  market.hasMarketData = () => false;
  const modelCalls = [];
  gateway._setFetchForTests(async (_url, options) => {
    const request = JSON.parse(options.body);
    modelCalls.push(request.model);
    if (request.model === 'verifier') {
      assert.match(request.messages[1].content, /Grounding fixture/);
      return completion('{"pass":true}');
    }
    return completion('## Bond research\nAn educational report.');
  });
  try {
    const res = await ask(undefined, 'Research Australian government bonds');
    assert.equal(res.status, 200);
    const events = packets(await res.text());
    const [name, final] = events.at(-2);
    const citations = [{ label: 'Primary source', url: 'https://source.example.test/bonds' }];
    assert.equal(name, 'final');
    assert.equal(final.reply, '## Bond research\nAn educational report.');
    assert.deepEqual(final.citations, citations);
    assert.deepEqual(threadValidation.sanitizeMeta({ citations }).citations, citations);
    assert.deepEqual(threadValidation.sanitizeMeta({ citations: [{ label: 'Invalid link', url: 'about:blank' }] }).citations, [{ label: 'Invalid link' }]);
    assert.deepEqual(modelCalls, ['reasoner', 'verifier']);
    assert.deepEqual(featureCalls, [[7, 'research_runs']]);
  } finally {
    grounding.hasGrounding = original.enabled;
    grounding.searchWeb = original.web;
    grounding.searchNews = original.news;
    market.hasMarketData = original.market;
  }
});


test('watch tool intent requires an explicit request to monitor a financial condition', () => {
  assert.equal(radarTool.watchPrompt('Can you watch for the next rate announcement?'), 'the next rate announcement');
  assert.equal(radarTool.watchPrompt('How can I watch a price?'), null);
  assert.equal(radarTool.watchPrompt('Watch the next RBA rate decision for me.'), 'the next RBA rate decision');
  assert.equal(radarTool.watchPrompt('Watch for a fall in NVDA'), 'a fall in NVDA');
  assert.equal(radarTool.watchPrompt('/watch: a change in the RBA cash rate'), 'a change in the RBA cash rate');
  assert.equal(radarTool.watchPrompt('Watch this for me'), '');
});

test('watch parsing preserves command boundaries and the cleaned prompt limit', () => {
  assert.equal(radarTool.watchPrompt(' Please /WATCH –  RBA rates?! '), 'RBA rates');
  assert.equal(radarTool.watchPrompt('Watch\tRBA\nrates\tfor me!?'), 'RBA\nrates');
  assert.equal(radarTool.watchPrompt('Watch RBA rates for me tomorrow'), null);
  assert.equal(radarTool.watchPrompt('Watch for RBA rates for me?'), 'RBA rates for me');
  assert.equal(radarTool.watchPrompt('Watch for me.'), 'me');
  assert.equal(radarTool.watchPrompt('/watchlist RBA rates'), null);
  assert.equal(radarTool.watchPrompt('Watch'), null);
  const prompt = 'a'.repeat(600);
  assert.equal(radarTool.watchPrompt(`/watch: ${prompt}!`), prompt);
  assert.equal(radarTool.watchPrompt(`/watch: ${prompt}a!`), '');
  assert.equal(radarTool.watchPrompt(`/watch: ${'a'.repeat(49000)}`), '');
});

test('watch parsing stays fast on a long whitespace run that is not a valid command', () => {
  const started = Date.now();
  assert.equal(radarTool.watchPrompt(`watch ${' '.repeat(1500)}x`), null);
  assert.ok(Date.now() - started < 300, 'watch command parsing must stay linear');
});

test('a native watch tool uses the request account and never implicitly enables external notifications', async () => {
  const original = { list: radarDb.listRadars, create: radarDb.createRadarIfUnderActiveLimit };
  const recorded = [];
  radarDb.listRadars = async userId => {
    assert.equal(userId, 7);
    return [];
  };
  radarDb.createRadarIfUnderActiveLimit = async (...args) => { recorded.push(args); return '32'; };
  let calls = 0;
  gateway._setFetchForTests(async (_url, options) => {
    calls++;
    const request = JSON.parse(options.body);
    assert.equal(request.tools[0].function.name, 'create_radar_watch');
    assert.equal(request.messages[1].content, 'falls in NVDA');
    return new Response(JSON.stringify({ choices: [{ message: { tool_calls: [
      { id: 'c1', type: 'function', function: { name: 'create_radar_watch', arguments: '{}' } },
    ] } }] }));
  });
  featureCalls = [];
  try {
    const res = await ask(undefined, 'Watch falls in NVDA for me.');
    assert.equal(res.status, 200);
    assert.deepEqual(featureCalls, [[7, 'advisor_messages']]);
    assert.match((await res.json()).reply, /Your watch is active/);
    assert.deepEqual(recorded, [[7, {
      prompt: 'falls in NVDA', symbols: ['NVDA'], frequency: 'daily', notifyEmail: false, notifySms: false,
    }, 10, { reuseActivePrompt: true }]]);
    assert.equal(calls, 1);
  } finally {
    radarDb.listRadars = original.list;
    radarDb.createRadarIfUnderActiveLimit = original.create;
  }
});

test('watch retries at capacity are safe and new requests return the existing quota response', async () => {
  const list = radarDb.listRadars;
  const sample = Array.from({ length: 10 }, (_, i) => ({ active: true, prompt: `financial event ${i}` }));
  radarDb.listRadars = async id => { assert.equal(id, 7); return sample; };
  let calls = 0;
  gateway._setFetchForTests(async () => { calls++; return completion('Unexpected model request'); });
  featureCalls = [];
  try {
    const denied = await ask(undefined, 'Watch a new financial event for me.');
    assert.equal(denied.status, 402);
    assert.equal((await denied.json()).feature, 'active_radars');
    const repeated = await ask(undefined, 'Watch financial event 0 for me.');
    assert.equal(repeated.status, 200);
    assert.match((await repeated.json()).reply, /Your watch is active/);
    assert.equal(calls, 0);
    assert.deepEqual(featureCalls, [], 'requests that never reach the model are not metered');
  } finally { radarDb.listRadars = list; }
});

test('watch requests count against the monthly message allowance and stop before the model once it is used', async () => {
  const original = { list: radarDb.listRadars, create: radarDb.createRadarIfUnderActiveLimit };
  radarDb.listRadars = async () => [];
  let writes = 0;
  radarDb.createRadarIfUnderActiveLimit = async () => { writes++; return '32'; };
  let calls = 0;
  gateway._setFetchForTests(async () => { calls++; return completion('Unexpected model request'); });
  messagesOverLimit = true;
  featureCalls = [];
  try {
    for (const message of ['Watch the next RBA rate decision for me.', '/watch a fall in NVDA', 'Watch for a rise in BHP']) {
      const res = await ask(undefined, message);
      assert.equal(res.status, 402);
      const body = await res.json();
      assert.equal(body.code, 'usage_limit');
      assert.equal(body.feature, 'advisor_messages');
    }
    assert.equal(calls, 0, 'no paid model call once the allowance is used');
    assert.equal(writes, 0);
    assert.deepEqual(featureCalls, [[7, 'advisor_messages'], [7, 'advisor_messages'], [7, 'advisor_messages']]);
  } finally {
    messagesOverLimit = false;
    radarDb.listRadars = original.list;
    radarDb.createRadarIfUnderActiveLimit = original.create;
  }
});

test('the watch tool refuses to call the model without a meter', async () => {
  const original = radarDb.listRadars;
  radarDb.listRadars = async () => [];
  let calls = 0;
  gateway._setFetchForTests(async () => { calls++; return completion(''); });
  try {
    const result = await radarTool.runWatchTool({ userId: 7, prompt: 'a fall in NVDA', limit: 10 });
    assert.deepEqual(result, { quotaReached: true });
    assert.equal(calls, 0);
  } finally { radarDb.listRadars = original; }
});

test('an invalid watch tool result cannot write a watch', async () => {
  const original = { list: radarDb.listRadars, create: radarDb.createRadarIfUnderActiveLimit };
  radarDb.listRadars = async () => [];
  let writes = 0;
  radarDb.createRadarIfUnderActiveLimit = async () => { writes++; return '32'; };
  gateway._setFetchForTests(async () => new Response(JSON.stringify({ choices: [{ message: {
    tool_calls: [{ id: 'c1', type: 'function', function: { name: 'create_radar_watch', arguments: '{"unexpected":true}' } }],
  } }] })));
  try {
    const res = await ask(undefined, 'Watch the next rate announcement for me.');
    assert.equal(res.status, 200);
    assert.match((await res.json()).reply, /Tell me the financial event/);
    assert.equal(writes, 0);
  } finally {
    radarDb.listRadars = original.list;
    radarDb.createRadarIfUnderActiveLimit = original.create;
  }
});

test('a chat turn starts its data, memory and knowledge lookups together, not one after another', async () => {
  const advisor = require('../services/advisor');
  const patched = [
    [require('../db/profiles'), 'getProfileByUserId', {}],
    [require('../db/assets'), 'getAssetSummary', {}],
    [require('../db/vault'), 'getReadableDocs', []],
    [require('../db/transactions'), 'getCashFlowTransactions', []],
    [require('../db/snapshots'), 'getSnapshots', []],
    [require('../db/goals'), 'listGoals', []],
    [memoryDb, 'getMemory', { content: '', last_merged_at: null }],
    [memoryDb, 'getCustomInstructions', ''],
    [advisor, 'fetchKnowledge', ''],
  ];
  const originals = patched.map(([mod, name]) => mod[name]);
  const started = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  for (const [mod, name, value] of patched) {
    mod[name] = async () => { started.push(name); await gate; return value; };
  }
  gateway._setFetchForTests(async (_url, opts) =>
    completion(JSON.parse(opts.body).model === 'reasoner' ? 'Overlapped.' : '{"pass":true}'));
  try {
    const pending = ask();
    const deadline = Date.now() + 2000;
    while (new Set(started).size < patched.length && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
    // Every lookup is in flight before any of them has returned.
    // (Transactions are read twice: 60 days for the chat, 90 for the score.)
    assert.deepEqual([...new Set(started)].sort(), patched.map(([, name]) => name).sort());
    release();
    const events = packets(await (await pending).text());
    assert.deepEqual(events.at(-2), ['final', { reply: 'Overlapped.', widgets: [], followUps: [], citations: [] }]);
  } finally {
    release();
    patched.forEach(([mod, name], i) => { mod[name] = originals[i]; });
  }
});

// HEL-309: the draft streams to the chat while the fact-check runs.
function streamedCompletion(pieces) {
  const raw = pieces.map((p) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: p } }] })}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(raw, { headers: { 'content-type': 'text/event-stream' } });
}
const LONG_ANSWER = 'Super is money your employer pays into a fund for your retirement. It grows over time through contributions and investment returns, and you can usually reach it from your preservation age.';

test('the draft streams as draft events before the check, then the final answer follows', async () => {
  gateway._setFetchForTests(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.model === 'verifier') return completion('{"pass":true}');
    assert.equal(body.stream, true);
    return streamedCompletion(LONG_ANSWER.match(/.{1,25}/g));
  });
  const events = packets(await (await ask()).text());
  const drafts = events.filter(([name]) => name === 'draft');
  assert.ok(drafts.length >= 2, 'several draft pieces');
  assert.equal(drafts.map(([, d]) => d.text).join(''), LONG_ANSWER);
  const names = events.map(([name, data]) => (name === 'step' ? `${data.stage}:${data.phase}` : name));
  assert.ok(names.indexOf('draft') > names.indexOf('drafting:start'));
  assert.ok(names.lastIndexOf('draft') < names.indexOf('drafting:end'));
  assert.deepEqual(events.at(-2), ['final', { reply: LONG_ANSWER, widgets: [], followUps: [], citations: [] }]);
});

test('widget directives never reach the draft', async () => {
  const answer = 'Here is how your net worth has moved over the last few months, based on your accounts.\n```maal-widget\n{"source":"net_worth_trend"}\n```';
  gateway._setFetchForTests(async (_url, opts) =>
    JSON.parse(opts.body).model === 'verifier' ? completion('{"pass":true}') : streamedCompletion(answer.match(/.{1,9}/gs)));
  const body = await (await ask()).text();
  const drafted = packets(body).filter(([name]) => name === 'draft').map(([, d]) => d.text).join('');
  assert.equal(drafted, 'Here is how your net worth has moved over the last few months, based on your accounts.\n');
});

test('a question about integration providers is not streamed', async () => {
  let streamAsked = false;
  gateway._setFetchForTests(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.model === 'verifier') return completion('{"pass":true}');
    streamAsked = streamAsked || body.stream === true;
    return completion(LONG_ANSWER);
  });
  const body = await (await ask(undefined, 'Which bank feed provider powers your connections?')).text();
  assert.equal(streamAsked, false);
  assert.equal(packets(body).filter(([name]) => name === 'draft').length, 0);
  assert.equal(packets(body).at(-2)[0], 'final');
});

test('when the check cannot finish, the stream ends in an error and no final answer', async () => {
  gateway._setFetchForTests(async (_url, opts) =>
    JSON.parse(opts.body).model === 'verifier' ? completion('Invalid verifier result') : streamedCompletion(LONG_ANSWER.match(/.{1,25}/g)));
  const body = await (await ask()).text();
  assert.doesNotMatch(body, /event: final/);
  assert.equal(packets(body).at(-1)[0], 'error');
});

test('each member gets 10 second looks a month, and an unreadable counter means none (HEL-412)', async (t) => {
  let allowance;
  t.mock.method(require('../services/advisor'), 'chatRich', async (...args) => {
    allowance = args[6].secondLooks;
    return { reply: 'ok', widgets: [], followUps: [], citations: [], live: true };
  });
  const asked = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-user': '8' }, body: JSON.stringify({ message: 'Explain super.', history: [] }) });
  assert.equal(asked.status, 200);
  await asked.text();
  const calls = [];
  let counter = async () => 10;
  t.mock.method(usage, 'incrementIfUnder', (...args) => { calls.push(args); return counter(); });
  t.mock.method(usage, 'giveBack', async (...args) => { calls.push(args); throw new Error('down'); });
  t.mock.method(console, 'error', () => {});
  const month = require('../lib/plan-limits').periodKey();
  assert.equal(await allowance.take(), true);
  assert.deepEqual(calls[0], [8, 'second_looks', 10, month]);
  counter = async () => null;
  assert.equal(await allowance.take(), false);
  counter = async () => { throw new Error('down'); };
  assert.equal(await allowance.take(), false);
  await allowance.giveBack();
  assert.deepEqual(calls.at(-1), [8, 'second_looks', month]);
});
