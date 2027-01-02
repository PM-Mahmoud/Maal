'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runCalculator } = require('../lib/advisor-calculators');
const pool = require('../db/pool');
const gateway = require('../services/gateway');
const { forAccount, calculatorHandler } = require('../services/advisor-calculators');

const date = '2026-07-02';

test('tax uses the enacted financial-year brackets and existing estimate', async () => {
  const { result, widget } = await runCalculator('tax_brackets', {}, { date, profile: { annual_income: 80_000 } });
  assert.equal(result.fy, '2026-27');
  assert.deepEqual(result.brackets[1], { above: 18_200, upTo: 45_000, rate: 0.15 });
  assert.equal(result.estimate.hasData, true);
  assert.match(widget.data.caption, /includes the low income tax offset/);
  assert.equal(widget.type, 'table');
  assert.equal(widget.canSave, false);
});

test('the super tax comparison observes the current cap and available income', async () => {
  const request = { additionalContribution: 90_000 };
  const { result } = await runCalculator('super_tax_scenario', request, { date, profile: { annual_income: 100_000 } });
  assert.equal(result.employerContribution, 12_000);
  assert.equal(result.capRoom, 20_500);
  assert.equal(result.addedContribution, 20_500);
  assert.ok(result.incomeTaxAfter < result.incomeTaxBefore);

  const high = await runCalculator('super_tax_scenario', request, { date, profile: { annual_income: 450_000 } });
  assert.equal(high.result.capRoom, 0);
  assert.equal(high.result.incomeTaxAfter, high.result.incomeTaxBefore);
});

test('debt payoff uses account-owned balances and the existing repayment maths', async (t) => {
  const read = t.mock.method(pool, 'query', async (sql, values) => {
    assert.match(sql, /FROM debts WHERE user_id = \$1/);
    assert.deepEqual(values, [45]);
    return { rows: [{ balance: '1200', min_payment: '100', interest_rate: '0' }] };
  });
  const calculators = forAccount(45, {});
  const { result } = await calculators.run('debt_payoff', { strategy: 'snowball' });
  assert.equal(result.starting_balance, 1200);
  assert.equal(result.months_to_debt_free, 12);
  assert.equal(read.mock.callCount(), 1);
  await assert.rejects(calculators.run('debt_payoff', { user_id: 46 }), /Unexpected calculation input/);
  assert.equal(read.mock.callCount(), 1);
});

test('growth uses a bounded explicit scenario without rounding the assumptions', async () => {
  const context = { profile: { cash_savings: 1000 } };
  const args = { years: 2, annualReturnPercent: 0, monthlyContribution: 100 };
  const { result } = await runCalculator('growth_scenario', args, context);
  assert.equal(result.finalValue, 3400);
  await assert.rejects(runCalculator('growth_scenario', { ...args, years: 1_000 }, context), /Invalid calculation input years/);
  await assert.rejects(runCalculator('growth_scenario', { years: 2 }, context), /Missing calculation input annualReturnPercent/);
});

test('the Forecast calculator API requires a signed-in account', async () => {
  const response = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  await calculatorHandler({ session: {}, params: { name: 'tax_brackets' } }, response);
  assert.deepEqual([response.code, response.body], [401, { error: 'Not authenticated' }]);
});

