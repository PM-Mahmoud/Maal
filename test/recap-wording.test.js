'use strict';
// The AI-written weekly recap (HEL-413): what is sent, which answers are kept,
// and that every figure a member reads is worked out here. No network, no database.

const test = require('node:test');
const assert = require('node:assert');
const { buildWeeklyRecap } = require('../lib/weekly-recap');
const { GROUPS } = require('../lib/transaction-categories');
const { recapFacts, recapMessages, parseWording, explainDrop, applyWording, rough } = require('../lib/recap-wording');
const { createRecapWriter, mode } = require('../services/weekly-recap-wording');
const { CAP_REACHED } = require('../lib/ai-usage');

const NOW = new Date('2026-11-18T23:00:00Z'); // the week of 9 to 15 November
const NIGHT = new Date('2026-11-15T15:30:00Z'); // 2:30am Monday 16 November in Sydney
const spend = (day, amount, group, description = 'ZEPHYR CAFE 4417') => ({ post_date: day, amount: String(-amount), category_group: group, description });
const pay = (day, amount) => ({ post_date: day, amount: String(amount), category_group: 'Income', description: 'ACME PTY LTD SALARY' });
const ROWS = {
  snapshots: [{ snap_date: '2026-11-08', net_worth: '148200' }, { snap_date: '2026-11-15', net_worth: '149735' }],
  transactions: [
    pay('2026-11-12', 1840), spend('2026-11-10', 212.4, 'Food & Dining'), spend('2026-11-11', 88, 'Auto & Transport'), spend('2026-11-13', 64.9, 'Shopping'),
    spend('2026-11-03', 171, 'Food & Dining'), spend('2026-11-04', 340, 'Shopping'),
  ],
};
const GOOD = {
  net_worth: { title: 'Your net worth moved up', body: 'Your net worth is {net_worth_change}, which brings it to {net_worth}.' },
  spending: { title: 'Food & Dining led a quieter week', body: 'You spent {spent}, {spent_change} than the week before. Food & Dining was the biggest part at {food_dining}.' },
  cash_flow: { title: 'You finished the week ahead', body: '{money_in} came in and {money_out} went out, so you ended {net}.' },
};
const facts = recapFacts({ now: NOW, ...ROWS });
const answer = (changes = {}) => JSON.stringify({ ...GOOD, ...changes });
const kept = (key, change, f = facts) => Boolean(parseWording(JSON.stringify({ [key]: { ...GOOD[key], ...change } }), f)?.[key]);
const quiet = async (fn) => {
  const saved = [console.log, console.error];
  console.log = () => {}; console.error = () => {};
  try { return await fn(); } finally { [console.log, console.error] = saved; }
};

test('the figures a member reads are exact and their own', () => {
  const recap = applyWording(buildWeeklyRecap({ now: NOW, ...ROWS, goals: [] }), parseWording(answer(), facts), facts);
  assert.strictEqual(recap.aiWritten, true);
  assert.deepStrictEqual(recap.netWorth.copy.body, ['Your net worth is up $1,535, which brings it to $149,735.']);
  assert.deepStrictEqual(recap.spending.copy.body, ['You spent $365, $146 less than the week before. Food & Dining was the biggest part at $212.']);
  assert.deepStrictEqual(recap.cashFlow.copy.body, ['$1,840 came in and $365 went out, so you ended $1,475 ahead.']);
});

test('the prompt holds rounded figures and no name, shop, custom category or date', () => {
  const rows = { ...ROWS, transactions: [...ROWS.transactions, spend('2026-11-12', 30, 'Dr Okafor sessions')] };
  const text = recapMessages(recapFacts({ now: NOW, ...rows })).map((m) => m.content).join('\n');
  for (const secret of ['ZEPHYR', 'ACME', 'Okafor', '2026', 'November', '149,735', '1,535', '212', '1,840']) assert.ok(!text.includes(secret), secret);
  assert.ok(text.includes('{net_worth_change} reads as "up $1,500"'));
  assert.deepStrictEqual([1284.5, 96.4, 7.2, 0, 149735].map(rough), ['$1,300', '$96', '$7', '$0', '$150,000']);
});

