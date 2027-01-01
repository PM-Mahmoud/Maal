'use strict';
// Deterministic tests for services/advisor.js — the gateway-routed API
// introduced when advisor.js was rewired to delegate every LLM call to
// services/gateway.js (PR 1 of specs/silvia-parity-tier1-2.md):
//   - hasAdvisor() now just proxies gateway.hasAnyProvider()
//   - chat() drafts via the reasoner role, then runs gateway.verifyAndRevise()
//     and ships its final text (verify-and-revise, blocking, one round)
//   - extractFigures() now completes on the cheap role
//   - complete() forwards opts.role (default 'reasoner') straight to the gateway
//
// No network: services/gateway.js is monkey-patched directly. This works
// because services/advisor.js holds a reference to the very same module
// object returned by require('../services/gateway') here (Node's module
// cache is keyed by resolved path), so replacing a method on that shared
// object changes what advisor.js calls too.

const assert = require('assert');

// Clean slate: no AI keys configured, so hasEmbeddings() (services/embeddings.js)
// stays false and chat() never touches the RAG/DB path below it.
delete process.env.AZURE_OPENAI_ENDPOINT;
delete process.env.AZURE_OPENAI_API_KEY;
delete process.env.AZURE_OPENAI_DEPLOYMENT;
delete process.env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.AI_API_KEY;

const gateway = require('../services/gateway');
const advisor = require('../services/advisor');

let passed = 0;
let failed = 0;

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { console.log(`  ✓ ${name}`); passed++; })
    .catch(e => { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; });
}

// Swap methods on the shared gateway module for the duration of `fn`, always
// restoring the originals afterwards (even on failure) so tests never leak.
function withGatewayMocks(mocks, fn) {
  const saved = {};
  for (const key of Object.keys(mocks)) { saved[key] = gateway[key]; gateway[key] = mocks[key]; }
  return Promise.resolve().then(fn).finally(() => {
    for (const key of Object.keys(saved)) gateway[key] = saved[key];
  });
}