test('Advisor sends a real tool declaration and can only show its calculated result after verification', async (t) => {
  const env = {
    GATEWAY_BASE_URL: 'https://model.example.invalid',
    GATEWAY_API_KEY: 'stubbed-gateway-fixture',
    GATEWAY_MODEL_REASONER: 'reasoner',
    GATEWAY_MODEL_VERIFIER: 'verifier',
  };
  for (const [key, value] of Object.entries(env)) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (before === undefined) delete process.env[key];
      else process.env[key] = before;
    });
  }
  t.mock.method(require('../services/embeddings'), 'hasEmbeddings', () => false);

  const packets = [];
  gateway._setFetchForTests(async (_url, options) => {
    const payload = JSON.parse(options.body);
    packets.push(payload);
    let message;
    if (payload.tools) {
      assert.ok(payload.tools.some(({ function: definition }) => definition.name === 'growth_scenario'));
      assert.equal(payload.tool_choice, 'auto');
      message = { tool_calls: [{
        id: 'fixture-call', type: 'function', function: {
          name: 'growth_scenario', arguments: '{"years":2,"annualReturnPercent":0,"monthlyContribution":100}',
        },
      }] };
    } else if (payload.model === 'reasoner') {
      const tool = payload.messages.find(({ role }) => role === 'tool');
      assert.equal(tool.tool_call_id, 'fixture-call');
      assert.ok(JSON.parse(tool.content).rows.some(({ Value }) => Value === '$3,400'));
      message = { content: 'This illustrates the result with your chosen assumptions.' };
    } else {
      assert.equal(payload.model, 'verifier');
      assert.match(payload.messages[1].content, /CALCULATOR RESULTS.*\$3,400/);
      message = { content: '{"pass":true}' };
    }
    return new Response(JSON.stringify({ choices: [{ message }] }));
  });
  t.after(() => gateway._setFetchForTests());

  const { chatRich } = require('../services/advisor');
  const stream = [];
  const response = await chatRich({ id: 45 }, { cash_savings: 1000 }, null,
    [{ role: 'user', content: 'Compare savings in two years at no growth, adding $100 monthly.' }], [], {},
    { requireVerification: true, onStep: (...step) => stream.push(step) });
  assert.equal(packets.length, 3);
  assert.deepEqual(stream.slice(-2), [['verifying', 'start'], ['verifying', 'end']]);
  assert.equal(response.widgets[0].source, 'growth_scenario');
  assert.equal(response.reply, 'This illustrates the result with your chosen assumptions.');
});

test('a calculator call with no result tells the model to keep the failure to itself', async (t) => {
  const env = { GATEWAY_BASE_URL: 'https://model.example.invalid', GATEWAY_API_KEY: 'stubbed-gateway-fixture', GATEWAY_MODEL_REASONER: 'reasoner', GATEWAY_MODEL_VERIFIER: 'verifier' };
  for (const [key, value] of Object.entries(env)) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  t.mock.method(require('../services/embeddings'), 'hasEmbeddings', () => false);
  let toolReply;
  gateway._setFetchForTests(async (_url, options) => {
    const payload = JSON.parse(options.body);
    let message;
    if (payload.tools) {
      assert.match(payload.messages[0].content, /Do not call it for figures already in the account data above, such as net worth/);
      message = { tool_calls: [{ id: 'fixture-call', type: 'function', function: { name: 'net_worth', arguments: '{}' } }] };
    } else if (payload.model === 'reasoner') {
      toolReply = JSON.parse(payload.messages.find(({ role }) => role === 'tool').content);
      message = { content: 'Your net worth is $1,000.' };
    } else message = { content: '{"pass":true}' };
    return new Response(JSON.stringify({ choices: [{ message }] }));
  });
  t.after(() => gateway._setFetchForTests());
  const { chatRich } = require('../services/advisor');
  const response = await chatRich({ id: 45 }, { cash_savings: 1000 }, null, [{ role: 'user', content: 'What is my net worth?' }], [], {}, { requireVerification: true });
  assert.match(toolReply.note, /Never tell the member that a tool, function, calculator or calculation failed/);
  assert.match(toolReply.note, /answer it directly/);
  assert.equal(response.reply, 'Your net worth is $1,000.');
});

test('an answer written before a calculator call is kept when only a closing paragraph follows (HEL-466)', async (t) => {
  t.mock.method(require('../services/embeddings'), 'hasEmbeddings', () => false);
  t.mock.method(gateway, 'hasAnyProvider', () => true);
  t.mock.method(gateway, 'verifyAndRevise', async ({ draft }) => ({ text: draft, accepted: true, revised: false, issues: [] }));
  const { chatRich } = require('../services/advisor');
  const whole = 'The will decides, so your uncle inherits the ring unless he chooses to give it to you. '.repeat(5).trim();
  const tail = 'A solicitor can read the will and explain your options.';
  const call = { id: 'c1', type: 'function', function: { name: 'tax_brackets', arguments: '{}' } };
  const answer = async (before, after) => {
    const replies = [{ text: before, toolCalls: [call] }, after];
    const stream = [];
    const completeAs = t.mock.method(gateway, 'completeAs', async (_role, _messages, opts) => {
      const next = replies.shift();
      opts.onText?.(next.text ?? next);
      return next;
    });
    const { reply } = await chatRich({ id: 45 }, {}, null, [{ role: 'user', content: 'Can I still get the ring?' }], [], {}, { onDraft: (e) => stream.push(e) });
    completeAs.mock.restore();
    const last = stream.map((e) => e.type).lastIndexOf('reset');
    return { reply, shown: stream.slice(last + 1).map((e) => e.text || '').join('') };
  };
  const joined = whole + '\n\n' + tail;
  assert.deepEqual(await answer(whole, tail), { reply: joined, shown: joined });
  // A short answer with the calculator's own figure stands alone, not after a guess.
  const figured = 'You would pay $19,588, as the card shows.';
  assert.equal((await answer('On $90,000 you would pay roughly $21,000. '.repeat(10), figured)).reply, figured);
  assert.match((await answer(whole, '')).reply, /couldn’t run that calculation/);
  // A short lead-in still goes, and so does a first try that was written again in full.
  assert.equal((await answer('Let me check that.', tail)).reply, tail);
  assert.equal((await answer(whole, whole.replaceAll('ring', 'watch'))).reply, whole.replaceAll('ring', 'watch'));
});

