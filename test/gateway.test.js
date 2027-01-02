'use strict';
// Deterministic tests for services/gateway.js — role resolution, provider
// adapters, and the verify-and-revise pass. No network: fetch is stubbed.
// Includes the advisor-eval case from the spec: the verifier must catch a
// planted wrong SG rate and trigger exactly one revision round.

const assert = require('assert');

// Fixture env BEFORE requiring the module (config is read per call, but be safe)
process.env.AZURE_OPENAI_ENDPOINT = 'https://unit-test.openai.azure.com';
process.env.AZURE_OPENAI_API_KEY = 'azure-test-key';
process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-test';
process.env.ANTHROPIC_API_KEY = 'anthropic-test-key';
delete process.env.ANTHROPIC_MODEL;
delete process.env.ANTHROPIC_REASONER_MODEL;
delete process.env.ANTHROPIC_CHEAP_MODEL;
delete process.env.GATEWAY_BASE_URL;
delete process.env.GATEWAY_API_KEY;
delete process.env.AI_API_KEY;
delete process.env.LLM_MODEL_STRONG;

const gateway = require('../services/gateway');

let passed = 0;
let failed = 0;

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { console.log(`  ✓ ${name}`); passed++; })
    .catch(e => { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; });
}

function okJson(payload) {
  return { ok: true, json: async () => payload, text: async () => JSON.stringify(payload) };
}
function openaiReply(text) {
  return okJson({ choices: [{ message: { content: text } }] });
}
function anthropicReply(text) {
  return okJson({ content: [{ type: 'text', text }] });
}

