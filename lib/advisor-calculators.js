'use strict';

const { CONSTANT_SETS, getConstants, computeIncomeTax, computeHecsRepayment } = require('./au-constants');
const { STATES, estimateStampDuty } = require('./stamp-duty');
const { estimateTax } = require('./tax');
const { compoundGrowth } = require('./calc');
const { debtPayoff } = require('./planning');

const currency = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 0 });
const aud = value => currency.format(value);
const pct = rate => `${Math.round(rate * 10000) / 100}%`;
const nonnegative = (value) => {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
};

// Financial years with a reviewed constants set. A calculator that takes
// financialYear works out figures for that year; without it, the current one.
const FINANCIAL_YEARS = Object.keys(CONSTANT_SETS).sort();
const financialYear = { type: 'string', enum: FINANCIAL_YEARS };
const fyDate = (fy, date) => (fy ? `${fy.slice(0, 4)}-07-01` : date);

const properties = {
  tax_brackets: {},
  super_tax_scenario: {
    additionalContribution: { type: 'number', minimum: 0, maximum: 1_000_000 },
    annualIncome: { type: 'number', minimum: 0, maximum: 10_000_000 },
  },
  income_tax_estimate: {
    annualIncome: { type: 'number', minimum: 0, maximum: 10_000_000 },
    financialYear,
    labourIncome: { type: 'boolean' },
    otherIncome: { type: 'number', minimum: 0, maximum: 10_000_000 },
  },
  help_repayment: {
    repaymentIncome: { type: 'number', minimum: 0, maximum: 10_000_000 },
    helpBalance: { type: 'number', minimum: 0, maximum: 1_000_000 },
    financialYear,
  },
  stamp_duty_estimate: {
    state: { type: 'string', enum: STATES },
    price: { type: 'number', minimum: 1, maximum: 50_000_000 },
    firstHomeBuyer: { type: 'boolean' },
    newHome: { type: 'boolean' },
  },
  debt_payoff: {
    strategy: { type: 'string', enum: ['avalanche', 'snowball'] },
    extraMonthlyPayment: { type: 'number', minimum: 0, maximum: 100_000 },
  },
  growth_scenario: {
    years: { type: 'integer', minimum: 1, maximum: 60 },
    annualReturnPercent: { type: 'number', minimum: -50, maximum: 25 },
    startingBalance: { type: 'number', minimum: 0, maximum: 100_000_000 },
    monthlyContribution: { type: 'number', minimum: 0, maximum: 100_000 },
  },
};
const descriptions = {
  tax_brackets: 'Show Australian resident marginal brackets for the current financial year and the signed-in person’s tax estimate when income is available. When the user states an income, use income_tax_estimate for the tax on it instead.',
  super_tax_scenario: 'Compare a voluntary concessional super contribution the user explicitly specifies against the current financial year’s cap and income tax. Uses annualIncome when the user states an income, otherwise the signed-in person’s recorded income. Education only.',
  income_tax_estimate: 'Work out Australian resident income tax, Medicare levy, the low income tax offset and take-home pay for an annual income the user states (for example "tax on $90,000"). Use this whenever a question names an income figure, even a hypothetical one. labourIncome is false only when annualIncome is not wages or salary (it then skips the work-related standard deduction where a year has one). When the user has wages plus other income such as interest, dividends or rent, put the wages in annualIncome and the other income in otherIncome, in one call: only the wages get the standard deduction. For the extra tax on the other income, compare with a call on the wages alone.',
  help_repayment: 'Work out the compulsory HELP (HECS) repayment for a repayment income the user states, for the current or a named financial year. Add helpBalance only when the user states their balance.',
  stamp_duty_estimate: 'Estimate transfer (stamp) duty on a home to live in, for a state or territory and price the user states, with first home buyer relief when they say they are a first home buyer. Set newHome to true when the home is brand new or off the plan, because some states charge a first home buyer nothing on a new home. Without it the relief is for an established home. Excludes foreign buyer surcharges.',
  debt_payoff: 'Compare debt repayment strategies against the signed-in person’s recorded debts. Use the optional monthly payment only when stated by the user. Do not use it when the user states debts, balances or rates of their own: it can only model the recorded ones.',
  growth_scenario: 'Project savings using the explicitly stated years and hypothetical annual return. Set startingBalance when the user states the amount they are starting from, otherwise it starts from the signed-in person’s recorded cash savings. Ask for missing assumptions rather than inventing them.',
};
const required = {
  tax_brackets: [], super_tax_scenario: ['additionalContribution'], debt_payoff: [],
  growth_scenario: ['years', 'annualReturnPercent'],
  income_tax_estimate: ['annualIncome'], help_repayment: ['repaymentIncome'],
  stamp_duty_estimate: ['state', 'price'],
};