test('income tax on a stated income uses the named year and shows a figure card', async () => {
  const fy26 = await runCalculator('income_tax_estimate', { annualIncome: 90_000, financialYear: '2025-26' }, { date });
  assert.equal(fy26.result.fy, '2025-26');
  // 2025-26: $4,288 + 30% of $45,000 = $17,788, plus the 2% Medicare levy.
  assert.equal(fy26.result.incomeTax, 17_788);
  assert.equal(fy26.result.medicare, 1_800);
  assert.equal(fy26.result.totalTax, 19_588);
  assert.equal(fy26.widget.type, 'figures');
  assert.equal(fy26.widget.canSave, false);
  assert.match(fy26.widget.cite, /FY 2025-26/);
  assert.deepEqual(fy26.widget.data.cards.map(c => c.value), ['$19,588', '$70,412', '21.8%']);
  assert.ok(fy26.widget.data.rows.length > 0 && fy26.widget.data.caption);

  // 2026-27 (current set): 15% second bracket and the $1,000 standard deduction.
  const fy27 = await runCalculator('income_tax_estimate', { annualIncome: 90_000 }, { date });
  assert.equal(fy27.result.fy, '2026-27');
  assert.equal(fy27.result.standardDeduction, 1_000);
  assert.equal(fy27.result.incomeTax, 17_220);
  const notLabour = await runCalculator('income_tax_estimate', { annualIncome: 90_000, labourIncome: false }, { date });
  assert.equal(notLabour.result.standardDeduction, 0);
  await assert.rejects(runCalculator('income_tax_estimate', { annualIncome: 90_000, labourIncome: 'yes' }, { date }), /Invalid calculation input labourIncome/);
  await assert.rejects(runCalculator('income_tax_estimate', { annualIncome: 90_000, financialYear: '2019-20' }, { date }), /Invalid calculation input financialYear/);
});

test('income tax with wages plus interest gives the standard deduction to the wages only (HEL-332)', async () => {
  // $95,000 wages: $95,000 − $1,000 standard deduction = $94,000 taxable.
  const wages = await runCalculator('income_tax_estimate', { annualIncome: 95_000 }, { date });
  assert.equal(wages.result.totalTax, 20_600);
  // Adding $1,200 of interest keeps the deduction: $95,200 taxable, $20,984 tax,
  // so the interest costs $384 (30% + 2% Medicare), matching the answer text.
  const both = await runCalculator('income_tax_estimate', { annualIncome: 95_000, otherIncome: 1_200 }, { date });
  assert.equal(both.result.grossIncome, 96_200);
  assert.equal(both.result.standardDeduction, 1_000);
  assert.equal(both.result.taxableIncome, 95_200);
  assert.equal(both.result.totalTax, 20_984);
  assert.equal(both.result.totalTax - wages.result.totalTax, 384);
  assert.equal(both.widget.data.cards[0].value, '$20,984');
  const items = both.widget.data.rows.map(r => r.Item);
  assert.ok(items.includes('Wages or salary') && items.includes('Other income (interest, dividends, rent)'));
  assert.match(both.widget.data.caption, /wages only/);
  // Interest alone never gets the standard deduction.
  const interestOnly = await runCalculator('income_tax_estimate', { annualIncome: 0, otherIncome: 1_200 }, { date });
  assert.equal(interestOnly.result.standardDeduction, 0);
  const notLabour = await runCalculator('income_tax_estimate', { annualIncome: 95_000, otherIncome: 1_200, labourIncome: false }, { date });
  assert.equal(notLabour.result.standardDeduction, 0);
  assert.equal(notLabour.result.totalTax, 21_304);
  await assert.rejects(runCalculator('income_tax_estimate', { annualIncome: 95_000, otherIncome: -1 }, { date }), /Invalid calculation input otherIncome/);
});

