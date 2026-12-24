'use strict';
// Add to Dashboard saved the widget, but a Home that was already open behind
// the chat never loaded it, so it looked like nothing happened (HEL-379).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stripTypeScriptTypes } = require('node:module');

const file = path.join(__dirname, '..', 'client', 'src', 'lib', 'widgets.functions.ts');

/** Add a widget against a server that answers `status`; returns what the page was told. */
async function add(status) {
  const source = stripTypeScriptTypes(fs.readFileSync(file, 'utf8'))
    .replace(/import \{[^}]*\} from "@\/integrations\/api";/, 'const handleUnauthenticated = () => {};');
  const { addWidget, WIDGET_SAVED_EVENT } = await import('data:text/javascript,' + encodeURIComponent(source));
  const real = { fetch: globalThis.fetch, window: globalThis.window };
  let told = 0;
  globalThis.window = new EventTarget();
  globalThis.window.addEventListener(WIDGET_SAVED_EVENT, () => { told += 1; });
  globalThis.fetch = async () => new Response('{}', { status });
  try { return { ok: await addWidget('networth_composition', 'Net worth'), told }; }
  finally { globalThis.fetch = real.fetch; globalThis.window = real.window; }
}

test('a saved widget tells an open Home to load it', async () => {
  assert.deepEqual(await add(200), { ok: true, told: 1 });
});

test('a widget that failed to save does not', async () => {
  assert.deepEqual(await add(500), { ok: false, told: 0 });
});