test('a section with a figure, a wrong direction, advice or a made-up reason is dropped', () => {
  for (const [key, change] of [
    ['spending', { body: 'You spent $365 this week.' }],
    ['spending', { body: 'You spent {spent}, half of what you usually do.' }],
    ['spending', { body: 'You spent {spent} on coffee and {rent} on rent.' }],
    ['spending', { body: 'A good week for your wallet.' }],
    ['spending', { body: 'You spent {spent}. You should keep it going.' }],
    ['spending', { body: 'You spent {spent} because you ate at home.' }],
    ['spending', { title: 'Spending rose this week' }],
    ['spending', { body: 'Spending climbed to {spent}.' }],
    ['spending', { body: 'You spent {spent}, with {food_dining} of it on eating out.' }],
    ['spending', { body: 'You spent {spent}. Shopping was the biggest part at {shopping}.' }],
    ['spending', { title: 'Shopping led the week' }],
    ['spending', { title: 'You spent {spent}' }],
    ['spending', { body: 'You spent {spent}. <b>Well done</b>' }],
    ['spending', { body: 'You spent {spent}. ' + 'It was a week. '.repeat(30) }],
    ['spending', { body: ['{spent}'] }],
    ['spending', { body: 'You spent {constructor}.' }],
    ['net_worth', { title: 'Your net worth dipped' }],
    ['cash_flow', { title: 'You fell behind this week' }],
    // Found in review: a figure in words, a wrong direction, a figure in the wrong place.
    ['spending', { body: 'You spent {spent}, about fifty dollars a day.' }],
    ['spending', { body: 'You spent {spent}, and hundreds went on food.' }],
    ['spending', { body: 'You spent {spent}. Food & Dining came to {shopping} and Shopping to {food_dining}.' }],
    ['spending', { body: 'Food & Dining came to {spent}.' }],
    ['spending', { title: 'A bigger week for spending' }],
    ['net_worth', { title: 'Your net worth held steady' }],
    ['net_worth', { title: 'Your net worth shrank' }],
    ['net_worth', { body: 'Your net worth was unchanged at {net_worth}.' }],
    ['cash_flow', { title: 'More went out than came in' }],
    ['cash_flow', { body: 'You spent {money_in} and earned {money_out}.' }],
    ['cash_flow', { body: '{money_out} came in and {money_in} went out.' }],
  ]) assert.strictEqual(kept(key, change), false, JSON.stringify(change));
  assert.strictEqual(kept('spending', {}), true);
});

// Found in the first run against Claude (3 January 2027).
test('the plain cash flow titles pass only in their own direction, and the prompt example passes', () => {
  const behind = recapFacts({ now: NOW, transactions: [pay('2026-11-12', 900), spend('2026-11-09', 1150, 'Housing')] });
  assert.strictEqual(kept('cash_flow', { title: 'More came in than went out' }), true);
  assert.strictEqual(kept('cash_flow', { title: 'More went out than came in this week' }, behind), true);
  assert.strictEqual(kept('cash_flow', { title: 'More came in than went out' }, behind), false);
  const system = recapMessages(facts)[0].content;
  const example = system.split('\n').find((l) => l.startsWith('{"net_worth"'));
  assert.deepStrictEqual(Object.keys(parseWording(example, facts)), ['net_worth', 'spending', 'cash_flow']);
});

test('a dropped section says why, and cents show as two digits', () => {
  const raw = JSON.stringify({ net_worth: { title: 'Your net worth rose', body: 'Your net worth is {net_worth_change}, an increase of {net_worth_percent}.' } });
  assert.match(explainDrop(raw, 'net_worth', facts).problem, /movement word/);
  assert.match(explainDrop(raw, 'spending', facts).problem, /no answer/);
  assert.strictEqual(explainDrop(answer(), 'spending', facts).problem, null);
  const first = recapFacts({ now: NOW, transactions: [spend('2026-11-10', 54.2, 'Food & Dining')] });
  assert.strictEqual(first.sections.spending.values.spent, '$54.20');
  assert.ok(first.sections.spending.lines.some((l) => l.includes('only category')));
});

