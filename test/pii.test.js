'use strict';
// Identifier redaction before any third-party model provider (HEL-300).
// Deterministic: no network (fetch is stubbed), no database. All values are made up.

const test = require('node:test');
const assert = require('node:assert');

process.env.AZURE_OPENAI_ENDPOINT = 'https://unit-test.openai.azure.com';
process.env.AZURE_OPENAI_API_KEY = 'azure-test-key';
process.env.AZURE_OPENAI_DEPLOYMENT = 'gpt-test';
process.env.GROQ_API_KEY = 'groq-test-key';
process.env.ANTHROPIC_API_KEY = 'anthropic-test-key';
process.env.ISAACUS_API_KEY = 'isaacus-test-key';
delete process.env.GATEWAY_BASE_URL;
delete process.env.GATEWAY_API_KEY;
delete process.env.AI_API_KEY;
delete process.env.AI_BASE_URL;

const { redactIdentifiers, redactMessages } = require('../lib/pii');
const gateway = require('../services/gateway');

const IDENTIFIERS = [
  'jane.citizen@example.com',
  '0412 345 678',
  '12 Example Street',
  '123 456 782',          // tax file number
  '4111 1111 1111 1111',  // card number
  '062-000',              // BSB
  '12345678',             // account number
];
const DOCUMENT = [
  'Payslip for the period 2026-11-01 to 2026-11-30.',
  'Employee email jane.citizen@example.com, mobile 0412 345 678.',
  'Home: 12 Example Street, Sydney NSW 2000.',
  'TFN: 123 456 782. Paid by card 4111 1111 1111 1111.',
  'BSB 062-000 Account number: 12345678.',
  'Gross pay $7,500.00, super at 12% is $900, year to date $90,000 for 2026-27.',
  'Income by year: 2026-27 90000; 2026 150000 160000.',
].join('\n');

function assertClean(text) {
  for (const id of IDENTIFIERS) assert.ok(!text.includes(id), `still contains "${id}"`);
}

test('removes emails, phones, addresses, TFNs, card, BSB and account numbers', () => {
  const out = redactIdentifiers(DOCUMENT);
  assertClean(out);
  assert.ok(!out.includes('NSW 2000'));
  for (const tag of ['[email]', '[phone]', '[address]', '[tfn]', '[number]', '[bsb]', '[account]']) {
    assert.ok(out.includes(tag), `expected ${tag}`);
  }
});

test('keeps dollar amounts, percentages, dates and financial years', () => {
  const out = redactIdentifiers(DOCUMENT);
  for (const kept of ['2026-11-01', '2026-11-30', '$7,500.00', '12%', '$900', '$90,000', '2026-27']) {
    assert.ok(out.includes(kept), `lost ${kept}`);
  }
  const plain = 'I earn $150000 a year, or 150000 before super. FY 2025-26 2026-27. Due 16-12-2026. Worth $1250000000.';
  assert.strictEqual(redactIdentifiers(plain), plain);
});

test('a column of figures on separate lines is not read as one long number', () => {
  const table = '2024\n2025\n2026\n100\n200\n300';
  assert.strictEqual(redactIdentifiers(table), table);
});

test('an 8-digit labelled TFN and unlabelled 9+ digit runs are removed', () => {
  assert.strictEqual(redactIdentifiers('tax file number 12 345 678'), 'tax file number [tfn]');
  assert.strictEqual(redactIdentifiers('ABN 51 824 753 556 on the invoice'), 'ABN [number] on the invoice');
  assert.strictEqual(redactIdentifiers('Medicare 2123 45670 1'), 'Medicare [number]');
});

test('phone numbers with brackets, dots and +61 are removed', () => {
  for (const phone of ['(02) 9123 4567', '0412.345.678', '+61 412 345 678', '+61 (0)2 9123 4567', '+61-412-345-678']) {
    assert.strictEqual(redactIdentifiers(`Call ${phone} today`), 'Call [phone] today', phone);
  }
});

test('long numbers after a comma or full stop, and dotted cards, are removed', () => {
  assert.strictEqual(redactIdentifiers('Citizen,123456782,Sydney'), 'Citizen,[number],Sydney');
  assert.strictEqual(redactIdentifiers('500,123456782'), '500,[number]');
  assert.strictEqual(redactIdentifiers('Ref.123456782'), 'Ref.[number]');
  assert.strictEqual(redactIdentifiers('Card 4111.1111.1111.1111 on file'), 'Card [number] on file');
  assert.strictEqual(redactIdentifiers('$ 4111 1111 1111 1111'), '$ [number]');
});

