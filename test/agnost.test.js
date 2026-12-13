'use strict';
// Deterministic tests for services/agnost.js (HEL-225): advisor analytics
// metadata only by default, redacted text only when the caller allows it,
// consent-gated eligibility, a no-op without config, and never throw.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const agnost = require('../services/agnost');
const { POLICY_VERSION } = require('../lib/training-consent');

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

test('without captureContent, text passed in is still dropped', () => {
  const sdk = stubSdk();
  agnost._reset(sdk);
  agnost.startTurn({ userId: 3, route: 'stream', kind: 'chat', input: 'my question' })
    .end(true, { output: 'the reply' });
  assert.equal(sdk.calls.begin[0].input, '');
  assert.equal(sdk.calls.end[0].output, '');
});

test('captureContent sends redacted, length-capped text', () => {
  const sdk = stubSdk();
  agnost._reset(sdk);
  agnost.startTurn({
    userId: 3, route: 'stream', kind: 'chat', captureContent: true,
    input: 'Card 4111 1111 1111 1111, BSB 062-000, balance $12,345.67. Should I invest?',
  }).end(true, { output: 'With $5,000 spare you could ' + 'x'.repeat(5000) });
  const input = sdk.calls.begin[0].input;
  assert.ok(input.includes('Should I invest?'));
  assert.ok(!input.includes('4111'));
  assert.ok(!input.includes('062-000'));
  assert.ok(!input.includes('12,345'));
  assert.equal(sdk.calls.begin[0].properties.content, 'redacted');
  const output = sdk.calls.end[0].output;
  assert.ok(output.startsWith('With [amount] spare'));
  assert.equal(output.length, 4000);
});

function grant(granted = true) {
  return [{ scope: 'general', granted, policy_version: POLICY_VERSION, created_at: new Date(Date.now() - 60000) }];
}
const noBank = { listAccounts: async () => [], hasTransactions: async () => false };

test('canCaptureContent: opted in with no bank data = yes', async () => {
  agnost._reset(stubSdk());
  assert.equal(await agnost.canCaptureContent(1, { ...noBank, listConsents: async () => grant(true) }), true);
});

test('canCaptureContent: no consent row or opted out = no', async () => {
  agnost._reset(stubSdk());
  assert.equal(await agnost.canCaptureContent(1, { ...noBank, listConsents: async () => [] }), false);
  agnost._reset(stubSdk());
  assert.equal(await agnost.canCaptureContent(1, { ...noBank, listConsents: async () => grant(false) }), false);
});

test('canCaptureContent: bank data in play needs cdr consent = no', async () => {
  agnost._reset(stubSdk());
  assert.equal(await agnost.canCaptureContent(1, {
    listConsents: async () => grant(true), listAccounts: async () => [{ id: 9 }], hasTransactions: async () => false,
  }), false);
  agnost._reset(stubSdk());
  assert.equal(await agnost.canCaptureContent(1, {
    listConsents: async () => grant(true), listAccounts: async () => [], hasTransactions: async () => true,
  }), false);
});

test('canCaptureContent: Agnost off or a lookup error = no', async () => {
  delete process.env.AGNOST_PROJECT_ID;
  agnost._reset(stubSdk());
  assert.equal(await agnost.canCaptureContent(1, { ...noBank, listConsents: async () => grant(true) }), false);
  process.env.AGNOST_PROJECT_ID = 'test-project';
  agnost._reset(stubSdk());
  assert.equal(await agnost.canCaptureContent(1, { ...noBank, listConsents: async () => { throw new Error('db down'); } }), false);
});

test('cleanContent removes emails, phones, addresses and the member name', () => {
  const out = agnost.cleanContent(
    'Hi Jane Citizen, email jane@example.com or call 0412 345 678. I live at 12 Smith Street, Parramatta NSW 2150 and earn $90,000.',
    ['Jane', 'Citizen'],
  );
  for (const leak of ['Jane', 'Citizen', 'jane@example.com', '0412', 'Smith Street', '2150', '90,000']) {
    assert.ok(!out.includes(leak), `leaked ${leak}: ${out}`);
  }
  assert.ok(out.includes('[email]') && out.includes('[phone]') && out.includes('[address]') && out.includes('[name]'));
});

test('captureContent uses the member name for redaction', () => {
  const sdk = stubSdk();
  agnost._reset(sdk);
  agnost.startTurn({ userId: 3, route: 'stream', kind: 'chat', captureContent: true, input: 'I am Priya', userName: 'Priya Shah' })
    .end(true, { output: 'Thanks Priya Shah.' });
  assert.equal(sdk.calls.begin[0].input, 'I am [name]');
  assert.equal(sdk.calls.end[0].output, 'Thanks [name] [name].');
});

test('cleanContent catches self-introduced names', () => {
  assert.equal(agnost.cleanContent("I'm Jane Citizen, help"), "I'm [name], help");
  assert.equal(agnost.cleanContent('Hello, my name is Omar.'), 'Hello, my name is [name].');
  assert.equal(agnost.cleanContent('I am retiring soon'), 'I am retiring soon');
  assert.equal(agnost.cleanContent('My name is Omar Haddad, email omar@example.com.'), 'My name is [name], email [email].');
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

test('real SDK loads with import() (require() fails on Node 20 before 20.19)', async () => {
  agnost._reset();
  assert.equal(agnost.isEnabled(), false, 'not ready before the import finishes');
  await agnost.preload();
  assert.equal(agnost.isEnabled(), true);
  await agnost.shutdown();
  agnost._reset();
});