test('only the failed section falls back, and rubbish answers give nothing', () => {
  const wording = parseWording(answer({ spending: { title: 'Big spender', body: 'You spent $9,999.' } }), facts);
  assert.deepStrictEqual(Object.keys(wording), ['net_worth', 'cash_flow']);
  const plain = buildWeeklyRecap({ now: NOW, ...ROWS, goals: [] });
  const recap = applyWording(plain, wording, facts);
  assert.deepStrictEqual(recap.spending, plain.spending);
  assert.deepStrictEqual(recap.goals, plain.goals);
  for (const raw of [null, '', 'Sorry, I cannot help.', '{"spending": ', '[]', '{"spending": null}', '{"__proto__": {"title": "x", "body": "{spent}"}}']) assert.strictEqual(parseWording(raw, facts), null);
});

test('with no earlier week nothing is compared, and an empty week has no facts', () => {
  const first = recapFacts({ now: NOW, snapshots: [], transactions: [spend('2026-11-10', 54.2, 'Food & Dining')] });
  assert.deepStrictEqual(Object.keys(first.sections), ['spending']);
  assert.ok(!('spent_change' in first.sections.spending.values));
  assert.strictEqual(kept('spending', { title: 'A quieter week' , body: 'You spent {spent}.' }, first), false);
  assert.strictEqual(kept('spending', { title: 'Your week in spending', body: 'You spent {spent}.' }, first), true);
  assert.strictEqual(recapFacts({ now: NOW }), null);
});

test('saved words are tied to the facts: small changes keep them, larger ones do not', () => {
  const withExtra = (amount) => recapFacts({ now: NOW, ...ROWS, transactions: [...ROWS.transactions, spend('2026-11-15', amount, 'Travel & Lifestyle')] }).hash;
  assert.strictEqual(recapFacts({ now: NOW, ...ROWS, transactions: [...ROWS.transactions].reverse() }).hash, facts.hash);
  assert.strictEqual(withExtra(0.4), facts.hash);
  assert.notStrictEqual(withExtra(250), facts.hash);
});

test('every category we can name gets its own placeholder that passes the checks', () => {
  const names = Array.isArray(GROUPS) ? GROUPS : Object.keys(GROUPS);
  let checked = 0;
  for (const name of names) {
    const f = recapFacts({ now: NOW, transactions: [spend('2026-11-10', 50, name)] });
    const token = Object.keys(f?.sections.spending?.groups || {})[0];
    if (!token) continue; // income and transfers are not spending
    checked += 1;
    assert.strictEqual(kept('spending', { title: 'Your week in spending', body: `You spent {spent}. ${name} was the biggest part at {${token}}.` }, f), true, name);
  }
  assert.ok(checked >= 12, String(checked));
});

// ─── The nightly run ───────────────────────────────────────────────────────