test('a card or tax file number that looks like a run of years is still removed', () => {
  assert.strictEqual(redactIdentifiers('years 2012 2013 2014'), 'years 2012 2013 2014');
  assert.strictEqual(redactIdentifiers('2024-07-01 2025-06-30'), '2024-07-01 2025-06-30');
  assert.strictEqual(redactIdentifiers('card 2012 2013 2014 2017'), 'card [number]'); // four groups of four is a card layout
});

test('document rows of a year and amounts keep both', () => {
  for (const row of ['2026-27 90000', '2026 150000 160000', '2025-26 2026-27 85000 90000', '2026-27 9500']) {
    assert.strictEqual(redactIdentifiers(row), row, row);
  }
  // Grouped identifiers with a year-like first group still go.
  assert.strictEqual(redactIdentifiers('card 2012 3456 7890 1235'), 'card [number]');
  assert.strictEqual(redactIdentifiers('Medicare 2012 34567 1'), 'Medicare [number]');
  assert.strictEqual(redactIdentifiers('ref 2026 0123456'), 'ref [number]');
  assert.strictEqual(redactIdentifiers('id 2026-123-456'), 'id [number]');
  assert.strictEqual(redactIdentifiers('no. 2026 123 456 782'), 'no. [number]');
});

test('a dollar sign or cents do not shield a card or tax file number', () => {
  assert.strictEqual(redactIdentifiers('$4111111111111111'), '$[number]');
  assert.strictEqual(redactIdentifiers('4111111111111111.00'), '[number].00');
  assert.strictEqual(redactIdentifiers('$123456782'), '$[number]');
  assert.strictEqual(redactIdentifiers('$ 987654321'), '$ [number]');
  assert.strictEqual(redactIdentifiers('$1250000000 and 1250000000.50'), '$1250000000 and 1250000000.50');
});

test('the FY constants prompt is unchanged by redaction', () => {
  const { buildConstantsPrompt } = require('../lib/au-constants');
  const constants = buildConstantsPrompt();
  assert.strictEqual(redactIdentifiers(constants), constants);
});

test('the advisor greets the member by first name only', async () => {
  const advisor = require('../services/advisor');
  const bodies = [];
  const original = global.fetch;
  const originalError = console.error;
  global.fetch = async () => { throw new Error('no network in tests'); }; // knowledge search is skipped
  console.error = () => {};
  gateway._setFetchForTests(async (url, init) => {
    bodies.push(init.body);
    return ok(String(url).includes('anthropic') ? { content: [{ type: 'text', text: '{"pass": true}' }] } : { choices: [{ message: { content: 'hi' } }] });
  });
  try {
    await advisor.chat({ id: 1, name: 'Zephyrine Quillfeather' }, { annual_income: 90000 }, null, [{ role: 'user', content: 'How does super work?' }], [], {});
  } finally {
    gateway._setFetchForTests(null);
    global.fetch = original;
    console.error = originalError;
  }
  assert.ok(bodies.length >= 2, 'draft and verifier calls');
  assert.ok(/Zephyrine/.test(bodies[0]), 'the draft call knows the first name');
  for (const body of bodies) {
    assert.ok(!/Quillfeather/.test(body), 'no surname');
    assert.ok(body.includes('$90,000'));
  }
});

test('redactMessages keeps non-string content and other fields', () => {
  const calls = [{ id: 'c1', type: 'function', function: { name: 'tax_brackets', arguments: '{}' } }];
  const out = redactMessages([
    { role: 'assistant', content: null, tool_calls: calls },
    { role: 'tool', tool_call_id: 'c1', content: 'email jane.citizen@example.com' },
  ]);
  assert.strictEqual(out[0].content, null);
  assert.strictEqual(out[0].tool_calls, calls);
  assert.deepStrictEqual(out[1], { role: 'tool', tool_call_id: 'c1', content: 'email [email]' });
});

const MESSAGES = [
  { role: 'system', content: 'You are a test.\n<document name="payslip.pdf">\n' + DOCUMENT + '\n</document>' },
  { role: 'user', content: 'My TFN is 123 456 782 and I earn $90,000. How much tax?' },
];
const ok = (payload) => ({ ok: true, json: async () => payload, text: async () => JSON.stringify(payload) });

