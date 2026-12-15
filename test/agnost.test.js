'use strict';
// Deterministic tests for services/agnost.js (HEL-225): advisor analytics
// metadata only, a no-op without config, and never throw.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const agnost = require('../services/agnost');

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
  process.env.AGNOST_PROJECT_ID = 'test-project';
  delete process.env.AGNOST_ENDPOINT;
});

test('no project id: no-op, SDK never initialised', () => {
  delete process.env.AGNOST_PROJECT_ID;
  const sdk = stubSdk();
  agnost._reset(sdk);
  const turn = agnost.startTurn({ userId: 7, threadId: 'abc', route: 'stream', kind: 'chat' });
  turn.end(true);
  assert.equal(sdk.calls.init.length, 0);
  assert.equal(sdk.calls.begin.length, 0);
});

test('default is metadata only: input and output are empty', () => {
  const sdk = stubSdk();
  agnost._reset(sdk);
  const turn = agnost.startTurn({ userId: 42, threadId: 'thread-1', route: 'stream', kind: 'chat' });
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
  agnost._reset(sdk);
  agnost.startTurn({ userId: 1, route: 'message', kind: 'research' })
    .end(false, { outcome: 'error', reply: 'secret reply', balance: 1234 });
  assert.deepEqual(sdk.calls.end[0].extra, { outcome: 'error' });
  assert.equal(sdk.calls.end[0].success, false);
});

test('end() is sent once even if called again', () => {
  const sdk = stubSdk();
  agnost._reset(sdk);
  const turn = agnost.startTurn({ userId: 1, route: 'stream', kind: 'chat' });
  turn.end(true);
  turn.end(false, { outcome: 'incomplete' });
  assert.equal(sdk.calls.end.length, 1);
  assert.equal(sdk.calls.end[0].success, true);
});

test('ids are stable pseudonyms, user-scoped, and reject odd thread ids', () => {
  agnost._reset(stubSdk());
  const a = agnost.conversationIdFor(5, '3f2b-11aa');
  assert.equal(a, agnost.conversationIdFor(5, '3f2b-11aa'));
  assert.notEqual(a, agnost.conversationIdFor(6, '3f2b-11aa'));
  assert.equal(agnost.pseudonym('m_', 5), agnost.pseudonym('m_', 5));
  assert.notEqual(agnost.pseudonym('m_', 5), agnost.pseudonym('m_', 6));
  assert.equal(agnost.conversationIdFor(5, undefined), undefined);
  assert.equal(agnost.conversationIdFor(5, 'a b'), undefined);
  assert.equal(agnost.conversationIdFor(5, 'x'.repeat(65)), undefined);
  assert.equal(agnost.conversationIdFor(5, { id: 1 }), undefined);
});

test('init failure, null begin and throwing end never break the caller', () => {
  for (const opts of [{ initOk: false }, { beginReturnsNull: true }, { endThrows: true }]) {
    const sdk = stubSdk(opts);
    agnost._reset(sdk);
    assert.doesNotThrow(() => agnost.startTurn({ userId: 1, route: 'stream', kind: 'chat' }).end(true));
  }
});

test('SDK signal handlers are removed so server.js owns shutdown', async () => {
  const sigterm = process.listeners('SIGTERM').length;
  const sigint = process.listeners('SIGINT').length;
  const sdk = stubSdk({ addSignalHandlers: true });
  agnost._reset(sdk);
  agnost.startTurn({ userId: 1, route: 'stream', kind: 'chat' });
  assert.equal(process.listeners('SIGTERM').length, sigterm);
  assert.equal(process.listeners('SIGINT').length, sigint);
  await agnost.shutdown();
  assert.equal(sdk.calls.shutdown, true);
});

test('AGNOST_ENDPOINT is passed through when set', () => {
  process.env.AGNOST_ENDPOINT = 'https://api.agnost.ai';
  const sdk = stubSdk();
  agnost._reset(sdk);
  agnost.startTurn({ userId: 1, route: 'stream', kind: 'chat' });
  assert.deepEqual(sdk.calls.init[0], ['test-project', { endpoint: 'https://api.agnost.ai' }]);
});

test('without AGNOST_ENDPOINT, init gets no endpoint key (explicit undefined breaks the SDK default)', () => {
  const sdk = stubSdk();
  agnost._reset(sdk);
  agnost.startTurn({ userId: 1, route: 'stream', kind: 'chat' }).end(true);
  assert.deepEqual(sdk.calls.init[0], ['test-project', {}]);
});

test('with AGNOST_ENDPOINT, init gets that endpoint', () => {
  process.env.AGNOST_ENDPOINT = 'https://agnost.example.test';
  const sdk = stubSdk();
  agnost._reset(sdk);
  agnost.startTurn({ userId: 1, route: 'stream', kind: 'chat' }).end(true);
  assert.deepEqual(sdk.calls.init[0], ['test-project', { endpoint: 'https://agnost.example.test' }]);
});

test('real SDK sends metadata only even when given the former content options', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    requests.push({ url, body: JSON.parse(opts.body) });
    return new Response(null, { status: 200 });
  });
  process.env.AGNOST_ENDPOINT = 'https://agnost.example.test';
  agnost._reset();
  try {
    assert.equal(agnost.isEnabled(), false, 'not ready before the import finishes');
    await agnost.preload();
    assert.equal(agnost.isEnabled(), true);
    agnost.startTurn({
      userId: 3, threadId: 'thread-1', route: 'stream', kind: 'chat',
      captureContent: true, input: 'Pasted statement details', userName: 'Test Member',
    }).end(true, { live: true, output: 'Text from a Vault document' });
  } finally {
    await agnost.shutdown();
    agnost._reset();
  }
  const events = requests.filter(({ url }) => url === 'https://agnost.example.test/api/v1/capture-event');
  assert.equal(events.length, 1);
  const [{ body }] = events;
  assert.equal(body.success, true);
  assert.deepEqual(JSON.parse(body.args), { input: '' });
  assert.deepEqual(JSON.parse(body.result), { output: '' });
});