function harness({ env = { WEEKLY_RECAP_AI: 'batch' }, users = [{ id: 1 }], rows = ROWS, batch = {}, now = NIGHT, saveFails = 0 } = {}) {
  const calls = { sent: [], live: [], removed: [], results: 0, status: [], finished: [], released: [], reported: [], runs: [] };
  const state = { now, rows, requests: new Map(), batches: [], claimed: false };
  const db = {
    claimBatch: async () => state.batches.shift() || null,
    claimRun: async () => { if (state.claimed) return null; state.claimed = true; return { id: 7, afterUserId: 0, lastTry: true }; },
    membersAfter: async () => users,
    setPageEnd: async () => {},
    setRun: async (id, status, batchId) => { if (batchId && saveFails-- > 0) throw new Error('blip'); calls.status.push(status); if (batchId) calls.runs.push(batchId); },
    startRequest: async (r) => { state.requests.set(r.requestId, { user_id: r.userId, request_hash: r.factsHash }); return true; },
    openRequest: async (id) => state.requests.get(id) || null,
    finishRequest: async (id, wording) => { calls.finished.push(wording); },
    releaseRequests: async (id) => { calls.released.push(id); },
    removeOld: async () => {},
    releaseUnsent: async () => {},
    getWording: async () => state.saved || null,
  };
  const gateway = {
    batches: {
      single: async (messages, opts) => { calls.live.push(opts); if (batch.liveError) throw batch.liveError; return answer(); },
      available: () => batch.available !== false,
      send: async (items) => { if (batch.sendError) throw batch.sendError; calls.sent.push(items); return 'msgbatch_1'; },
      status: async () => batch.status || 'ended',
      results: async () => { calls.results += 1; return new Map([...state.requests.keys()].map((id) => [id, batch.answer === undefined ? answer() : batch.answer])); },
      remove: async (id) => { calls.removed.push(id); if (batch.removeError) throw batch.removeError; },
    },
  };
  const writer = createRecapWriter({
    env, db, gateway, retryWaits: [1, 1, 1], now: () => state.now, hasAccess: (u) => !u.paywalled,
    rowsFor: async (id) => { if (id === 'broken') throw new Error('unreadable'); return state.rows; }, report: (e, step) => calls.reported.push(step),
  });
  return { calls, state, writer, tick: () => quiet(writer.tick) };
}

test('at night one batch goes out for members with access, under random ids', async () => {
  const h = harness({ users: [{ id: 1 }, { id: 2, paywalled: true }, { id: 'broken' }, { id: 4 }] });
  await h.tick();
  assert.strictEqual(h.calls.sent.length, 1);
  assert.deepStrictEqual([...h.state.requests.values()].map((r) => r.user_id), [1, 4]);
  for (const item of h.calls.sent[0]) assert.match(item.id, /^[0-9a-f-]{36}$/);
  assert.deepStrictEqual([h.calls.status, h.calls.runs, h.calls.live.length], [['sent'], ['msgbatch_1'], 0]);
});

test('a finished batch is checked, saved and deleted, at any hour', async () => {
  const h = harness();
  await h.tick();
  h.state.now = new Date('2026-11-16T03:00:00Z'); // 2pm
  h.state.batches.push({ id: 7, status: 'sent', batchId: 'msgbatch_1' });
  await h.tick();
  assert.deepStrictEqual(h.calls.finished, [GOOD]);
  assert.deepStrictEqual(h.calls.removed, ['msgbatch_1']);
  assert.deepStrictEqual(h.calls.status, ['sent', 'collected', 'done']);
});

test('an answer is not saved when it failed, or when the figures changed since', async () => {
  for (const change of [{ batch: { answer: null } }, { batch: { answer: '{"spending":{"title":"Hi","body":"You spent $5."}}' } }, { later: { snapshots: [], transactions: ROWS.transactions } }]) {
    const h = harness({ batch: change.batch });
    await h.tick();
    if (change.later) h.state.rows = change.later;
    h.state.batches.push({ id: 7, status: 'sent', batchId: 'msgbatch_1' });
    await h.tick();
    assert.deepStrictEqual(h.calls.finished, [null]);
    assert.deepStrictEqual(h.calls.removed, ['msgbatch_1']);
  }
});

test('a batch that could not be deleted is tried again without reading it twice', async () => {
  const h = harness({ batch: { removeError: new Error('503') } });
  await h.tick();
  h.state.batches.push({ id: 7, status: 'sent', batchId: 'msgbatch_1' });
  await h.tick();
  h.state.batches.push({ id: 7, status: 'collected', batchId: 'msgbatch_1' });
  await h.tick();
  assert.deepStrictEqual([h.calls.results, h.calls.removed.length], [1, 2]);
  assert.ok(!h.calls.status.includes('done'));
  assert.deepStrictEqual(h.calls.reported, ['collect', 'collect']);
});

