'use strict';
// A page left open overnight moves on to the new day (client/src/lib/today.mjs).
const assert = require('node:assert/strict');
const test = require('node:test');

function fakeWindow() {
  const win = new EventTarget();
  win.document = new EventTarget();
  win.timers = new Map();
  win.setInterval = (fn) => { win.timers.set(1, fn); return 1; };
  win.clearInterval = (id) => win.timers.delete(id);
  return win;
}

test('today changes once when the local day does, and not before', async () => {
  const { createTodayStore } = await import('../client/src/lib/today.mjs');
  const win = fakeWindow();
  let clock = new Date(2026, 11, 31, 21, 0);
  const store = createTodayStore(win, () => clock);
  let told = 0;
  const stop = store.subscribe(() => { told += 1; });
  const opened = store.get();

  clock = new Date(2026, 11, 31, 23, 59);
  win.timers.get(1)();
  assert.equal(store.get(), opened, 'the same Date all day, so pages do not re-render');
  assert.equal(told, 0);

  clock = new Date(2027, 0, 1, 0, 1);
  win.timers.get(1)();
  win.dispatchEvent(new Event('focus'));
  assert.equal(told, 1);
  assert.equal(store.get().getFullYear(), 2027);

  // A sleeping computer runs no timers: coming back to the tab is enough.
  clock = new Date(2027, 0, 2, 7, 0);
  win.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(told, 2);
  assert.equal(store.get().getDate(), 2);

  // One page re-rendering first must not stop the others hearing about the new day.
  clock = new Date(2027, 0, 3, 0, 1);
  store.get();
  win.timers.get(1)();
  assert.equal(told, 3);

  stop();
  assert.equal(win.timers.size, 0);
  clock = new Date(2027, 0, 4, 7, 0);
  assert.equal(store.get().getDate(), 4, 'a page opened later starts on the right day');
  assert.equal(told, 3);
});