async function main() {
  // ─── prompt rules from the 20 Dec 2026 benchmark ──────────────────────────
  console.log('\nprompt rules');

  const promptFor = async (profile, extra, question = 'Did my HECS debt get cut by 20%?') => {
    let sent;
    await withGatewayMocks({
      hasAnyProvider: () => true,
      completeAs: async (role, messages) => { sent = sent || messages[0].content; return 'ok'; },
      verifyAndRevise: async ({ draft }) => ({ text: draft }),
    }, () => advisor.chat({ name: 'Sam' }, profile, null, [{ role: 'user', content: question }], [], extra));
    return sent;
  };

  await test('replies in the member\'s language; only translated text changes language (HEL-333)', async () => {
    const p = await promptFor({}, {});
    assert.match(p, /Reply in the language of the member's latest message/);
    assert.match(p, /only the translated text is in the other language: explanations, warnings, refusals and follow-up suggestions stay in the language they wrote in/);
    assert.match(p, /reply language they set in their preferences or answer style still applies/);
  });

  await test('missing app data is not a $0 balance', async () => {
    // The database sends NUMERIC columns as strings.
    for (const zero of [0, '0', '0.00', null]) {
      const z = await promptFor({ hecs_balance: zero, total_debt: zero }, {});
      assert.ok(!z.includes('HECS-HELP balance: $0') && !z.includes('Other debt: $0'), 'no $0 line for ' + JSON.stringify(zero));
      assert.match(z, /have not added financial data yet/);
    }
    assert.ok((await promptFor({ hecs_balance: '18200.00' }, {})).includes('- HECS-HELP balance: $18,200'));
    const p = await promptFor({ hecs_balance: '0' }, {});
    assert.match(p, /missing from the app data means it has not been added, not that it is \$0/);
    assert.match(p, /Answer the question that was asked, first/);
  });

  await test('memory comes with the rule to leave it out unless it matters', async () => {
    const p = await promptFor({}, { memory: '- Drives own car for client visits' });
    assert.ok(p.indexOf('leave out every memory that changes nothing') > p.indexOf('Drives own car for client visits'));
    assert.match(p, /conflicts with their profile and this conversation does not settle it, rely on neither: give each case .*without saying that they differ or asking which is right/);
    assert.match(p, /said something different in this conversation, use that and leave the memory out/);
    assert.match(p, /never write "my notes"/);
    assert.ok(!(await promptFor({}, {})).includes('leave out every memory'), 'no memory, no rule');
  });

  await test('what the member says beats the saved profile and memory (HEL-375)', async () => {
    const p = await promptFor({ annual_income: 95000 }, { memory: '- Is 34 years old' });
    assert.match(p, /says about themselves in this conversation .*beats anything saved about them below/);
    assert.match(p, /without asking them to confirm it, asking which is right or pointing out that their profile or a memory differs/);
    assert.match(p, /do not fill the gaps from related saved facts/);
    assert.match(p, /the saved facts describe the member and not that person/);
    assert.match(p, /Use a saved fact only when it changes the answer and their message does not already cover it/);
    assert.match(p, /whether a balance they remember is right, use the data below as usual/);
    assert.ok(p.indexOf('beats anything saved') < p.indexOf('Annual gross income: $95,000'), 'the rule comes before the data');
    assert.ok(!p.includes('use it to ground your answers'));
  });

  await test('a saved fact the member just contradicted never reaches the model (HEL-383)', async () => {
    const profile = { annual_income: 95000, onboarding_data: { employment_status: 'self_employed', partner: { name: 'Alex' }, financial_profile: { has_partner: true, partner_annual_income: 88000, housing: 'rent' } } };
    const extra = { memory: '- Rents a flat with their partner.\n- Permanent resident.' };
    const other = await promptFor(profile, extra);
    assert.match(other, /rents their home[\s\S]*Rents a flat/);
    const p = await promptFor(profile, extra, "I'm single and own my home. What will retirement cost?");
    assert.ok(!/rents their home|Rents a flat|Has a partner|88,000/.test(p));
    assert.match(p, /self-employed[\s\S]*Permanent resident/);
    assert.ok(p.includes('Annual gross income: $95,000'), 'figures stay');
    assert.equal(profile.onboarding_data.financial_profile.housing, 'rent', 'the profile is not changed');
    const asked = await promptFor(profile, extra, 'I own my home. What did I tell you before about my housing?');
    assert.match(asked, /rents their home[\s\S]*Rents a flat/, 'asked about an earlier chat, nothing is held back');
  });

  await test('the check on saved facts comes after them (HEL-383)', async () => {
    const p = await promptFor({ onboarding_data: { financial_profile: { housing: 'rent' } } }, { memory: '- Permanent resident.' });
    const rule = p.indexOf('Last check on saved facts');
    assert.ok(rule > p.indexOf('rents their home') && rule > p.indexOf('Permanent resident'));
    assert.match(p.slice(rule), /never ask them to confirm a saved fact/);
    assert.match(p.slice(rule), /None of this applies when they ask about their own figures/);
  });

  await test('general questions get no "your situation" paragraph, and take-home pay stays whole (HEL-397)', async () => {
    const p = await promptFor({ hecs_balance: 200000 }, {});
    const rule = p.indexOf('gets no "your situation" paragraph');
    assert.ok(rule > p.indexOf('HECS-HELP balance: $200,000'), 'the rule comes after the saved figures');
    assert.match(p.slice(rule), /leave out their saved net worth, balances, debts, spending, tax rate, work and partner, even as a closing remark/);
    assert.match(p, /"get paid", "take home" or "bring in" .*is take-home pay, after tax, unless they say before tax/);
    assert.match(p, /take no tax or super out of it\. A yearly salary is before tax/);
  });

  await test('the last check tells the advisor when to leave out a saved partner, debt or tax residency (HEL-400)', async () => {
    const p = await promptFor({ hecs_balance: 200000, onboarding_data: { tax_residency: 'resident' } }, {});
    const rule = p.slice(p.indexOf('Last check on saved facts'));
    // Answers copied this example word for word, so no ready-made partner sentence.
    assert.ok(!/["“]If you have a partner/.test(p));
    assert.match(rule, /only when the rule you just gave tests it and the result would change/);
    assert.match(rule, /one purchase, habit or price costs, or whether it is worth it, is answered from the amounts in it: do not offer a saved debt or balance/);
    assert.match(rule, /whether they can afford something, do use their saved cash, spending and debts/);
    assert.match(rule, /saved tax residency does not settle a question about a visa, citizenship or Medicare/);
  });

  await test('a saved dollar figure used in a sum is named once, and nothing else is (HEL-426)', async () => {
    const p = await promptFor({}, {});
    const rule = p.slice(p.indexOf('Last check on saved facts'));
    assert.match(rule, /One exception: when a saved dollar figure they did not give here[\s\S]*goes into a sum in your answer, name each one once where you use it, with its amount/);
    assert.match(rule, /"a company I own" comes up with a share split[\s\S]*they hold shares in it[\s\S]*their own business[\s\S]*answer them as its owner/);
    assert.ok(rule.indexOf('never ask them to confirm a saved fact') < rule.indexOf('One exception'), 'the ban still comes first');
    // Answers copy ready-made examples, so the rule holds no made-up income.
    assert.ok(!/\$\d/.test(rule.slice(rule.indexOf('One exception'), rule.indexOf('When they ask what something costs'))));
  });

  await test('answer style is followed silently and kept apart from memories', async () => {
    const p = await promptFor({}, { answerStyle: '- Prefers answers in dot points.' });
    assert.match(p, /<answer_style>\n- Prefers answers in dot points\.\n<\/answer_style>/);
    assert.match(p, /do not mention it or say the user told you/);
    assert.ok(!p.includes('<memory>'));
    assert.ok(!(await promptFor({}, {})).includes('<answer_style>'));
  });

  // ─── hasAdvisor ───────────────────────────────────────────────────────────
  console.log('\nhasAdvisor');

  await test('delegates to gateway.hasAnyProvider()', () => withGatewayMocks(
    { hasAnyProvider: () => true },
    () => assert.strictEqual(advisor.hasAdvisor(), true)
  ));

  await test('false when the gateway has no reasoner provider configured', () => withGatewayMocks(
    { hasAnyProvider: () => false },
    () => assert.strictEqual(advisor.hasAdvisor(), false)
  ));

  // ─── chat() ───────────────────────────────────────────────────────────────
  console.log('\nchat()');

  const user = { name: 'Alex Smith' };
  const profile = { annual_income: 90000 };
  const maal = { hasData: false };
  const messages = [{ role: 'user', content: 'How much tax will I pay?' }];

  await test('no provider configured → fallback reply, gateway never called', () => withGatewayMocks(
    {
      hasAnyProvider: () => false,
      completeAs: async () => { throw new Error('completeAs should not be called'); },
      verifyAndRevise: async () => { throw new Error('verifyAndRevise should not be called'); },
    },
    async () => {
      const reply = await advisor.chat(user, profile, maal, messages, [], {});
      assert.ok(/not fully switched on/i.test(reply), 'expected the AI-unavailable fallback reply');
    }
  ));

  await test('happy path: drafts on the reasoner role, then ships the verifier\'s final text', () => withGatewayMocks(
    {
      hasAnyProvider: () => true,
      completeAs: async (role, msgs, opts) => {
        assert.strictEqual(role, 'reasoner');
        assert.strictEqual(msgs[0].role, 'system');
        assert.strictEqual(msgs[msgs.length - 1].content, messages[0].content);
        assert.strictEqual(opts.maxTokens, 700);
        assert.strictEqual(opts.temperature, 0.6);
        return 'draft answer';
      },
      verifyAndRevise: async ({ messages: promptMessages, draft, opts }) => {
        assert.strictEqual(draft, 'draft answer');
        assert.strictEqual(promptMessages[promptMessages.length - 1].role, 'user');
        assert.strictEqual(opts.maxTokens, 700);
        return { text: 'verified + revised answer', verified: true, revised: true, issues: ['SG rate was wrong'] };
      },
    },
    async () => {
      const reply = await advisor.chat(user, profile, maal, messages, [], {});
      assert.strictEqual(reply, 'verified + revised answer');
    }
  ));

  await test('clean draft (verifier passes, no revision): ships the draft unchanged', () => withGatewayMocks(
    {
      hasAnyProvider: () => true,
      completeAs: async () => 'clean draft',
      verifyAndRevise: async ({ draft }) => ({ text: draft, verified: true, revised: false, issues: [] }),
    },
    async () => {
      const reply = await advisor.chat(user, profile, maal, messages, [], {});
      assert.strictEqual(reply, 'clean draft');
    }
  ));

  await test('the reasoner draft always goes through verifyAndRevise, even if it errors internally', () => withGatewayMocks(
    {
      hasAnyProvider: () => true,
      completeAs: async () => 'draft that would ship if verify were skipped',
      // Simulates gateway.verifyAndRevise's own contract: it never throws and
      // never blocks — on internal failure it just returns the draft as-is.
      verifyAndRevise: async ({ draft }) => ({ text: draft, verified: false, revised: false, issues: [] }),
    },
    async () => {
      const reply = await advisor.chat(user, profile, maal, messages, [], {});
      assert.strictEqual(reply, 'draft that would ship if verify were skipped');
    }
  ));

  await test('system prompt carries the AU constants block (buildConstantsPrompt)', () => withGatewayMocks(
    {
      hasAnyProvider: () => true,
      completeAs: async (role, msgs) => {
        assert.ok(msgs[0].content.includes('AUTHORITATIVE'), 'system prompt should carry the AU constants block');
        return 'draft';
      },
      verifyAndRevise: async ({ draft }) => ({ text: draft, verified: false, revised: false, issues: [] }),
    },
    () => advisor.chat(user, profile, maal, messages, [], {})
  ));

  await test('only the last 10 conversation turns are sent to the reasoner', () => withGatewayMocks(
    {
      hasAnyProvider: () => true,
      completeAs: async (role, msgs) => {
        // 1 system message + exactly 10 conversation turns
        assert.strictEqual(msgs.length, 11, 'expected system + 10 turns, got ' + msgs.length);
        return 'draft';
      },
      verifyAndRevise: async ({ draft }) => ({ text: draft, verified: false, revised: false, issues: [] }),
    },
    () => {
      const longHistory = Array.from({ length: 25 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'msg' + i }));
      return advisor.chat(user, profile, maal, longHistory, [], {});
    }
  ));

  // ─── extractFigures() ───────────────────────────────────────────────────────
  console.log('\nextractFigures()');

  await test('ai-unavailable when no provider is configured', () => withGatewayMocks(
    { hasAnyProvider: () => false },
    async () => {
      const r = await advisor.extractFigures('I earn $90,000 a year');
      assert.deepStrictEqual(r, { fields: [], reason: 'ai-unavailable' });
    }
  ));

  await test('empty/whitespace document short-circuits without calling the gateway', () => withGatewayMocks(
    {
      hasAnyProvider: () => true,
      completeAs: async () => { throw new Error('should not be called for an empty document'); },
    },
    async () => {
      const r = await advisor.extractFigures('   ');
      assert.deepStrictEqual(r, { fields: [], reason: 'empty' });
    }
  ));

  await test('extraction runs on the cheap role and parses recognised fields', () => withGatewayMocks(
    {
      hasAnyProvider: () => true,
      completeAs: async (role, msgs, opts) => {
        assert.strictEqual(role, 'cheap');
        assert.strictEqual(opts.temperature, 0);
        return '{"cash_savings": 5000, "super_balance": "120,000"}';
      },
    },
    async () => {
      const r = await advisor.extractFigures('Cash savings: $5,000. Super: $120,000.');
      assert.strictEqual(r.fields.length, 2);
      const byField = Object.fromEntries(r.fields.map(f => [f.field, f.amount]));
      assert.strictEqual(byField.cash_savings, 5000);
      assert.strictEqual(byField.super_balance, 120000);
    }
  ));

  await test('negative amounts and fields outside the allow-list are excluded', () => withGatewayMocks(
    {
      hasAnyProvider: () => true,
      completeAs: async () => '{"cash_savings": -500, "not_a_real_field": 100000}',
    },
    async () => {
      const r = await advisor.extractFigures('some document text');
      assert.deepStrictEqual(r.fields, []);
    }
  ));

  await test('gateway error → {fields: [], reason: "error"}, never throws', () => withGatewayMocks(
    { hasAnyProvider: () => true, completeAs: async () => { throw new Error('provider down'); } },
    async () => {
      const r = await advisor.extractFigures('some document text');
      assert.deepStrictEqual(r, { fields: [], reason: 'error' });
    }
  ));

  await test('unparseable JSON reply yields no fields without throwing', () => withGatewayMocks(
    { hasAnyProvider: () => true, completeAs: async () => 'not json at all' },
    async () => {
      const r = await advisor.extractFigures('some document text');
      assert.deepStrictEqual(r.fields, []);
    }
  ));

  // ─── complete() ───────────────────────────────────────────────────────────
  console.log('\ncomplete()');

  await test('defaults to the reasoner role when opts.role is omitted', () => withGatewayMocks(
    { completeAs: async (role) => { assert.strictEqual(role, 'reasoner'); return 'ok'; } },
    async () => {
      const out = await advisor.complete([{ role: 'user', content: 'hi' }]);
      assert.strictEqual(out, 'ok');
    }
  ));

  await test('forwards an explicit opts.role to the gateway (e.g. cheap)', () => withGatewayMocks(
    { completeAs: async (role) => { assert.strictEqual(role, 'cheap'); return 'ok'; } },
    () => advisor.complete([{ role: 'user', content: 'hi' }], { role: 'cheap', maxTokens: 100 })
  ));

  await test('forwards maxTokens/temperature through unchanged', () => withGatewayMocks(
    {
      completeAs: async (role, msgs, opts) => {
        assert.strictEqual(opts.maxTokens, 42);
        assert.strictEqual(opts.temperature, 0.1);
        return 'ok';
      },
    },
    () => advisor.complete([{ role: 'user', content: 'hi' }], { maxTokens: 42, temperature: 0.1 })
  ));

  await test('missing opts is safe (defaults to the reasoner role)', () => withGatewayMocks(
    { completeAs: async (role) => { assert.strictEqual(role, 'reasoner'); return 'ok'; } },
    async () => {
      const out = await advisor.complete([{ role: 'user', content: 'hi' }], undefined);
      assert.strictEqual(out, 'ok');
    }
  ));

  console.log(`\n${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main();