test('a database blip after sending does not lose the batch or send it twice', async () => {
  const h = harness({ saveFails: 3 });
  await h.tick();
  assert.deepStrictEqual([h.calls.sent.length, h.calls.status, h.calls.runs], [1, ['sent'], ['msgbatch_1']]);
});

test('a restart after reading a batch frees the members it did not save', async () => {
  const h = harness();
  h.state.now = NOW;
  h.state.batches.push({ id: 7, status: 'collected', batchId: 'msgbatch_1' });
  await h.tick();
  assert.deepStrictEqual([h.calls.released, h.calls.removed, h.calls.results, h.calls.status], [[7], ['msgbatch_1'], 0, ['done']]);
});

test('a running batch is left alone, and one that is gone frees its members', async () => {
  for (const [status, released, end] of [['running', 0, 'sent'], ['gone', 1, 'done']]) {
    const h = harness({ batch: { status } });
    await h.tick();
    h.state.batches.push({ id: 7, status: 'sent', batchId: 'msgbatch_1' });
    await h.tick();
    assert.deepStrictEqual([h.calls.released.length, h.calls.status.at(-1), h.calls.results, h.calls.removed.length], [released, end, 0, 0]);
  }
});

test('a page that could not be sent is freed for another try; the spend cap raises no alarm', async () => {
  for (const [error, reported] of [[new Error('500'), ['send']], [Object.assign(new Error('cap'), { code: CAP_REACHED }), []]]) {
    const h = harness({ batch: { sendError: error } });
    await h.tick();
    assert.deepStrictEqual([h.calls.status, h.calls.released, h.calls.reported], [['failed'], [7], reported]);
  }
});

test('nothing is sent by day, when off, or without a direct Claude key', async () => {
  for (const o of [{ now: NOW }, { env: { WEEKLY_RECAP_AI: 'off' } }, { batch: { available: false } }]) {
    const h = harness(o);
    await h.tick();
    assert.deepStrictEqual([h.calls.sent.length, h.calls.live.length, h.state.claimed], [0, 0, false]);
  }
});

test('a normal call that fails gives the page another try', async () => {
  const h = harness({ env: {}, batch: { liveError: new Error('529') } });
  await h.tick();
  assert.deepStrictEqual([h.calls.finished, h.calls.released, h.calls.status, h.calls.reported], [[], [7], ['failed'], ['send']]);
});

test('by default it uses normal calls and no batch', async () => {
  const h = harness({ env: {} });
  await h.tick();
  assert.deepStrictEqual([h.calls.sent.length, h.calls.live.map((o) => o.feature)], [0, ['weekly_recap']]);
  assert.deepStrictEqual([h.calls.finished, h.calls.status], [[GOOD], ['done']]);
});

test('a setting nobody recognises stops sending', () => {
  assert.deepStrictEqual([undefined, 'BATCH', ' live ', 'false', '0', 'none'].map((v) => mode({ WEEKLY_RECAP_AI: v })), ['live', 'batch', 'live', 'off', 'off', 'off']);
});

test('the recap shows saved words, and today’s version without them, when off or on an error', async () => {
  const plain = buildWeeklyRecap({ now: NOW, ...ROWS, goals: [] });
  const h = harness();
  assert.deepStrictEqual(await h.writer.withWording(1, plain, ROWS, NOW), { ...plain, aiWritten: false });
  h.state.saved = GOOD;
  assert.strictEqual((await h.writer.withWording(1, plain, ROWS, NOW)).spending.copy.title, GOOD.spending.title);
  const off = harness({ env: { WEEKLY_RECAP_AI: 'off' } });
  off.state.saved = GOOD;
  assert.strictEqual((await off.writer.withWording(1, plain, ROWS, NOW)).aiWritten, false);
  const down = createRecapWriter({ env: {}, db: { getWording: async () => { throw new Error('down'); } } });
  assert.strictEqual((await quiet(() => down.withWording(1, plain, ROWS, NOW))).aiWritten, false);
});