for (const [role, host, reply] of [
  ['reasoner', 'unit-test.openai.azure.com', { choices: [{ message: { content: 'hi' } }] }],
  ['cheap', 'api.groq.com', { choices: [{ message: { content: 'hi' } }] }],
  ['verifier', 'api.anthropic.com', { content: [{ type: 'text', text: 'hi' }] }],
]) {
  test(`gateway.completeAs(${role}) sends the member's data as is to ${host}`, async () => {
    let captured;
    gateway._setFetchForTests(async (url, init) => { captured = { url, body: init.body }; return ok(reply); });
    try {
      await gateway.completeAs(role, MESSAGES, { maxTokens: 50 });
    } finally {
      gateway._setFetchForTests(null);
    }
    assert.ok(captured.url.includes(host));
    // The advisor answers about the member's own documents (Mahmoud, 16 Dec 2026).
    assert.ok(captured.body.includes('123 456 782') && captured.body.includes('12345678'));
  });

  test(`gateway.completeAs(${role}, { redact: true }) sends no identifiers to ${host}`, async () => {
    let captured;
    gateway._setFetchForTests(async (url, init) => { captured = { url, body: init.body }; return ok(reply); });
    try {
      await gateway.completeAs(role, MESSAGES, { maxTokens: 50, redact: true });
    } finally {
      gateway._setFetchForTests(null);
    }
    assert.ok(captured.url.includes(host));
    assertClean(captured.body);
    assert.ok(captured.body.includes('$90,000'), 'amounts must still reach the model');
    assert.ok(captured.body.includes('2026-27 90000') && captured.body.includes('2026 150000 160000'), 'document rows must reach the model');
    assert.ok(MESSAGES[1].content.includes('123 456 782'), 'caller messages are not mutated');
  });
}

test('verifyAndRevise checks the answer against the member\'s real data', async () => {
  const bodies = [];
  gateway._setFetchForTests(async (url, init) => { bodies.push(init.body); return ok({ content: [{ type: 'text', text: '{"pass": true}' }] }); });
  try {
    const result = await gateway.verifyAndRevise({ messages: MESSAGES, draft: 'Call 0412 345 678 about your $90,000.' });
    assert.strictEqual(result.accepted, true);
  } finally {
    gateway._setFetchForTests(null);
  }
  assert.strictEqual(bodies.length, 1);
  assert.ok(bodies[0].includes('0412 345 678'), 'the verifier sees what the member will see');
});

test('Exa web search queries carry no identifiers', async () => {
  const saved = process.env.EXA_API_KEY;
  process.env.EXA_API_KEY = 'exa-test-key';
  const original = global.fetch;
  let body;
  global.fetch = async (_url, init) => { body = init.body; return ok({ results: [] }); };
  try {
    await require('../services/grounding').searchWeb('Should I salary sacrifice? My TFN is 123 456 782, email jane.citizen@example.com, I earn $90,000');
  } finally {
    global.fetch = original;
    if (saved == null) delete process.env.EXA_API_KEY; else process.env.EXA_API_KEY = saved;
  }
  assertClean(body);
  assert.ok(body.includes('$90,000'));
});

test('the DeepSeek fallback is gone', () => {
  const saved = { ...process.env };
  try {
    for (const k of ['AZURE_OPENAI_API_KEY', 'GROQ_API_KEY']) delete process.env[k];
    process.env.DEEPSEEK_API_KEY = 'not-used';
    assert.deepStrictEqual(gateway.resolveRoleCandidates('reasoner'), []);
    assert.deepStrictEqual(gateway.resolveRoleCandidates('cheap'), []);
  } finally {
    delete process.env.DEEPSEEK_API_KEY;
    Object.assign(process.env, saved);
  }
});

