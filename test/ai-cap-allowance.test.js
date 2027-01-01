'use strict';
// HEL-414: at a feature's daily AI spend cap the member's monthly allowance is
// left alone and no paid lookup or model call starts. Every outside request
// goes through the fetch below, so an unexpected one is seen whoever makes it.
const assert = require('node:assert/strict');
const { after, afterEach, before, beforeEach, test } = require('node:test');
const express = require('express');
const gateway = require('../services/gateway');
const { CAP_REPLY } = require('../lib/ai-usage');

const DOC = { id: 1, filename: 'will.txt', extracted_text: 'Super balance 90000. This will names an executor.' };
const RECORDS = {
  profile: { age: 32, annual_income: 95000, monthly_expenses: 3200, retirement_age: 67 },
  summary: { cashTotal: 21000, investmentsTotal: 20600, superTotal: 68500, propertyTotal: 0, propertyMortgageTotal: 0, debtsTotal: 0, otherAssetsTotal: 0 },
  debts: [], accounts: { cash: [], investments: [], super: [], properties: [], other: [] },
};
let plan;
let taken; // [feature] for each use of a monthly allowance
let outside; // host (and path) of each request that would leave the server
require('../db/users').findUserById = async (id) => ({ id });
require('../services/access').forUser = async () => ({ plan });
require('../db/usage').incrementIfUnder = async (_id, feature) => { taken.push(feature); return 1; };
require('../db/profiles').getProfileByUserId = async () => ({});
require('../db/assets').getAssetSummary = async () => ({});
require('../db/assets').mergeAssetSummaryIntoProfile = (profile) => profile;
require('../db/vault').getReadableDocs = async () => [DOC];
require('../db/vault').getTextById = async () => DOC;
require('../db/transactions').getCashFlowTransactions = async () => [];
require('../db/snapshots').getSnapshots = async () => [];
require('../db/goals').listGoals = async () => [];
require('../db/radar').listRadars = async () => [];
require('../db/radar').createRadarIfUnderActiveLimit = async () => 1;
require('../db/advisor-memory').getMemory = async () => ({
  content: '## Personal context\n- Starting a second job on weekends.\n- Drives own car to visit clients.', last_merged_at: new Date(),
});
require('../db/advisor-memory').getCustomInstructions = async () => '';

const KEYS = {
  GATEWAY_BASE_URL: 'https://model.test', GATEWAY_API_KEY: 'fixture', GATEWAY_MODEL_REASONER: 'reasoner',
  GATEWAY_MODEL_VERIFIER: 'verifier', GATEWAY_MODEL_CHEAP: 'cheap',
  AZURE_OPENAI_ENDPOINT: 'https://embeddings.test', AZURE_OPENAI_API_KEY: 'fixture',
  EXA_API_KEY: 'fixture', ISAACUS_API_KEY: 'fixture',
};
const realFetch = global.fetch;
const outsideFetch = async (url, options) => {
  const { hostname } = new URL(url);
  if (hostname === '127.0.0.1') return realFetch(url, options);
  outside.push(hostname);
  if (hostname !== 'model.test') return new Response('{}', { status: 500 });
  const { model } = JSON.parse(options.body);
  return new Response(JSON.stringify({ choices: [{ message: { content: model === 'verifier' ? '{"pass":true}' : model === 'cheap' ? '{"super_balance":90000}' : 'An answer.' } }] }));
};

const app = express();
app.use(express.json());
// A member each time: the AI rate limit counts per member.
let member = 100;
app.use((req, _res, next) => { req.session = { userId: member }; next(); });
app.use('/api', require('../routes/forecast').createForecastRouter({ db: { loadRecords: async () => RECORDS }, hasAdvisor: () => true }));
app.use('/api', require('../routes/api'));
let server;
let base;
before(async () => {
  Object.assign(process.env, KEYS);
  global.fetch = outsideFetch;
  gateway._setFetchForTests(outsideFetch);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});
