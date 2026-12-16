'use strict';
// Deterministic tests for services/advisor-analytics.js (HEL-225): advisor analytics
// metadata only, a no-op without config, and never throw.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const analytics = require('../services/advisor-analytics');

function stubSdk({ initOk = true, beginReturnsNull = false, endThrows = false, addSignalHandlers = false } = {}) {
  const calls = { init: [], begin: [], end: [] };
  return {
    calls,
    init(key, config) {
      calls.init.push([key, config]);
      if (addSignalHandlers) {
        process.on('SIGTERM', stubSdk.sigHandler);
        process.on('SIGINT', stubSdk.sigHandler);
      }
      return initOk;
    },
    begin(opts) {
      calls.begin.push(opts);
      if (beginReturnsNull) return null;
      return {
        end(output, success, latency, extra) {
          if (endThrows) throw new Error('boom');
          calls.end.push({ output, success, latency, extra });
          return 'evt';
        },
      };
    },
    async shutdown() { calls.shutdown = true; },
  };
}
stubSdk.sigHandler = () => {};

beforeEach(() => {
  process.env.ADVISOR_ANALYTICS_PROJECT_ID = 'test-project';
  delete process.env.ADVISOR_ANALYTICS_ENDPOINT;
});

test('no project id: no-op, SDK never initialised', () => {
  delete process.env.ADVISOR_ANALYTICS_PROJECT_ID;
  const sdk = stubSdk();
  analytics._reset(sdk);
  const turn = analytics.startTurn({ userId: 7, threadId: 'abc', route: 'stream', kind: 'chat' });
  turn.end(true);
  assert.equal(sdk.calls.init.length, 0);
  assert.equal(sdk.calls.begin.length, 0);
});

test('default is metadata only: input and output are empty', () => {
  const sdk = stubSdk();
  analytics._reset(sdk);
  const turn = analytics.startTurn({ userId: 42, threadId: 'thread-1', route: 'stream', kind: 'chat' });
  turn.end(true, { live: true });
  const [begin] = sdk.calls.begin;
  assert.equal(begin.input, '');
  assert.match(begin.userId, /^m_[0-9a-f]{24}$/);
  // The 24-hex-digit digest format above already rules out the raw id. (A
  // check for the substring '42' failed by chance when the digest held it.)
  assert.equal(begin.agentName, 'advisor');
  assert.match(begin.conversationId, /^c_[0-9a-f]{24}$/);
  assert.deepEqual(begin.properties, { route: 'stream', kind: 'chat', content: 'none' });
  assert.deepEqual(sdk.calls.end, [{ output: '', success: true, latency: undefined, extra: { live: true } }]);
});

test('extra only carries whitelisted labels', () => {
  const sdk = stubSdk();
  analytics._reset(sdk);
  analytics.startTurn({ userId: 1, route: 'message', kind: 'research' })
    .end(false, { outcome: 'error', reply: 'secret reply', balance: 1234 });
  assert.deepEqual(sdk.calls.end[0].extra, { outcome: 'error' });
  assert.equal(sdk.calls.end[0].success, false);
});

test('end() is sent once even if called again', () => {
  const sdk = stubSdk();
  analytics._reset(sdk);
  const turn = analytics.startTurn({ userId: 1, route: 'stream', kind: 'chat' });
  turn.end(true);
  turn.end(false, { outcome: 'incomplete' });
  assert.equal(sdk.calls.end.length, 1);
  assert.equal(sdk.calls.end[0].success, true);
});

test('ids are stable pseudonyms, user-scoped, and reject odd thread ids', () => {
  analytics._reset(stubSdk());
  const a = analytics.conversationIdFor(5, '3f2b-11aa');
  assert.equal(a, analytics.conversationIdFor(5, '3f2b-11aa'));
  assert.notEqual(a, analytics.conversationIdFor(6, '3f2b-11aa'));
  assert.equal(analytics.pseudonym('m_', 5), analytics.pseudonym('m_', 5));
  assert.notEqual(analytics.pseudonym('m_', 5), analytics.pseudonym('m_', 6));
  assert.equal(analytics.conversationIdFor(5, undefined), undefined);
  assert.equal(analytics.conversationIdFor(5, 'a b'), undefined);
  assert.equal(analytics.conversationIdFor(5, 'x'.repeat(65)), undefined);
  assert.equal(analytics.conversationIdFor(5, { id: 1 }), undefined);
});