const definitions = Object.keys(properties).map(name => ({
  name,
  description: descriptions[name],
  parameters: { type: 'object', properties: properties[name], required: required[name], additionalProperties: false },
}));

function validateCalculator(name, args) {
  if (!Object.hasOwn(properties, name)) throw new RangeError('Unknown calculator.');
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new TypeError('Provide calculation inputs as an object.');
  for (const key of required[name]) {
    if (!Object.hasOwn(args, key)) throw new TypeError(`Missing calculation input ${key}.`);
  }
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties[name], key)) throw new TypeError('Unexpected calculation input.');
    const rule = properties[name][key];
    const valid = rule.enum ? rule.enum.includes(value)
      : rule.type === 'boolean' ? typeof value === 'boolean'
      : Number.isFinite(value) && value >= rule.minimum && value <= rule.maximum
        && (rule.type !== 'integer' || Number.isInteger(value));
    if (!valid) throw new TypeError(`Invalid calculation input ${key}.`);
  }
}

function widget(source, title, caption, rows) {
  return {
    source, title, type: 'table', canSave: false,
    data: {
      caption,
      columns: ['Item', 'Value'],
      rows: rows.map(([Item, Value]) => ({ Item, Value })),
    },
  };
}

// A figure card (Silvia-style answer card): headline figures on top, the
// breakdown table beneath, the assumptions as a caption and the source the
// figures come from. Every value is worked out here, never by the model.
function figures(source, title, caption, cards, rows, cite) {
  return {
    source, title, type: 'figures', canSave: false, cite,
    data: {
      caption,
      cards: cards.map(([label, value]) => ({ label, value })),
      columns: ['Item', 'Value'],
      rows: rows.map(([Item, Value]) => ({ Item, Value })),
    },
  };
}

const constantsCite = fy => `ATO rates for FY ${fy} (HelloMaal reviewed figures)`;

function marginalRate(taxableIncome, constants) {
  const bracket = constants.incomeTaxBrackets.find(({ upTo }) => taxableIncome <= upTo)
    || constants.incomeTaxBrackets[constants.incomeTaxBrackets.length - 1];
  return bracket.rate + constants.medicare.levyRate;
}

function incomeTaxEstimate(args, date) {
  const when = fyDate(args.financialYear, date);
  const constants = getConstants(when);
  const main = args.annualIncome;
  const other = args.otherIncome > 0 ? args.otherIncome : 0;
  // Only wages or salary earn the standard deduction: other income (interest,
  // dividends, rent) never does, and annualIncome only when labourIncome isn't false.
  const labourIncome = args.labourIncome === false ? 0 : main;
  const t = computeIncomeTax(main + other, when, { labourIncome });
  const rows = other > 0
    ? [[args.labourIncome === false ? 'Main income' : 'Wages or salary', aud(main)], ['Other income (interest, dividends, rent)', aud(other)], ['Total income', aud(t.grossIncome)]]
    : [['Annual income', aud(t.grossIncome)]];
  if (t.standardDeduction > 0) rows.push(['Standard deduction (work-related expenses)', `−${aud(t.standardDeduction)}`]);
  rows.push(
    ['Taxable income', aud(t.taxableIncome)],
    ['Income tax after the low income tax offset', aud(t.incomeTax)],
    ['Medicare levy', aud(t.medicare)],
    ['Total tax', aud(t.totalTax)],
    ['Take-home per month', aud(t.netIncome / 12)],
    ['Marginal rate including Medicare levy', pct(marginalRate(t.taxableIncome, constants))],
  );
  const sdNote = t.standardDeduction > 0
    ? ` Includes the standard deduction for work-related expenses, which replaces itemised work claims up to that amount${other > 0 ? ' and applies to wages only, not other income' : ''}.`
    : '';
  return {
    result: { ...t, marginalRate: marginalRate(t.taxableIncome, constants) },
    widget: figures('income_tax_estimate', `Income tax on ${aud(t.grossIncome)} · FY ${t.fy}`,
      `Australian resident, full year. Includes the low income tax offset and the 2% Medicare levy with its low-income reduction.${sdNote} Excludes HELP, the Medicare levy surcharge, other deductions and offsets.`,
      [['Total tax', aud(t.totalTax)], ['Take-home', aud(t.netIncome)], ['Effective rate', `${t.effectiveRate}%`]],
      rows, constantsCite(t.fy)),
  };
}

