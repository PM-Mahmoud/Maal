'use strict';
// A question is saved as it is asked (client/src/lib/advisor.functions.ts), so
// however the answer ends, the caller must know whether that save worked before
// the question can be asked again. Otherwise it is saved twice (HEL-370).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stripTypeScriptTypes } = require('node:module');

const lib = path.join(__dirname, '..', 'client', 'src', 'lib');

/** The real module, with its two browser-only imports replaced. */
async function load() {
  const source = stripTypeScriptTypes(fs.readFileSync(path.join(lib, 'advisor.functions.ts'), 'utf8'))
    .replace('"@/lib/usage-limit.mjs"', JSON.stringify('file://' + path.join(lib, 'usage-limit.mjs')))
    .replace(/import \{[^}]*\} from "@\/integrations\/api";/, 'const advisorDraftKey = () => "", handleUnauthenticated = () => {};');
  return import('data:text/javascript,' + encodeURIComponent(source));
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Ask with a question save that takes 40 ms. `answer` replies to the advisor call. */
async function ask(answer, { signal, saveFails = false } = {}) {
  const { sendAdvisorMessage } = await load();
  const events = [];
  const saves = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith('/messages')) return answer(init);
    saves.push(JSON.parse(init.body).messages.map((m) => m.role));
    if (saves.length > 1) return json(200, { thread: { id: '1' }, messageIds: ['8'] });
    await new Promise((r) => setTimeout(r, 40));
    return saveFails ? json(500, {}) : json(200, { thread: { id: '1' }, messageIds: ['7'] });
  };
  try {
    const result = await sendAdvisorMessage({ threadId: '1', content: 'How is my super?' }, {
      signal, history: [], onQuestionSaved: (_thread, id) => events.push('saved ' + id),
    });
    events.push('ended');
    return { result, events, saves };
  } finally { globalThis.fetch = realFetch; }
}

test('a stop waits to hear that the question was saved', async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 5);
  const { result, events, saves } = await ask((init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  }), { signal: stop.signal });
  assert.equal(result.aborted, true);
  assert.deepEqual(events, ['saved 7', 'ended']);
  assert.deepEqual(saves, [['user']]);
});

test('so does an answer that fails at once', async () => {
  for (const status of [429, 503]) {
    const { result, events, saves } = await ask(() => json(status, { error: 'Busy' }));
    assert.equal(result.failed, true);
    assert.deepEqual(events, ['saved 7', 'ended']);
    assert.deepEqual(saves, [['user']]);
  }
});

test('an answer is saved after its question, or with it when that save failed', async () => {
  const answer = () => json(200, { reply: 'Fine', live: false });
  assert.deepEqual((await ask(answer)).saves, [['user'], ['assistant']]);
  assert.deepEqual((await ask(answer, { saveFails: true })).saves, [['user'], ['user', 'assistant']]);
});