test('Isaacus and embeddings requests carry no identifiers', async () => {
  const bodies = [];
  const original = global.fetch;
  global.fetch = async (url, init) => {
    bodies.push(init.body);
    const payload = String(url).includes('embeddings')
      ? { data: [{ embedding: [0.1] }] }
      : { classifications: [{ score: 0.9 }], extractions: [{ inextractability_score: 0.1, answers: [{ text: 'a', score: 0.5 }] }] };
    return { ok: true, json: async () => payload, text: async () => JSON.stringify(payload) };
  };
  try {
    const isaacus = require('../services/isaacus');
    const question = 'Does my lease at 12 Example Street let me sublet? Email jane.citizen@example.com';
    await isaacus.classifyLegalIntent(question);
    const answer = await isaacus.extractAnswer(question, [DOCUMENT, DOCUMENT]);
    assert.strictEqual(answer.sourceIndex, 0);
    await require('../services/embeddings').embedText(question + ' ' + DOCUMENT);
  } finally {
    global.fetch = original;
  }
  assert.strictEqual(bodies.length, 3);
  bodies.forEach(assertClean);
});

test('dates and table cells survive even when their joined digits pass a card or TFN check', () => {
  // "2026010120260109" passes Luhn; the lease dates must still reach the extractor.
  const lease = 'Term: 2026-01-01 2026-01-09.';
  assert.strictEqual(redactIdentifiers(lease), lease);
  for (const row of ['2026-27 90000', '2025-26 2026-27', '2026 150000 160000', 'Income 90000 2026']) {
    assert.strictEqual(redactIdentifiers(row), row);
  }
  // A card still goes when it sits next to a year or is grouped in fours.
  assert.strictEqual(redactIdentifiers('2026 4111111111111111'), '[number]');
  assert.strictEqual(redactIdentifiers('2012 3456 7890 1234'), '[number]');
});

test('street addresses in capitals or lower case are removed', () => {
  assert.strictEqual(redactIdentifiers('12 SMITH STREET'), '[address]');
  assert.strictEqual(redactIdentifiers('rent at 40 george st sydney'), 'rent at [address] sydney');
  // Everyday words that are also street types stay in lower case.
  assert.strictEqual(redactIdentifiers('3 years along the way'), '3 years along the way');
});

test('numbers grouped with nonbreaking spaces or tabs are removed', () => {
  assert.strictEqual(redactIdentifiers('TFN 123 456 782'), 'TFN [tfn]');
  assert.strictEqual(redactIdentifiers('id 123 456 782'), 'id [number]');
  assert.strictEqual(redactIdentifiers('card 4111 1111 1111 1111'), 'card [number]');
  assert.strictEqual(redactIdentifiers('Account number: 1234\t5678'), 'Account number: [account]');
});

test('a labelled account number goes but the dates and amounts after it stay', () => {
  assert.strictEqual(
    redactIdentifiers('Account number: 1234 5678 2026-27 90000'),
    'Account number: [account] 2026-27 90000',
  );
  assert.strictEqual(redactIdentifiers('A/C 123456 2025-26'), 'A/C [account] 2025-26');
});

test('a tax file number beside a year goes and the year stays', () => {
  assert.strictEqual(redactIdentifiers('2026 123456782'), '2026 [number]');
  assert.strictEqual(redactIdentifiers('2025-26 123456782 90000'), '2025-26 [number] 90000');
  // Ordinary rows are untouched.
  assert.strictEqual(redactIdentifiers('2026 150000 160000'), '2026 150000 160000');
});

test('rows keep smaller amounts beside larger ones', () => {
  assert.strictEqual(redactIdentifiers('2026-27 90000 9500'), '2026-27 90000 9500');
  assert.strictEqual(redactIdentifiers('2026 150000 9500 120'), '2026 150000 9500 120');
});

test('a long token with no @ is scanned quickly', () => {
  const started = Date.now();
  redactIdentifiers('a'.repeat(50000));
  redactIdentifiers('a.'.repeat(25000));
  assert.ok(Date.now() - started < 200, 'email matching must not rescan from every position');
  assert.strictEqual(redactIdentifiers('mail jane.doe+x@example.com.au'), 'mail [email]');
});

test('day-month-year date ranges and zero amounts survive', () => {
  assert.strictEqual(redactIdentifiers('Lease dates 02-07-2026 03-07-2026'), 'Lease dates 02-07-2026 03-07-2026');
  assert.strictEqual(redactIdentifiers('Lease dates 02.07.2026 03.07.2026'), 'Lease dates 02.07.2026 03.07.2026');
  assert.strictEqual(redactIdentifiers('2026-27 0 90000'), '2026-27 0 90000');
  // Phone numbers are still caught.
  assert.strictEqual(redactIdentifiers('call 02-9123-4567'), 'call [phone]');
  assert.strictEqual(redactIdentifiers('call 0412 345 678'), 'call [phone]');
});