function helpRepayment(args, date) {
  const when = fyDate(args.financialYear, date);
  const { hecs } = getConstants(when);
  const hasBalance = Object.hasOwn(args, 'helpBalance') && args.helpBalance > 0;
  // Without a stated balance, show the compulsory repayment uncapped.
  const r = computeHecsRepayment(args.repaymentIncome, hasBalance ? args.helpBalance : Number.MAX_SAFE_INTEGER, when);
  const share = r.repaymentIncome > 0 ? Math.round((r.annualRepayment / r.repaymentIncome) * 1000) / 10 : 0;
  const rows = [
    ['Repayment income', aud(r.repaymentIncome)],
    ['Repayments start above', aud(hecs.minThreshold)],
    ['Compulsory repayment for the year', aud(r.annualRepayment)],
    ['Share of repayment income', `${share}%`],
  ];
  if (hasBalance) rows.push(['Years to repay at this income', r.yearsToPayOff ?? 'Not repaying at this income']);
  return {
    result: { ...r, yearsToPayOff: hasBalance ? r.yearsToPayOff : null, minThreshold: hecs.minThreshold },
    widget: figures('help_repayment', `HELP repayment on ${aud(r.repaymentIncome)} · FY ${r.fy}`,
      'Compulsory repayment under the marginal system, worked out on repayment income (taxable income plus reportable fringe benefits, net investment losses, reportable super contributions and exempt foreign income). Ignores indexation and voluntary repayments.',
      [['Repayment a year', aud(r.annualRepayment)], ['Per fortnight (approx.)', aud(r.annualRepayment / 26)], ['Share of income', `${share}%`]],
      rows, constantsCite(r.fy)),
  };
}

function stampDutyEstimate(args, date) {
  const asOf = typeof date === 'string' ? date : date?.toISOString().slice(0, 10);
  const firstHome = args.firstHomeBuyer === true;
  const newHome = args.newHome === true;
  const d = estimateStampDuty({ state: args.state, price: args.price, firstHomeBuyer: firstHome, newHome, asOf });
  if (!d && firstHome && newHome) return { error: `First home relief on a new home in ${args.state} depends on more than the price, so there is no estimate. Give no figure and point to the state revenue office.` };
  if (!d) return { error: 'Stamp duty for that state is unavailable.' };
  const relief = d.fullDuty - d.duty;
  const reliefText = { none: 'None', exempt: 'Exempt', reduced: 'Reduced' }[d.relief];
  const rows = [
    ['State or territory', d.state],
    ['Price', aud(args.price)],
    ['Duty without first home relief', aud(d.fullDuty)],
  ];
  if (firstHome) rows.push(['First home buyer relief', reliefText], ['Duty payable', aud(d.duty)]);
  return {
    result: d,
    widget: figures('stamp_duty_estimate', `Stamp duty · ${d.state} · ${aud(args.price)}`,
      `Estimate for a home bought to live in${firstHome ? ` by a first home buyer (${newHome ? 'new' : 'established'} home)` : ''}. Excludes foreign buyer surcharges, land tax and rounding.${newHome && d.duty > 0 ? ' Some states cut duty further on an off-the-plan contract; this estimate leaves that out, so the real amount may be lower.' : ''} Check the final amount with ${d.office || 'the state revenue office'}.`,
      firstHome
        ? [['Duty payable', aud(d.duty)], ['Relief', aud(relief)], ['Without relief', aud(d.fullDuty)]]
        : [['Duty payable', aud(d.duty)], ['Share of price', `${Math.round((d.duty / args.price) * 1000) / 10}%`]],
      rows, `${d.office || 'State revenue office'} duty rates (HelloMaal reviewed figures)`),
  };
}

function taxBrackets(profile, date) {
  const constants = getConstants(date);
  const estimate = estimateTax(profile, date);
  let lower = 0;
  const brackets = constants.incomeTaxBrackets.map(({ upTo, rate }) => {
    const bracket = { above: lower, upTo: Number.isFinite(upTo) ? upTo : null, rate };
    lower = upTo;
    return bracket;
  });
  const rows = brackets.map(({ above, upTo, rate }) => [
    upTo == null ? `Over ${aud(above)}` : `${aud(above ? above + 1 : 0)}–${aud(upTo)}`, pct(rate),
  ]);
  const hasSd = estimate.hasData && estimate.standardDeduction > 0;
  if (hasSd) rows.push(['Standard deduction (work-related expenses)', aud(estimate.standardDeduction)]);
  if (estimate.hasData) rows.push(['Indicative annual take-home', aud(estimate.takeHome)]);
  return {
    result: { fy: constants.fy, brackets, estimate },
    widget: widget('tax_brackets', `Income tax brackets · FY ${constants.fy}`,
      hasSd
        ? 'Resident rates. The take-home estimate includes the low income tax offset, the simple Medicare and HELP amounts and the standard deduction, assuming all profile income is labour income and no other work-related expenses are claimed. It excludes other deductions and offsets.'
        : 'Resident rates. The take-home estimate includes the low income tax offset and the simple Medicare and HELP amounts, and excludes deductions and other offsets.', rows),
  };
}

