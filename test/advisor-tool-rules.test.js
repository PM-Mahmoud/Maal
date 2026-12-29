'use strict';
// The tool-calling checklist in specs/silvia-parity-tier3.md (HEL-300, HEL-316):
// the parts no other test covers. Deterministic: fetch and the database are stubs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
for (const k of Object.keys(process.env)) if (/^(AZURE_OPENAI|ANTHROPIC|GROQ|AI_|GATEWAY_|LLM_|DATABASE_URL)/.test(k)) delete process.env[k];
Object.assign(process.env, { GATEWAY_BASE_URL: 'https://model.example.invalid', GATEWAY_API_KEY: 'fixture', GATEWAY_MODEL: 'reasoner', GATEWAY_MODEL_VERIFIER: 'verifier' });
const gateway = require('../services/gateway');
const pool = require('../db/pool');
const calculators = require('../services/advisor-calculators');
const { definitions } = require('../lib/advisor-calculators');

const growth = (id, extra) => ({ id, type: 'function', function: { name: 'growth_scenario', arguments: '{"years":2,"annualReturnPercent":0}', ...extra } });

test('step limit: one round of tools, two calls at most, and the next model call gets no tools', async (t) => {
  t.mock.method(require('../services/embeddings'), 'hasEmbeddings', () => false);
  const ran = [];
  const forAccount = calculators.forAccount;
  t.mock.method(calculators, 'forAccount', (...a) => {
    const real = forAccount(...a);
    return { ...real, run: (name, args) => { ran.push(name); return real.run(name, args); } };
  });
  const sent = [];
  gateway._setFetchForTests(async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    // The model asks for tools every time it can, and even when it can't.
    const message = body.model === 'verifier' ? { content: '{"pass":true}' } : {
      content: body.tools ? null : 'Done.',
      tool_calls: [growth('a', { arguments: `{"years":${' '.repeat(4000)}2}` }), growth('b'), growth('b'), growth('c'), growth('d'), growth('e')],
    };
    return new Response(JSON.stringify({ choices: [{ message }] }));
  });
  t.after(() => gateway._setFetchForTests(null));
  const { reply } = await require('../services/advisor').chatRich({ id: 45 }, { cash_savings: 1000 }, null, [{ role: 'user', content: 'Grow my savings for two years' }], [], {});
  assert.equal(reply, 'Done.');
  assert.deepEqual(ran, ['growth_scenario', 'growth_scenario']);
  assert.deepEqual(sent.map((b) => [b.model, Boolean(b.tools)]), [['reasoner', true], ['reasoner', false], ['verifier', false]]);
  assert.deepEqual(sent[1].messages.filter((m) => m.role === 'tool').map((m) => m.tool_call_id), ['b', 'c'], 'an oversized or repeated call is never run');
});

test('tools that run by themselves only read, and none takes a member id', async (t) => {
  const sql = [];
  t.mock.method(pool, 'query', async (text, values) => { sql.push(text); assert.deepEqual(values, [45]); return { rows: [] }; });
  const inputs = {
    tax_brackets: {}, super_tax_scenario: { additionalContribution: 1000 }, income_tax_estimate: { annualIncome: 90000 },
    help_repayment: { repaymentIncome: 90000 }, stamp_duty_estimate: { state: 'NSW', price: 700000 }, debt_payoff: {},
    growth_scenario: { years: 2, annualReturnPercent: 5 },
  };
  // A new tool must be added here, so that someone decides whether it only reads.
  assert.deepEqual(definitions.map((d) => d.name).sort(), Object.keys(inputs).sort());
  for (const { name, parameters } of definitions) {
    assert.equal(parameters.additionalProperties, false);
    assert.doesNotMatch(Object.keys(parameters.properties).join(' '), /user|member|account|email|id\b/i);
    const run = calculators.forAccount(45, { annual_income: 90000 }).run;
    await run(name, inputs[name]);
    await assert.rejects(run(name, { ...inputs[name], userId: 46 }), /Unexpected calculation input/);
  }
  assert.ok(sql.length > 0 && sql.every((q) => /^\s*SELECT\b/i.test(q)), 'reads only');
});

test('an unknown tool is refused before anything runs', async (t) => {
  const query = t.mock.method(pool, 'query', async () => ({ rows: [] }));
  for (const name of ['delete_goal', 'constructor', '']) await assert.rejects(calculators.forAccount(45, {}).run(name, {}), /Unknown calculator/);
  assert.equal(query.mock.callCount(), 0);
});

test('the watch tool writes nothing unless it is called exactly once', async (t) => {
  const radar = require('../db/radar');
  t.mock.method(radar, 'listRadars', async () => []);
  const write = t.mock.method(radar, 'createRadarIfUnderActiveLimit', async () => '1');
  const call = (id) => ({ id, type: 'function', function: { name: 'create_radar_watch', arguments: '{}' } });
  t.after(() => gateway._setFetchForTests(null));
  for (const [calls, writes] of [[[call('a'), call('b')], 0], [[call('a')], 1]]) {
    gateway._setFetchForTests(async () => new Response(JSON.stringify({ choices: [{ message: { content: '', tool_calls: calls } }] })));
    await require('../services/advisor-radar').runWatchTool({ userId: 45, prompt: 'a fall in NVDA', limit: 10, meter: async () => true });
    assert.equal(write.mock.callCount(), writes);
  }
});

test('no other file hands tools to a model', () => {
  const root = path.join(__dirname, '..');
  const files = ['services', 'routes', 'lib', 'db'].flatMap((dir) => fs.readdirSync(path.join(root, dir), { recursive: true }).map((f) => `${dir}/${f}`));
  const users = files.filter((f) => f.endsWith('.js') && f !== 'services/gateway.js'
    && /\bcomplete(?:As)?\([\s\S]{0,900}?\btools\b/.test(fs.readFileSync(path.join(root, f), 'utf8')));
  assert.deepEqual(users.sort(), ['services/advisor-radar.js', 'services/advisor.js'], 'a new one needs its own line in the tool-calling checklist');
});
