'use strict';
// Add to Dashboard (HEL-379). It saved the widget, but a Home already open
// behind the chat never loaded it, and adding one that was already there still
// said "Added".

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stripTypeScriptTypes } = require('node:module');

const file = path.join(__dirname, '..', 'client', 'src', 'lib', 'widgets.functions.ts');
const tick = () => new Promise((r) => setTimeout(r, 5));
let copy = 0;

/** A fresh copy of the client module in a page whose server is `reply(method)`. */
async function page(t, reply) {
  const real = { fetch: globalThis.fetch, window: globalThis.window };
  t.after(() => { globalThis.fetch = real.fetch; globalThis.window = real.window; });
  globalThis.window = new EventTarget();
  globalThis.fetch = async (_url, init) => reply(init?.method || 'GET');
  const source = stripTypeScriptTypes(fs.readFileSync(file, 'utf8'))
    .replace(/import \{[^}]*\} from "@\/integrations\/api";/, 'const handleUnauthenticated = () => {};');
  return import('data:text/javascript,' + encodeURIComponent(source + '\n// ' + (copy += 1)));
}

const add = async (t, res) => {
  const lib = await page(t, () => res);
  let told = 0;
  window.addEventListener(lib.WIDGET_SAVED_EVENT, () => { told += 1; });
  return { result: await lib.addWidget('networth_composition', 'Net worth'), told };
};

test('a saved widget tells an open Home to load it', async (t) => {
  assert.deepEqual(await add(t, Response.json({ ok: true, id: '1', existed: false })), { result: 'added', told: 1 });
});

test('a widget already on Home is reported as such, not as added', async (t) => {
  assert.equal((await add(t, Response.json({ ok: true, id: '1', existed: true }))).result, 'exists');
});

test('a widget that failed to save tells Home nothing', async (t) => {
  assert.deepEqual(await add(t, new Response('{}', { status: 500 })), { result: 'failed', told: 0 });
});

test('the chat knows what is on Home, through adds and removals', async (t) => {
  let gets = 0;
  const { widgetsOnHome, addWidget, removeWidget } = await page(t, (method) => {
    if (method === 'GET') gets += 1;
    return Response.json(method === 'GET' ? { widgets: [{ id: 1, source: 'goals_summary' }] } : { ok: true });
  });
  assert.equal(widgetsOnHome.get(), null);
  const stop = [widgetsOnHome.subscribe(() => {}), widgetsOnHome.subscribe(() => {})];
  await tick();
  assert.deepEqual([...widgetsOnHome.get()], ['goals_summary']);
  await addWidget('cashflow_summary');
  assert.deepEqual([...widgetsOnHome.get()], ['goals_summary', 'cashflow_summary']);
  await removeWidget(1, 'goals_summary');
  assert.deepEqual([...widgetsOnHome.get()], ['cashflow_summary']);
  assert.equal(gets, 1, 'one load for every chart in the chat');
  stop.forEach((f) => f());
});

test('coming back to the tab notices a widget removed in another one', async (t) => {
  let list = [{ id: 1, source: 'goals_summary' }];
  const { widgetsOnHome } = await page(t, () => Response.json({ widgets: list }));
  const stop = widgetsOnHome.subscribe(() => {});
  await tick();
  list = [];
  window.dispatchEvent(new Event('focus'));
  await tick();
  assert.equal(widgetsOnHome.get().size, 0);
  stop();
});

test('a list that was overtaken by an add is loaded again', async (t) => {
  const saved = [];
  const { widgetsOnHome, addWidget } = await page(t, async (method) => {
    if (method === 'POST') { saved.push({ id: 1, source: 'goals_summary' }); return Response.json({ ok: true }); }
    const widgets = [...saved];
    await new Promise((r) => setTimeout(r, 10));
    return Response.json({ widgets });
  });
  const stop = widgetsOnHome.subscribe(() => {});
  await addWidget('goals_summary');
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual([...widgetsOnHome.get()], ['goals_summary']);
  stop();
});

test('the server says whether the widget was there, and keeps different ones', async (t) => {
  const { pool } = require('../db/auth');
  const rows = [];
  let title;
  const query = async (sql, [user, source, name] = []) => {
    if (/^\s*INSERT/.test(sql)) title = name;
    if (/^\s*INSERT/.test(sql)) { rows.push({ id: String(rows.length + 1), user, source }); return { rows: rows.slice(-1) }; }
    return { rows: rows.filter((r) => r.user === user && r.source === source) };
  };
  t.mock.method(pool, 'connect', async () => ({ query, release() {} }));
  const { addWidget } = require('../db/widgets');
  assert.deepEqual(await addWidget(1, 'goals_summary', 'Goals'), { id: '1', existed: false });
  assert.deepEqual(await addWidget(1, 'goals_summary', 'My goals'), { id: '1', existed: true });
  assert.deepEqual(await addWidget(1, 'cashflow_summary', 'Cash'), { id: '2', existed: false });
  assert.deepEqual(await addWidget(2, 'goals_summary', 'Goals'), { id: '3', existed: false });
  await addWidget(2, 'net_worth_trend', { not: 'text' });
  assert.equal(title, null);
});