async function superTaxScenario(profile, args, date) {
  const income = nonnegative(Object.hasOwn(args, 'annualIncome') ? args.annualIncome : profile.annual_income);
  if (!income) return { error: 'Add annual income to your profile to compare super contributions.' };
  const { fy, super: superRules } = getConstants(date);
  const { remainingConcessionalCap } = await import('../shared/super-contrib.mjs');
  const employerContribution = Math.round(income * superRules.sgRate);
  const capRoom = remainingConcessionalCap(employerContribution, superRules.concessionalCap);
  const addedContribution = Math.min(args.additionalContribution, capRoom, income);
  const incomeTaxBefore = computeIncomeTax(income, date).totalTax;
  const incomeTaxAfter = computeIncomeTax(income - addedContribution, date).totalTax;
  const result = { fy, employerContribution, capRoom, addedContribution, incomeTaxBefore, incomeTaxAfter };
  return {
    result,
    widget: widget('super_tax_scenario', 'Super and tax scenario',
      'Modelled employer super on salary and the standard cap. Excludes other contributions, employer contribution base limits and HELP.',
      [['Estimated employer contribution', aud(employerContribution)], ['Remaining cap', aud(capRoom)],
       ['Modelled extra contribution', aud(addedContribution)], ['Before · income tax and Medicare', aud(incomeTaxBefore)],
       ['With extra contribution · income tax and Medicare', aud(incomeTaxAfter)]]),
  };
}

function existingDebtScenario(debts, args, date) {
  if (!debts.some(({ balance }) => nonnegative(balance))) return { error: 'No debt balances are available to model.' };
  const input = debts.map((debt, index) => ({
    id: index, label: `Debt ${index + 1}`,
    balance: nonnegative(debt.balance), interest_rate: nonnegative(debt.interest_rate), min_payment: nonnegative(debt.min_payment),
  }));
  const result = debtPayoff(input, {
    strategy: args.strategy || 'avalanche', extraMonthly: args.extraMonthlyPayment || 0,
    asOf: typeof date === 'string' ? date : date?.toISOString().slice(0, 10),
  });
  return {
    result,
    widget: widget('debt_payoff', 'Debt repayment scenario',
      'Illustration based on recorded debts, rates and minimum payments. The model excludes fees and future changes to rates and payments.',
      [['Monthly payment', aud(result.monthly_budget)], ['Starting balance', aud(result.starting_balance)],
       ['Modelled interest', result.feasible ? aud(result.total_interest) : 'Unavailable'],
       ['Months to repay', result.months_to_debt_free ?? 'No payoff within the model']]),
  };
}

function growthScenario(profile, args) {
  const startingBalance = nonnegative(Object.hasOwn(args, 'startingBalance') ? args.startingBalance : profile.cash_savings);
  const result = compoundGrowth({
    principal: startingBalance, annualRate: args.annualReturnPercent / 100, years: args.years,
    monthlyContribution: args.monthlyContribution || 0,
  });
  return {
    result,
    widget: widget('growth_scenario', 'Growth scenario',
      'Illustration with a fixed return. Excludes tax, inflation and fees. Actual returns vary.',
      [['Starting cash balance', aud(startingBalance)], ['Assumed annual return', pct(result.effectiveAnnualRate)],
       ['Projection in years', args.years], ['Total contributed', aud(result.totalContributed)], ['Projected balance', aud(result.finalValue)]]),
  };
}

async function runCalculator(name, args, { profile = {}, debts = [], date } = {}) {
  validateCalculator(name, args);
  switch (name) {
    case 'tax_brackets': return taxBrackets(profile, date);
    case 'super_tax_scenario': return superTaxScenario(profile, args, date);
    case 'debt_payoff': return existingDebtScenario(debts, args, date);
    case 'growth_scenario': return growthScenario(profile, args);
    case 'income_tax_estimate': return incomeTaxEstimate(args, date);
    case 'help_repayment': return helpRepayment(args, date);
    case 'stamp_duty_estimate': return stampDutyEstimate(args, date);
  }
}

module.exports = { definitions, validateCalculator, runCalculator };