test('init failure, null begin and throwing end never break the caller', () => {
  for (const opts of [{ initOk: false }, { beginReturnsNull: true }, { endThrows: true }]) {
    const sdk = stubSdk(opts);
    analytics._reset(sdk);
    assert.doesNotThrow(() => analytics.startTurn({ userId: 1, route: 'stream', kind: 'chat' }).end(true));
  }
});

test('SDK signal handlers are removed so server.js owns shutdown', async () => {
  const sigterm = process.listeners('SIGTERM').length;
  const sigint = process.listeners('SIGINT').length;
  const sdk = stubSdk({ addSignalHandlers: true });
  analytics._reset(sdk);
  analytics.startTurn({ userId: 1, route: 'stream', kind: 'chat' });
  assert.equal(process.listeners('SIGTERM').length, sigterm);
  assert.equal(process.listeners('SIGINT').length, sigint);
  await analytics.shutdown();
  assert.equal(sdk.calls.shutdown, true);
});

test('ADVISOR_ANALYTICS_ENDPOINT is passed through when set', () => {
  process.env.ADVISOR_ANALYTICS_ENDPOINT = 'https://api.analytics.ai';
  const sdk = stubSdk();
  analytics._reset(sdk);
  analytics.startTurn({ userId: 1, route: 'stream', kind: 'chat' });
  assert.deepEqual(sdk.calls.init[0], ['test-project', { endpoint: 'https://api.analytics.ai' }]);
});

test('without ADVISOR_ANALYTICS_ENDPOINT, init gets no endpoint key (explicit undefined breaks the SDK default)', () => {
  const sdk = stubSdk();
  analytics._reset(sdk);
  analytics.startTurn({ userId: 1, route: 'stream', kind: 'chat' }).end(true);
  assert.deepEqual(sdk.calls.init[0], ['test-project', {}]);
});

test('with ADVISOR_ANALYTICS_ENDPOINT, init gets that endpoint', () => {
  process.env.ADVISOR_ANALYTICS_ENDPOINT = 'https://analytics.example.test';
  const sdk = stubSdk();
  analytics._reset(sdk);
  analytics.startTurn({ userId: 1, route: 'stream', kind: 'chat' }).end(true);
  assert.deepEqual(sdk.calls.init[0], ['test-project', { endpoint: 'https://analytics.example.test' }]);
});

test('real SDK sends metadata only even when given the former content options', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    requests.push({ url, body: JSON.parse(opts.body) });
    return new Response(null, { status: 200 });
  });
  process.env.ADVISOR_ANALYTICS_ENDPOINT = 'https://analytics.example.test';
  analytics._reset();
  try {
    assert.equal(analytics.isEnabled(), false, 'not ready before the import finishes');
    await analytics.preload();
    assert.equal(analytics.isEnabled(), true);
    analytics.startTurn({
      userId: 3, threadId: 'thread-1', route: 'stream', kind: 'chat',
      captureContent: true, input: 'Pasted statement details', userName: 'Test Member',
    }).end(true, { live: true, output: 'Text from a Vault document' });
  } finally {
    await analytics.shutdown();
    analytics._reset();
  }
  const events = requests.filter(({ url }) => url === 'https://analytics.example.test/api/v1/capture-event');
  assert.equal(events.length, 1);
  const [{ body }] = events;
  assert.equal(body.success, true);
  assert.deepEqual(JSON.parse(body.args), { input: '' });
  assert.deepEqual(JSON.parse(body.result), { output: '' });
});

test('older vendor-named settings still work until the host env is renamed', () => {
  delete process.env.ADVISOR_ANALYTICS_PROJECT_ID;
  process.env.AGNOST_PROJECT_ID = 'legacy-project';
  process.env.AGNOST_ENDPOINT = 'https://legacy.example.test';
  try {
    const sdk = stubSdk();
    analytics._reset(sdk);
    analytics.startTurn({ userId: 1, route: 'stream', kind: 'chat' }).end(true);
    assert.deepEqual(sdk.calls.init[0], ['legacy-project', { endpoint: 'https://legacy.example.test' }]);
  } finally {
    delete process.env.AGNOST_PROJECT_ID;
    delete process.env.AGNOST_ENDPOINT;
  }
});

test('the new setting wins over the older vendor-named one', () => {
  process.env.AGNOST_PROJECT_ID = 'legacy-project';
  try {
    const sdk = stubSdk();
    analytics._reset(sdk);
    analytics.startTurn({ userId: 1, route: 'stream', kind: 'chat' }).end(true);
    assert.equal(sdk.calls.init[0][0], 'test-project');
  } finally {
    delete process.env.AGNOST_PROJECT_ID;
  }
});