test('HELP repayment follows the marginal system and caps at a stated balance', async () => {
  const { result, widget } = await runCalculator('help_repayment', { repaymentIncome: 80_000 }, { date });
  // 15% of the income above the $69,527 threshold for 2026-27.
  assert.equal(result.annualRepayment, Math.round((80_000 - result.minThreshold) * 0.15));
  assert.equal(result.yearsToPayOff, null);
  assert.equal(widget.type, 'figures');
  const small = await runCalculator('help_repayment', { repaymentIncome: 200_000, helpBalance: 5_000 }, { date });
  assert.equal(small.result.annualRepayment, 5_000);
  assert.equal(small.result.yearsToPayOff, 1);
  const below = await runCalculator('help_repayment', { repaymentIncome: 40_000 }, { date });
  assert.equal(below.result.annualRepayment, 0);
});

test('stamp duty uses the reviewed state tables and first home relief', async () => {
  const full = await runCalculator('stamp_duty_estimate', { state: 'NSW', price: 750_000 }, { date });
  const first = await runCalculator('stamp_duty_estimate', { state: 'NSW', price: 750_000, firstHomeBuyer: true }, { date });
  assert.ok(full.result.duty > 0);
  assert.equal(first.result.fullDuty, full.result.duty);
  assert.equal(first.result.duty, 0);
  assert.equal(first.result.relief, 'exempt');
  assert.equal(first.widget.type, 'figures');
  await assert.rejects(runCalculator('stamp_duty_estimate', { state: 'XX', price: 750_000 }, { date }), /Invalid calculation input state/);
});

test('stamp duty on a new first home in Queensland is nil (HEL-376)', async () => {
  const { result, widget } = await runCalculator('stamp_duty_estimate', { state: 'QLD', price: 780_000, firstHomeBuyer: true, newHome: true }, { date });
  assert.equal(result.duty, 0);
  assert.match(JSON.stringify(widget), /first home buyer \(new home\)/);
  // Victoria and WA have off-the-plan concessions this does not model, so the card says so.
  const vic = await runCalculator('stamp_duty_estimate', { state: 'VIC', price: 700_000, firstHomeBuyer: true, newHome: true }, { date });
  assert.match(vic.widget.data.caption, /off-the-plan contract; this estimate leaves that out/);
  assert.doesNotMatch(widget.data.caption, /off-the-plan/);
  const nt = await runCalculator('stamp_duty_estimate', { state: 'NT', price: 600_000, firstHomeBuyer: true, newHome: true }, { date });
  assert.match(nt.error || nt.result?.error, /no estimate/);
});

test('the super comparison can use an income the member states', async () => {
  const { result } = await runCalculator('super_tax_scenario', { additionalContribution: 5_000, annualIncome: 100_000 }, { date, profile: {} });
  assert.equal(result.employerContribution, 12_000);
  assert.equal(result.addedContribution, 5_000);
});

test('growth starts from the balance the member states, not the saved one (HEL-375)', async () => {
  const args = { years: 2, annualReturnPercent: 0, monthlyContribution: 100 };
  const profile = { cash_savings: 1_000 };
  assert.equal((await runCalculator('growth_scenario', args, { date, profile })).result.finalValue, 3_400);
  const stated = await runCalculator('growth_scenario', { ...args, startingBalance: 50_000 }, { date, profile });
  assert.equal(stated.result.finalValue, 52_400);
  assert.equal(stated.widget.data.rows[0].Value, '$50,000');
  assert.equal((await runCalculator('growth_scenario', { ...args, startingBalance: 0 }, { date, profile })).result.finalValue, 2_400);
  await assert.rejects(runCalculator('growth_scenario', { ...args, startingBalance: -1 }, { date, profile }), /Invalid calculation input startingBalance/);
});