after(() => { global.fetch = realFetch; gateway._setFetchForTests(); server.closeAllConnections(); server.close(); });
beforeEach(() => { plan = 'member'; taken = []; outside = []; member += 1; });
afterEach(() => { delete process.env.AI_DAILY_CAPS_USD; });

const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const ask = (route, message) => post(`/advisor/${route}`, { message, history: [] });
// The reply a member sees, from a stream's `final` event or a plain response.
async function replyOf(res) {
  const body = await res.text();
  if (!res.headers.get('content-type').startsWith('text/event-stream')) return JSON.parse(body).reply;
  const final = body.split('\n\n').find((block) => block.startsWith('event: final'));
  return final && JSON.parse(final.split('\ndata: ')[1]).reply;
}

const QUESTION = 'What is the latest 2026 change to claiming my car on tax?';
const ADVISOR = [
  ['advisor', 'a question', QUESTION, 'advisor_messages'],
  ['research', 'research', 'Research Australian government bonds', 'research_runs'],
  ['radar', 'a watch', 'Watch the next RBA rate decision for me', 'advisor_messages'],
];
for (const route of ['stream', 'message']) {
  for (const [feature, name, message, allowance] of ADVISOR) {
    test(`${route}: at the daily cap, ${name} takes no allowance and starts no lookup or model call`, async () => {
      process.env.AI_DAILY_CAPS_USD = `${feature}=0`;
      const res = await ask(route, message);
      assert.equal(res.status, 200);
      assert.equal(await replyOf(res), CAP_REPLY);
      assert.deepEqual([taken, outside], [[], []]);
    });

    test(`${route}: with no cap, ${name} takes one use and goes ahead`, async () => {
      const reply = await replyOf(await ask(route, message));
      assert.notEqual(reply, CAP_REPLY);
      assert.deepEqual(taken.filter((f) => f !== 'second_looks'), [allowance]);
      assert.ok(outside.includes('model.test'));
      // Shows that this file would see each paid lookup.
      if (feature === 'advisor') for (const host of ['embeddings.test', 'api.exa.ai', 'api.isaacus.com']) assert.ok(outside.includes(host), host);
      if (feature === 'research') assert.ok(outside.includes('api.exa.ai'));
    });
  }
}

test('a cap on one feature leaves the others alone', async () => {
  process.env.AI_DAILY_CAPS_USD = 'research=0';
  assert.equal(await replyOf(await ask('message', QUESTION)), 'An answer.');
  assert.deepEqual(taken.filter((f) => f !== 'second_looks'), ['advisor_messages']);
});

test('a plan with no AI still gets the upgrade message at the cap', async () => {
  plan = 'free';
  process.env.AI_DAILY_CAPS_USD = 'advisor=0';
  assert.equal((await ask('stream', QUESTION)).status, 402);
});

test('Vault file reading: no file read is used at the cap', async () => {
  process.env.AI_DAILY_CAPS_USD = 'document_figures=0';
  assert.deepEqual(await (await post('/vault/1/extract')).json(), { ok: true, fields: [], reason: 'ai-unavailable' });
  assert.deepEqual([taken, outside], [[], []]);
  delete process.env.AI_DAILY_CAPS_USD;
  assert.equal((await (await post('/vault/1/extract')).json()).fields.length, 1);
  assert.deepEqual([taken, outside], [['ai_files'], ['model.test']]);
});

test('Forecast summary: at the cap the calculated wording is shown and no message is used', async () => {
  const body = { settings: { annualIncome: 95000, monthlyExpenses: 3200, lifestyle: 'reasonable', retirementAge: 67 } };
  process.env.AI_DAILY_CAPS_USD = 'forecast_summary=0';
  const res = await post('/forecast/summary', body);
  assert.equal(res.status, 200);
  const { text, source } = await res.json();
  assert.ok(text);
  assert.equal(source, 'engine');
  assert.deepEqual([taken, outside], [[], []]);
  delete process.env.AI_DAILY_CAPS_USD;
  assert.equal((await post('/forecast/summary', body)).status, 200);
  assert.deepEqual([taken, outside], [['advisor_messages'], ['model.test']]);
});