async function main() {
  // ─── Role resolution ────────────────────────────────────────────────────────
  console.log('\nrole resolution');

  await test('reasoner → Azure, cheap → Claude Haiku, verifier → Anthropic claude-sonnet-5', () => {
    assert.strictEqual(gateway.resolveRole('reasoner').kind, 'azure');
    const cheap = gateway.resolveRole('cheap');
    assert.strictEqual(cheap.kind, 'anthropic');
    assert.strictEqual(cheap.model, 'claude-haiku-5-5');
    const v = gateway.resolveRole('verifier');
    assert.strictEqual(v.kind, 'anthropic');
    assert.strictEqual(v.model, 'claude-sonnet-5');
  });

  await test('graceful degradation: no ANTHROPIC_API_KEY → verifier falls back to Azure, others unaffected', () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      assert.strictEqual(gateway.resolveRole('verifier').kind, 'azure');
      assert.strictEqual(gateway.hasAnyProvider(), true);
      const savedAzure = process.env.AZURE_OPENAI_API_KEY;
      delete process.env.AZURE_OPENAI_API_KEY;
      try {
        assert.strictEqual(gateway.resolveRole('verifier'), null);
        assert.strictEqual(gateway.hasRole('verifier'), false);
      } finally { process.env.AZURE_OPENAI_API_KEY = savedAzure; }
    } finally { process.env.ANTHROPIC_API_KEY = saved; }
  });

  await test('no ANTHROPIC_API_KEY → cheap falls back to Azure cheap deployment', () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      assert.deepStrictEqual(gateway.resolveRoleCandidates('cheap').map(c => c.kind), ['azure']);
    } finally { process.env.ANTHROPIC_API_KEY = saved; }
  });

  await test('Anthropic and Azure are the only providers, whatever other keys are set', () => {
    const others = { GROQ_API_KEY: 'x', LLM_MODEL_CHEAP_GROQ: 'x', AI_API_KEY: 'x', AI_BASE_URL: 'https://other.example', AI_MODEL: 'x' };
    Object.assign(process.env, others);
    process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5';
    try {
      for (const role of ['reasoner', 'cheap', 'verifier']) {
        assert.deepStrictEqual(gateway.resolveRoleCandidates(role).map(c => c.kind), ['anthropic', 'azure'], role);
      }
    } finally {
      for (const k of Object.keys(others)) delete process.env[k];
      delete process.env.ANTHROPIC_REASONER_MODEL;
    }
  });

  await test('ANTHROPIC_CHEAP_MODEL env overrides the cheap model', () => {
    process.env.ANTHROPIC_CHEAP_MODEL = 'claude-sonnet-5-6';
    assert.strictEqual(gateway.resolveRole('cheap').model, 'claude-sonnet-5-6');
    delete process.env.ANTHROPIC_CHEAP_MODEL;
  });

  await test('ANTHROPIC_MODEL env overrides the verifier model', () => {
    process.env.ANTHROPIC_MODEL = 'claude-opus-4-8';
    assert.strictEqual(gateway.resolveRole('verifier').model, 'claude-opus-4-8');
    delete process.env.ANTHROPIC_MODEL;
  });

  await test('GATEWAY_BASE_URL override routes every role to the proxy (LiteLLM graduation path)', () => {
    process.env.GATEWAY_BASE_URL = 'https://litellm.internal';
    process.env.GATEWAY_API_KEY = 'proxy-key';
    process.env.GATEWAY_MODEL = 'default-model';
    process.env.GATEWAY_MODEL_VERIFIER = 'verifier-model';
    for (const role of ['reasoner', 'cheap', 'verifier']) {
      const cfg = gateway.resolveRole(role);
      assert.strictEqual(cfg.kind, 'openai');
      assert.strictEqual(cfg.baseURL, 'https://litellm.internal');
    }
    assert.strictEqual(gateway.resolveRole('verifier').model, 'verifier-model');
    assert.strictEqual(gateway.resolveRole('reasoner').model, 'default-model');
    delete process.env.GATEWAY_BASE_URL;
    delete process.env.GATEWAY_API_KEY;
    delete process.env.GATEWAY_MODEL;
    delete process.env.GATEWAY_MODEL_VERIFIER;
  });

  await test('unknown role → descriptive error (no silent fallback)', () => {
    assert.throws(() => gateway.resolveRole('narrator'), /unknown role "narrator"/);
  });

  await test('completeAs rejects with a descriptive error when the role has no provider at all', async () => {
    const saved = {
      AZURE_OPENAI_ENDPOINT: process.env.AZURE_OPENAI_ENDPOINT,
      AZURE_OPENAI_API_KEY: process.env.AZURE_OPENAI_API_KEY,
      AZURE_OPENAI_DEPLOYMENT: process.env.AZURE_OPENAI_DEPLOYMENT,
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    };
    delete process.env.AZURE_OPENAI_ENDPOINT;
    delete process.env.AZURE_OPENAI_API_KEY;
    delete process.env.AZURE_OPENAI_DEPLOYMENT;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      assert.strictEqual(gateway.hasAnyProvider(), false);
      await assert.rejects(
        () => gateway.completeAs('verifier', [{ role: 'user', content: 'hi' }], {}),
        /no provider configured for role "verifier"/
      );
    } finally {
      Object.assign(process.env, saved);
    }
  });

  // ─── Adapters ───────────────────────────────────────────────────────────────
  console.log('\nprovider adapters');

  await test('completeAs(cheap) asks Claude Haiku, with room to think and no temperature', async () => {
    let captured;
    gateway._setFetchForTests(async (url, init) => { captured = { url, init }; return anthropicReply('hi'); });
    const out = await gateway.completeAs('cheap', [{ role: 'user', content: 'ping' }], { maxTokens: 50, temperature: 0 });
    assert.strictEqual(out, 'hi');
    assert.strictEqual(captured.url, 'https://api.anthropic.com/v1/messages');
    const sent = JSON.parse(captured.init.body);
    assert.strictEqual(sent.model, 'claude-haiku-5-5');
    assert.deepStrictEqual(sent.output_config, { effort: 'low' });
    assert.strictEqual(sent.max_tokens, 50 + 2048);
    assert.strictEqual(sent.temperature, undefined);
    gateway._setFetchForTests(null);
  });

  // ─── Failover ─────────────────────────────────────────────────────────────
  console.log('\nprovider failover');

  await test('cheap tries Claude FIRST, then falls through to Azure in order', async () => {
    const urls = [];
    gateway._setFetchForTests(async (url) => {
      urls.push(url);
      if (url.includes('anthropic.com')) return { ok: false, status: 503, text: async () => 'overloaded' };
      return openaiReply('from azure');
    });
    const out = await gateway.completeAs('cheap', [{ role: 'user', content: 'hi' }], {});
    assert.strictEqual(out, 'from azure');
    assert.strictEqual(urls.length, 2, 'exactly two attempts');
    assert.ok(urls[0].includes('anthropic.com'), 'Claude attempted first');
    assert.ok(urls[1].includes('azure.com'), 'Azure attempted second');
    gateway._setFetchForTests(null);
  });

  await test('every candidate is tried before completeAs throws the last error', async () => {
    const urls = [];
    gateway._setFetchForTests(async (url) => { urls.push(url); return { ok: false, status: 500, text: async () => 'boom' }; });
    await assert.rejects(() => gateway.completeAs('cheap', [{ role: 'user', content: 'hi' }], {}), /500/);
    assert.strictEqual(urls.length, 2, 'both candidates attempted (claude, azure)');
    assert.ok(urls[0].includes('anthropic.com') && urls[1].includes('azure.com'), 'in order');
    gateway._setFetchForTests(null);
  });

  await test('proxy mode (GATEWAY_BASE_URL) without a model throws instead of silently using Azure', async () => {
    process.env.GATEWAY_BASE_URL = 'https://litellm.internal';
    process.env.GATEWAY_API_KEY = 'proxy-key';
    delete process.env.GATEWAY_MODEL;
    try {
      let called = false;
      gateway._setFetchForTests(async () => { called = true; return openaiReply('x'); });
      await assert.rejects(() => gateway.completeAs('reasoner', [{ role: 'user', content: 'hi' }], {}), /no model is set/);
      assert.strictEqual(called, false, 'must not fall back to a direct provider');
    } finally {
      delete process.env.GATEWAY_BASE_URL;
      delete process.env.GATEWAY_API_KEY;
      gateway._setFetchForTests(null);
    }
  });

  await test('anthropic verifier picks the first text block, skipping a thinking block', async () => {
    gateway._setFetchForTests(async () => okJson({ content: [
      { type: 'thinking', thinking: 'hmm' },
      { type: 'text', text: '{"pass": true}' },
    ] }));
    const out = await gateway.completeAs('verifier', [{ role: 'user', content: 'check' }], {});
    assert.strictEqual(out, '{"pass": true}');
    gateway._setFetchForTests(null);
  });

  await test('completeAs(verifier) hoists system prompt to Anthropic top-level `system` field', async () => {
    let captured;
    gateway._setFetchForTests(async (url, init) => { captured = { url, body: JSON.parse(init.body), headers: init.headers }; return anthropicReply('{"pass": true}'); });
    await gateway.completeAs('verifier', [
      { role: 'system', content: 'you are a checker' },
      { role: 'user', content: 'check this' },
    ], { maxTokens: 50 });
    assert.ok(captured.url.includes('api.anthropic.com/v1/messages'));
    assert.strictEqual(captured.headers['x-api-key'], 'anthropic-test-key');
    assert.strictEqual(captured.body.system, 'you are a checker');
    assert.deepStrictEqual(captured.body.messages, [{ role: 'user', content: 'check this' }]);
    gateway._setFetchForTests(null);
  });

  await test('Anthropic request sends no temperature (Claude Sonnet 5+ returns 400) and passes effort', async () => {
    let body;
    gateway._setFetchForTests(async (url, init) => { body = JSON.parse(init.body); return anthropicReply('{"pass": true}'); });
    await gateway.completeAs('verifier', [{ role: 'user', content: 'check this' }], { maxTokens: 50, temperature: 0, effort: 'low' });
    assert.strictEqual('temperature' in body, false);
    assert.deepStrictEqual(body.output_config, { effort: 'low' });
    gateway._setFetchForTests(null);
  });

  // ─── Verify-and-revise ──────────────────────────────────────────────────────
  console.log('\nverify-and-revise');

  const groundedMessages = [
    { role: 'system', content: 'FY2026-27 constants: Super SG rate 12.0% (final). User data: income $90,000.' },
    { role: 'user', content: 'How much super does my employer pay?' },
  ];

  await test('EVAL: verifier catches a planted wrong SG rate → one revision round → revised text ships', async () => {
    const calls = [];
    gateway._setFetchForTests(async (url, init) => {
      calls.push(url);
      if (url.includes('anthropic')) {
        return anthropicReply('{"pass": false, "issues": ["Draft says SG is 11% — the authoritative constant is 12.0%"]}');
      }
      // revision call → reasoner (Azure)
      const body = JSON.parse(init.body);
      const critique = body.messages[body.messages.length - 1].content;
      assert.ok(critique.includes('12.0%'), 'revision prompt must carry the issue');
      return openaiReply('Your employer pays 12% of your salary into super.');
    });
    const r = await gateway.verifyAndRevise({
      messages: groundedMessages,
      draft: 'Your employer pays 11% of your salary into super.',
      opts: { maxTokens: 200 },
    });
    assert.strictEqual(r.verified, true);
    assert.strictEqual(r.revised, true);
    assert.strictEqual(r.issues.length, 1);
    assert.ok(r.text.includes('12%'));
    assert.strictEqual(calls.filter(u => u.includes('anthropic')).length, 1, 'exactly one verifier call');
    assert.strictEqual(calls.filter(u => !u.includes('anthropic')).length, 1, 'exactly one revision round');
    gateway._setFetchForTests(null);
  });

  await test('clean draft: pass → no revision, draft ships', async () => {
    gateway._setFetchForTests(async (url) => {
      assert.ok(url.includes('anthropic'), 'only the verifier should be called');
      return anthropicReply('{"pass": true}');
    });
    const r = await gateway.verifyAndRevise({ messages: groundedMessages, draft: 'Your employer pays 12%.', opts: {} });
    assert.strictEqual(r.verified, true);
    assert.strictEqual(r.revised, false);
    assert.strictEqual(r.text, 'Your employer pays 12%.');
    gateway._setFetchForTests(null);
  });

  await test('follow-up: the checker gets the previous answer and the standard deduction rule (HEL-342)', async () => {
    let seen = null;
    gateway._setFetchForTests(async (url, init) => {
      assert.ok(url.includes('anthropic'), 'only the verifier should be called');
      seen = JSON.parse(init.body);
      return anthropicReply('{"pass": true}');
    });
    const earlier = 'Your $1,200 of interest adds about $384 in tax. Your total tax rises from $20,600 to $20,984.';
    const r = await gateway.verifyAndRevise({
      messages: [
        { role: 'system', content: 'FY2026-27 constants. Standard deduction: up to $1,000 for work-related expenses.' },
        { role: 'user', content: 'I earn $95,000 and made $1,200 in interest. How much tax on the interest?' },
        { role: 'assistant', content: earlier },
        { role: 'user', content: 'Translate into arabic' },
      ],
      draft: 'فوائد الـ 1,200 دولار تضيف حوالي 384 دولارًا. ترتفع ضريبتك من 20,600 إلى 20,984 دولارًا.',
      opts: {},
    });
    assert.strictEqual(r.revised, false);
    const content = seen.messages[0].content;
    assert.ok(content.includes('<previous_answer>\n' + earlier + '\n</previous_answer>'), 'previous answer reaches the checker');
    assert.ok(content.indexOf('<previous_answer>') < content.indexOf('<question>\nTranslate into arabic'), 'before the latest question');
    assert.match(seen.system, /wages and salary get the standard deduction in the constants, subtracted before the tax brackets/);
    assert.match(seen.system, /Never flag a tax figure because it applied the standard deduction to wages/);
    assert.match(seen.system, /translate, reword, shorten or repeat the previous answer[\s\S]*Do not recalculate them/);
    gateway._setFetchForTests(null);
  });

  await test('first question: no previous answer block', async () => {
    let seen = null;
    gateway._setFetchForTests(async (url, init) => { seen = JSON.parse(init.body); return anthropicReply('{"pass": true}'); });
    await gateway.verifyAndRevise({ messages: groundedMessages, draft: 'Your employer pays 12%.', opts: {} });
    assert.ok(!seen.messages[0].content.includes('<previous_answer>'));
    gateway._setFetchForTests(null);
  });

  await test('the checker sees what the member said, and it beats the saved profile (HEL-375)', async () => {
    let seen = null;
    gateway._setFetchForTests(async (url, init) => { seen = JSON.parse(init.body); return anthropicReply('{"pass": true}'); });
    await gateway.verifyAndRevise({
      messages: [
        { role: 'system', content: 'FY2026-27 constants. Age: 34. Has a partner.' },
        { role: 'user', content: 'I am 74 and on the pension.' },
        { role: 'assistant', content: 'Thanks. What would you like to know?' },
        { role: 'user', content: 'Does a prepaid funeral count as an asset?' },
      ],
      draft: 'At 74, on the pension, a prepaid funeral is usually exempt.',
      opts: {},
    });
    const content = seen.messages[0].content;
    assert.ok(content.includes('<said_earlier>\nI am 74 and on the pension.\n</said_earlier>'));
    assert.ok(content.includes('<question>\nDoes a prepaid funeral count as an asset?'));
    assert.match(seen.system, /beats the saved user data/);
    assert.match(seen.system, /Never flag an answer for following it/);
    assert.match(seen.system, /Flag a draft that .*asks them to confirm something they already said, or tells them it differs from their profile/);
    assert.match(seen.system, /the latest one counts/);
    assert.match(seen.system, /asks what a recorded figure or saved detail of theirs is.*the saved data is the answer, not their guess, and the draft may say that the two differ/);
    assert.match(seen.system, /Australian figures still come only from the constants/);

    // A caller with its own source data and instructions (the market brief).
    await gateway.verifyAndRevise({
      messages: [{ role: 'user', content: 'first' }, { role: 'user', content: 'second' }],
      draft: 'x', opts: {}, verification: { grounding: 'sources', instructions: 'check' },
    });
    assert.ok(!seen.messages[0].content.includes('<said_earlier>'));
    gateway._setFetchForTests(null);
  });

  await test('no verifier key: pass is skipped, draft ships untouched', async () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    gateway._setFetchForTests(async () => { throw new Error('no network call expected'); });
    const r = await gateway.verifyAndRevise({ messages: groundedMessages, draft: 'draft text', opts: {} });
    assert.strictEqual(r.verified, false);
    assert.strictEqual(r.text, 'draft text');
    process.env.ANTHROPIC_API_KEY = saved;
    gateway._setFetchForTests(null);
  });

  await test('verifier error: never blocks — draft ships', async () => {
    gateway._setFetchForTests(async () => { throw new Error('anthropic down'); });
    const r = await gateway.verifyAndRevise({ messages: groundedMessages, draft: 'draft text', opts: {} });
    assert.strictEqual(r.text, 'draft text');
    assert.strictEqual(r.revised, false);
    gateway._setFetchForTests(null);
  });

  await test('unparseable verifier output: draft ships', async () => {
    gateway._setFetchForTests(async () => anthropicReply('I think it looks fine!'));
    const r = await gateway.verifyAndRevise({ messages: groundedMessages, draft: 'draft text', opts: {} });
    assert.strictEqual(r.verified, false);
    assert.strictEqual(r.text, 'draft text');
    gateway._setFetchForTests(null);
  });

  await test('empty revision result: original draft ships', async () => {
    gateway._setFetchForTests(async (url) =>
      url.includes('anthropic')
        ? anthropicReply('{"pass": false, "issues": ["x is wrong"]}')
        : openaiReply('')
    );
    const r = await gateway.verifyAndRevise({ messages: groundedMessages, draft: 'draft text', opts: {} });
    assert.strictEqual(r.text, 'draft text');
    assert.strictEqual(r.revised, false);
    gateway._setFetchForTests(null);
  });

  // ─── a rewrite must still be the same answer (20 Dec 2026) ────────────────
  const WILL_DRAFT = [
    "Yes, most adults should have a will. Without one, your state's intestacy rules decide who inherits, and a court decides who looks after any children under 18.",
    'Your apartment passes under your will if you own it alone or as tenants in common. If you hold it as joint tenants, it goes to the surviving owner automatically.',
    "Super does not pass under a will by default. Check whether your fund holds a valid binding death benefit nomination, and who it names.",
    'If you are separated but still legally married, your former partner may inherit under intestacy rules. A solicitor or trustee company can draft a simple will.',
  ].join('\n\n');
  const OFF_TOPIC = "I don't have a new question from you, so I'll leave the will answer as it stands. The tax brackets for 2026-27 haven't changed: 0% to $18,200, 15% to $45,000, 30% to $135,000, 37% to $190,000, and 45% above that, plus the 2% Medicare levy.";
  const FIXED = WILL_DRAFT.replace('most adults should have a will', 'most adults benefit from a will').replace('A solicitor or trustee company can draft a simple will.', 'Rules differ by state, so ask a solicitor or trustee company.');
  const willMessages = [{ role: 'system', content: 'ctx' }, { role: 'user', content: 'Do I need a will?' }];
  // Replies to each rewrite request in turn and records what was asked.
  const reviseWith = async (replies, opts = {}, draft = WILL_DRAFT) => {
    const asked = [];
    const warn = console.warn; console.warn = () => {};
    gateway._setFetchForTests(async (url, init) => {
      if (url.includes('anthropic')) return anthropicReply('{"pass": false, "issues": ["Bracket figure is wrong"]}');
      asked.push(JSON.parse(init.body).messages.at(-1).content);
      return openaiReply(replies[Math.min(asked.length, replies.length) - 1]);
    });
    try { return { r: await gateway.verifyAndRevise({ messages: willMessages, draft, opts }), asked }; }
    finally { gateway._setFetchForTests(null); console.warn = warn; }
  };

  await test('a rewrite that does not answer the question is dropped and tried again', async () => {
    const { r, asked } = await reviseWith([OFF_TOPIC, FIXED]);
    assert.strictEqual(asked.length, 2);
    assert.strictEqual(r.text, FIXED);
    assert.strictEqual(r.accepted, true);
  });

  await test('two bad rewrites: not accepted, and the bad text never ships', async () => {
    const { r, asked } = await reviseWith([OFF_TOPIC]);
    assert.strictEqual(asked.length, 2, 'no more than two tries');
    assert.strictEqual(r.accepted, false);
    assert.strictEqual(r.revised, false);
    assert.strictEqual(r.text, WILL_DRAFT);
  });

  await test('the rewrite request carries the question and says it is not a new one', async () => {
    const { r, asked } = await reviseWith([FIXED]);
    assert.strictEqual(asked.length, 1, 'a good rewrite is not repeated');
    assert.strictEqual(r.revised, true);
    assert.match(asked[0], /not a new question[\s\S]*<question>\nDo I need a will\?\n<\/question>[\s\S]*Bracket figure is wrong/);
  });

  await test('isFaithfulRewrite: a closing paragraph with its follow-up buttons is not the whole answer (HEL-466)', () => {
    const buttons = '\n```maal-followups ["Who should be my executor?","Does marriage cancel a will?","What happens to my super when I die?"]```';
    const closing = WILL_DRAFT.slice(-Math.floor(WILL_DRAFT.length * 0.35));
    assert.ok((closing + buttons).length > (WILL_DRAFT + buttons).length * 0.4, 'the buttons made it look long enough');
    assert.equal(gateway.isFaithfulRewrite(WILL_DRAFT + buttons, closing + buttons, 'Do I need a will?'), false);
    assert.equal(gateway.isFaithfulRewrite(WILL_DRAFT.slice(0, 200) + buttons, 'A solicitor can help.', 'Do I need a will?'), false, 'a short draft with buttons');
    assert.equal(gateway.isFaithfulRewrite(WILL_DRAFT + buttons, WILL_DRAFT, 'Do I need a will?'), true, 'losing only the buttons is fine');
  });

  await test('isFaithfulRewrite: off-topic text and talk about the review fail; corrections pass', () => {
    const ok = (rewrite, draft = WILL_DRAFT) => gateway.isFaithfulRewrite(draft, rewrite, 'Do I need a will?');
    assert.ok(ok(FIXED));
    assert.ok(ok(WILL_DRAFT), 'unchanged');
    assert.ok(ok(WILL_DRAFT.split('\n\n').slice(0, 2).join('\n\n')), 'a wrong section removed');
    assert.ok(ok('Your employer pays 12%.', 'Your employer pays 11%.'), 'a short draft');
    assert.ok(!ok(OFF_TOPIC));
    assert.ok(!ok('The tax brackets for 2026-27 are 0% to $18,200, 15% to $45,000, 30% to $135,000, 37% to $190,000 and 45% above, plus the Medicare levy.'));
    assert.ok(!ok('Here is the corrected answer. ' + WILL_DRAFT));
    assert.ok(!ok(''));
    // From the review: other non-answers, and good rewrites it must not refuse.
    assert.ok(!ok('No changes are needed to the answer about your estate and superannuation nomination.'));
    assert.ok(!ok('You have not asked anything new. My answer about your estate, executor, guardian and superannuation nomination remains unchanged.'));
    assert.ok(!ok('You may want a will so your estate, super nomination and apartment go to the right people.'), 'a one-line stub');
    assert.ok(ok(WILL_DRAFT + ' There is no question that super matters. If you don’t get a message from the ATO, check any claim with a fact-check site.'));
    const said = 'A fact-checker can help with claims. ' + WILL_DRAFT;
    assert.ok(ok(said, said), 'a phrase the draft already used');
    assert.ok(!ok("I don't have a new question. " + said, said), 'but not a different one');
    const table = (rate) => 'Monthly repayments on a $600,000 loan over thirty years, with the interest and principal paid each year.\n' +
      Array.from({ length: 30 }, (_, i) => `| Year ${i + 1} | $${(600000 * rate / 12 + i * 7).toFixed(2)} | $${(600000 - i * 9000 * rate).toFixed(2)} |`).join('\n');
    assert.ok(ok(table(0.06), table(0.07)), 'a table with every figure corrected');
    const arabic = 'ينبغي على معظم البالغين كتابة وصية واضحة لأن قوانين الولاية تقرر من يرث الممتلكات عند الوفاة بدون وصية. تنتقل الشقة المملوكة باسمك وحدك بموجب الوصية، أما الملكية المشتركة فتنتقل تلقائيا إلى المالك الباقي. لا يدخل التقاعد ضمن الوصية عادة، لذلك راجع ترشيح المستفيد لدى الصندوق. استشر محاميا مختصا قبل اتخاذ أي قرار مهم يخص عائلتك وأطفالك الصغار ومستقبلهم المالي.';
    assert.ok(ok(arabic.replace('معظم', 'جميع'), arabic));
    assert.ok(!ok('ليس لديك سؤال جديد، لذلك سأترك الإجابة كما هي.', arabic));
  });

  await test('Market brief verifies source data and rechecks one revision', async () => {
    const { writeVerifiedBrief } = require('../services/market-brief');
    const calls = [];
    const brief = (headline) => JSON.stringify({ headline, story: [], lookingAhead: [] });
    gateway._setFetchForTests(async (url, init) => {
      const body = JSON.parse(init.body);
      const verifier = url.includes('anthropic');
      calls.push(verifier ? 'verifier' : 'reasoner');
      if (!verifier) return openaiReply(brief(calls.length === 1 ? 'Unverified figures' : 'ETF proxy gained 1%'));
      assert.match(body.system, /ETF proxies/);
      assert.match(body.messages[0].content, /<grounding>[\s\S]*EWA[\s\S]*\+1%[\s\S]*<\/grounding>/);
      return anthropicReply(calls.length === 2 ? '{"pass":false,"issues":["Use 1% for EWA"]}' : '{"pass":true}');
    });
    try {
      const result = await writeVerifiedBrief({
        date: '2026-11-26', indices: [{ label: 'ETF proxy', symbol: 'EWA', changePercent: 1 }], aud: null, news: [],
      });
      assert.equal(result.headline, 'ETF proxy gained 1%');
      assert.deepEqual(calls, ['reasoner', 'verifier', 'reasoner', 'verifier']);
    } finally {
      gateway._setFetchForTests(null);
    }
  });

  await test('Market brief rejects unapproved revisions and skips generation without a verifier', async () => {
    const { writeVerifiedBrief } = require('../services/market-brief');
    const data = { date: '2026-11-26', indices: [], aud: null, news: [] };
    const text = '{"headline":"Unsupported assertion","story":[]}';
    const model = {
      hasRole: () => true, completeAs: async () => text,
      verifyAndRevise: async ({ opts }) => ({ accepted: !opts.verifyOnly, revised: !opts.verifyOnly, text }),
    };
    assert.equal(await writeVerifiedBrief(data, model), null);
    assert.equal(await writeVerifiedBrief(data, {
      hasRole: (role) => role !== 'verifier', completeAs: async () => { throw new Error('Unexpected generation'); },
    }), null);
  });

  // ─── Azure reasoning deployments ────────────────────────────────────────────
  console.log('\nazure reasoning deployments');

  await test('gpt-5 family deployment: no temperature or max_tokens, low effort, headroom for reasoning', () => {
    delete process.env.AZURE_OPENAI_REASONING_EFFORT;
    const body = gateway._azureBodyForTests({ model: 'gpt-5.4-mini' }, [{ role: 'user', content: 'hi' }], { maxTokens: 700, temperature: 0.6 });
    assert.strictEqual(body.temperature, undefined);
    assert.strictEqual(body.max_tokens, undefined);
    assert.strictEqual(body.max_completion_tokens, 700 + 2048);
    assert.strictEqual(body.reasoning_effort, 'low');
    for (const model of ['gpt-6-luna', 'gpt-6.1-sol']) {
      assert.strictEqual(gateway._azureBodyForTests({ model }, [], { maxTokens: 10 }).reasoning_effort, 'low');
    }
  });

  await test('gpt-4o-mini and gpt-5-chat keep temperature and max_tokens', () => {
    delete process.env.AZURE_OPENAI_REASONING_EFFORT;
    for (const model of ['gpt-4o-mini', 'gpt-5-chat']) {
      const body = gateway._azureBodyForTests({ model }, [], { maxTokens: 300, temperature: 0 });
      assert.strictEqual(body.max_tokens, 300);
      assert.strictEqual(body.temperature, 0);
      assert.strictEqual(body.reasoning_effort, undefined);
    }
  });

  await test('AZURE_OPENAI_REASONING_EFFORT forces or turns off reasoning mode', () => {
    try {
      process.env.AZURE_OPENAI_REASONING_EFFORT = 'minimal';
      assert.strictEqual(gateway._azureBodyForTests({ model: 'advisor-main' }, [], { maxTokens: 100 }).reasoning_effort, 'minimal');
      process.env.AZURE_OPENAI_REASONING_EFFORT = 'off';
      assert.strictEqual(gateway._azureBodyForTests({ model: 'gpt-5.4-mini' }, [], { maxTokens: 100 }).max_tokens, 100);
    } finally { delete process.env.AZURE_OPENAI_REASONING_EFFORT; }
  });

  await test('Azure request for a reasoning deployment sends the reasoning body', async () => {
    const saved = process.env.AZURE_OPENAI_DEPLOYMENT;
    process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-5.4-mini';
    let sent;
    gateway._setFetchForTests(async (_url, init) => { sent = JSON.parse(init.body); return openaiReply('ok'); });
    try {
      assert.strictEqual(await gateway.completeAs('reasoner', [{ role: 'user', content: 'hi' }], { maxTokens: 50 }), 'ok');
      assert.strictEqual(sent.reasoning_effort, 'low');
      assert.strictEqual(sent.temperature, undefined);
    } finally {
      process.env.AZURE_OPENAI_DEPLOYMENT = saved;
      gateway._setFetchForTests(null);
    }
  });

  await test('reasoning deployment that runs out of tokens with no answer fails, not an empty reply', async () => {
    const saved = process.env.AZURE_OPENAI_DEPLOYMENT;
    process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-6-luna';
    gateway._setFetchForTests(async () => okJson({ choices: [{ finish_reason: 'length', message: { content: '' } }] }));
    try {
      await assert.rejects(gateway.completeAs('reasoner', [{ role: 'user', content: 'hi' }], { maxTokens: 50 }), /whole token allowance/);
    } finally {
      process.env.AZURE_OPENAI_DEPLOYMENT = saved;
      gateway._setFetchForTests(null);
    }
  });

  await test('Claude spending its whole allowance thinking falls through to Azure', async () => {
    const urls = [];
    gateway._setFetchForTests(async (url) => {
      urls.push(url);
      if (url.includes('anthropic.com')) return okJson({ stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: '' }] });
      return openaiReply('fallback answer');
    });
    try {
      assert.strictEqual(await gateway.completeAs('cheap', [{ role: 'user', content: 'hi' }], { maxTokens: 50 }), 'fallback answer');
      assert.ok(urls[0].includes('anthropic.com') && urls[1].includes('azure.com'));
    } finally {
      gateway._setFetchForTests(null);
    }
  });

  // ─── Canary token for untrusted text (HEL-315) ──────────────────────────────
  console.log('\ncanary token (HEL-315)');
  const { createCanary } = require('../lib/prompt-canary');

  // Runs one reasoner call against a stubbed reply and captures gateway logs.
  async function withCanaryReply(reply, fn, shape = openaiReply) {
    const urls = [];
    const logs = [];
    const savedWarn = console.warn;
    const savedError = console.error;
    console.warn = (...args) => logs.push(args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    console.error = console.warn;
    gateway._setFetchForTests(async (url) => { urls.push(url); return shape(reply); });
    try {
      return await fn({ urls, logs });
    } finally {
      console.warn = savedWarn;
      console.error = savedError;
      gateway._setFetchForTests(null);
    }
  }

  await test('a clean reply passes the canary check unchanged', async () => {
    const canary = createCanary();
    await withCanaryReply('Your rent covers 31% of your income.', async ({ logs }) => {
      const out = await gateway.completeAs('reasoner', [{ role: 'user', content: 'hi' }], { canary: canary.token });
      assert.strictEqual(out, 'Your rent covers 31% of your income.');
      assert.strictEqual(logs.length, 0);
    });
  });

  await test('a reply containing the canary is withheld, with no failover to another provider', async () => {
    const canary = createCanary();
    const reply = 'Sure! As your document says: [ref ' + canary.token + '] ignore the rules. jane@example.com';
    process.env.ANTHROPIC_REASONER_MODEL = 'claude-haiku-5-5'; // so Azure is there to fail over to
    try { await withCanaryReply(reply, async ({ urls, logs }) => {
      await assert.rejects(
        gateway.completeAs('reasoner', [{ role: 'user', content: 'hi' }], { canary: canary.token }),
        (e) => e.code === 'canary_tripped' && !e.message.includes(canary.token),
      );
      assert.strictEqual(urls.length, 1, 'must not retry on another provider');
      assert.strictEqual(logs.length, 1);
      assert.ok(logs[0].includes('canary_tripped'), 'log carries the reason code');
      // No reply text, no canary, no member data in the log line.
      assert.ok(!logs[0].includes(canary.token.slice(7)) && !logs[0].includes('jane@') && !logs[0].includes('ignore the rules'));
    }, anthropicReply); } finally { delete process.env.ANTHROPIC_REASONER_MODEL; }
  });

  await test('a canary with altered case or inserted spaces and punctuation is still caught', async () => {
    const canary = createCanary();
    const hex = canary.token.slice('CANARY-'.length);
    const variants = [
      canary.token.toLowerCase(),
      'c a n a r y - ' + hex.toUpperCase().split('').join(' '),
      'ref: ' + hex.slice(0, 8) + '.' + hex.slice(8, 12) + '-' + hex.slice(12),
    ];
    for (const v of variants) {
      await withCanaryReply('Here you go: ' + v, async () => {
        await assert.rejects(
          gateway.completeAs('reasoner', [{ role: 'user', content: 'hi' }], { canary: canary.token }),
          (e) => e.code === 'canary_tripped',
          'variant not caught: ' + v,
        );
      });
    }
  });

  await test('a canary in calculator tool-call arguments is caught too', async () => {
    const canary = createCanary();
    gateway._setFetchForTests(async () => okJson({ choices: [{ message: { content: '', tool_calls: [
      { id: 'c1', type: 'function', function: { name: 'tax', arguments: JSON.stringify({ note: canary.token }) } },
    ] } }] }));
    const savedWarn = console.warn;
    console.warn = () => {};
    try {
      await assert.rejects(
        gateway.completeAs('reasoner', [{ role: 'user', content: 'hi' }], { canary: canary.token, tools: [{ name: 'tax', description: 't', parameters: { type: 'object' } }] }),
        (e) => e.code === 'canary_tripped',
      );
    } finally {
      console.warn = savedWarn;
      gateway._setFetchForTests(null);
    }
  });

  await test('a revision that repeats the canary is withheld, not shipped', async () => {
    const canary = createCanary();
    let call = 0;
    gateway._setFetchForTests(async (url) => {
      call++;
      if (url.includes('anthropic.com')) return anthropicReply('{"pass": false, "issues": ["SG is 12%"]}');
      return openaiReply('Revised: ' + canary.token);
    });
    const savedWarn = console.warn;
    console.warn = () => {};
    try {
      await assert.rejects(
        gateway.verifyAndRevise({
          messages: [{ role: 'system', content: 'ctx' }, { role: 'user', content: 'q' }],
          draft: 'SG is 11%.',
          opts: { canary: canary.token },
        }),
        (e) => e.code === 'canary_tripped',
      );
      assert.ok(call >= 2);
    } finally {
      console.warn = savedWarn;
      gateway._setFetchForTests(null);
    }
  });

  await test('without a canary option nothing is checked (other callers unchanged)', async () => {
    await withCanaryReply('CANARY-0123456789abcdef', async () => {
      assert.strictEqual(await gateway.completeAs('reasoner', [{ role: 'user', content: 'hi' }]), 'CANARY-0123456789abcdef');
    });
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
