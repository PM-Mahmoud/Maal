'use strict';
// Deterministic tests for lib/au-constants.js — including the ANNUAL REVIEW
// CONTRACT: the freshness test FAILS when the financial year containing
// today's date has no reviewed constants entry. When this fails every July,
// that is by design — review the figures against the ATO, add/update the FY
// entry with a `reviewed` date, and re-run.

const assert = require('assert');
const {
  CONSTANT_SETS,
  fyForDate,
  getConstants,
  computeIncomeTax,
  standardDeduction,
  computeHecsRepayment,
  medicareLevy,
  buildConstantsPrompt,
} = require('../lib/au-constants');
const { estimateTax } = require('../lib/tax');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (e) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${e.message}`);
    failed++;
  }
}

// ─── FY lookup ────────────────────────────────────────────────────────────────
console.log('\nfyForDate / getConstants');

test('AU financial year boundaries (1 July)', () => {
  assert.strictEqual(fyForDate('2026-06-30'), '2025-26');
  assert.strictEqual(fyForDate('2026-07-01'), '2026-27');
  assert.strictEqual(fyForDate('2027-01-15'), '2026-27');
  assert.strictEqual(fyForDate('2025-12-31'), '2025-26');
});

test('date-based lookup returns the set in force on that date', () => {
  assert.strictEqual(getConstants('2026-06-15').fy, '2025-26');
  assert.strictEqual(getConstants('2026-07-15').fy, '2026-27');
});

test('historical FY2025-26 set keeps its own rates (16% second bracket)', () => {
  const c = getConstants('2026-01-01');
  assert.strictEqual(c.incomeTaxBrackets[1].rate, 0.16);
  assert.strictEqual(c.hecs.minThreshold, 67000);
  assert.strictEqual(c.super.concessionalCap, 30000);
});

test('date before the earliest constants entry falls back to the oldest set and flags stale', () => {
  const c = getConstants('2024-01-01'); // FY2023-24 — no entry exists
  assert.strictEqual(c.stale, true);
  assert.strictEqual(c.wantedFy, '2023-24');
  assert.strictEqual(c.fy, '2025-26'); // best-effort fallback to the oldest known set
});

// ─── FRESHNESS ALARM (annual review contract) ─────────────────────────────────
console.log('\nfreshness (annual review contract)');

test('current FY has a reviewed constants entry — if this fails, review the figures against the ATO and add the FY entry', () => {
  const fy = fyForDate();
  const set = CONSTANT_SETS[fy];
  assert.ok(set, 'No constants entry for current FY ' + fy + ' — annual review required (lib/au-constants.js)');
  assert.ok(set.reviewed, 'Constants entry for FY ' + fy + ' has no `reviewed` date — a human must verify the figures');
  assert.ok(!getConstants().stale, 'getConstants() fell back to a stale set');
});

test('every set has sources and an effectiveFrom of 1 July', () => {
  for (const set of Object.values(CONSTANT_SETS)) {
    assert.ok(Array.isArray(set.sources) && set.sources.length > 0, set.fy + ' missing sources');
    assert.ok(set.effectiveFrom.endsWith('-07-01'), set.fy + ' effectiveFrom must be 1 July');
    assert.strictEqual(fyForDate(set.effectiveFrom), set.fy, set.fy + ' effectiveFrom/fy mismatch');
  }
});

test('invariant sanity: SG 12% final, CGT 50% discount >12 months', () => {
  for (const set of Object.values(CONSTANT_SETS)) {
    assert.strictEqual(set.super.sgRate, 0.12, set.fy + ' SG rate');
    assert.strictEqual(set.cgt.discountRate, 0.50, set.fy + ' CGT discount');
    assert.strictEqual(set.cgt.discountMinHoldMonths, 12, set.fy + ' CGT hold period');
  }
});

// ─── Income tax (FY2026-27: 15% second bracket) ───────────────────────────────
console.log('\ncomputeIncomeTax (FY2026-27)');

const D = '2026-07-15'; // a date inside FY2026-27

test('$45,000: $4,020 bracket tax − $325 LITO + $900 Medicare = $4,595', () => {
  const r = computeIncomeTax(45000, D, { standardDeduction: false });
  assert.strictEqual(r.incomeTax, 3695);
  assert.strictEqual(r.medicare, 900);
  assert.strictEqual(r.totalTax, 4595);
  assert.strictEqual(r.netIncome, 40405);
});

test('$100,000: $20,520 bracket tax (no LITO) + $2,000 Medicare = $22,520', () => {
  const r = computeIncomeTax(100000, D, { standardDeduction: false });
  assert.strictEqual(r.incomeTax, 20520);
  assert.strictEqual(r.medicare, 2000);
  assert.strictEqual(r.totalTax, 22520);
});

test('$18,200: zero tax, zero Medicare (below low-income threshold)', () => {
  const r = computeIncomeTax(18200, D, { standardDeduction: false });
  assert.strictEqual(r.totalTax, 0);
});

// ─── Medicare levy low-income shading-in band ─────────────────────────────────
console.log('\nmedicareLevy (low-income phase-in)');

test('at/below the lower threshold ($28,011): no levy', () => {
  assert.strictEqual(medicareLevy(28011, D), 0);
  assert.strictEqual(medicareLevy(25000, D), 0);
});

test('inside the band: 10c per $1 over the lower threshold, not 2% of the whole', () => {
  // $30,000 → (30000 - 28011) * 0.10 = $198.90 (a flat 2% would be $600)
  assert.ok(Math.abs(medicareLevy(30000, D) - 198.9) < 0.01);
  assert.ok(medicareLevy(30000, D) < 30000 * 0.02, 'phase-in must be below the full 2%');
});

test('at/above the upper threshold ($35,013): full 2% of total income', () => {
  assert.ok(Math.abs(medicareLevy(35013, D) - 35013 * 0.02) < 0.5);
  assert.strictEqual(medicareLevy(50000, D), 1000); // 50000 * 0.02
});

test('the band is continuous where it meets the full-levy line', () => {
  const m = getConstants(D).medicare;
  const atCeilingPhaseIn = (m.lowIncomeSingleUpper - m.lowIncomeSingle) * m.phaseInRate;
  const atCeilingFull = m.lowIncomeSingleUpper * m.levyRate;
  assert.ok(Math.abs(atCeilingPhaseIn - atCeilingFull) < 1, 'phase-in and full 2% must meet at the upper threshold');
});

test('same income taxed MORE in FY2025-26 (16% vs 15% second bracket)', () => {
  const now = computeIncomeTax(45000, D, { standardDeduction: false }).totalTax;
  const prior = computeIncomeTax(45000, '2026-06-15', { standardDeduction: false }).totalTax;
  assert.strictEqual(prior - now, 268); // the legislated $268 cut
});

// ─── Standard deduction (from 2026-27) ────────────────────────────────────────
console.log('\nstandardDeduction');

test('standardDeduction is limited to labour income and capped at $1,000', () => {
  assert.strictEqual(standardDeduction(500, D), 500);
  assert.strictEqual(standardDeduction(5000, D), 1000);
  assert.strictEqual(standardDeduction(5000, '2026-01-01'), 0, 'not available in 2025-26');
});

test('2025-26 is unchanged: computeIncomeTax equals the opt-out result', () => {
  const a = computeIncomeTax(100000, '2026-01-01');
  assert.deepStrictEqual(a, Object.assign(computeIncomeTax(100000, '2026-01-01', { standardDeduction: false }), {}));
  assert.strictEqual(a.standardDeduction, 0);
  assert.strictEqual(a.taxableIncome, 100000);
});

test('2026-27 $100,000: deduction of $1,000 comes off before brackets and Medicare', () => {
  const r = computeIncomeTax(100000, D);
  assert.strictEqual(r.grossIncome, 100000);
  assert.strictEqual(r.standardDeduction, 1000);
  assert.strictEqual(r.taxableIncome, 99000);
  assert.strictEqual(r.incomeTax, 20220);
  assert.strictEqual(r.medicare, 1980);
  assert.strictEqual(r.totalTax, 22200);
  assert.strictEqual(r.netIncome, 77800);
});

test('2026-27 $600: deduction limited to income, no tax', () => {
  const r = computeIncomeTax(600, D);
  assert.strictEqual(r.standardDeduction, 600);
  assert.strictEqual(r.taxableIncome, 0);
  assert.strictEqual(r.totalTax, 0);
});

test('HELP repayment income is taxable income: the deduction is not added back', () => {
  // 15% x (99,000 - 69,528) in 2026-27; 15% x (100,000 - 69,528) rounds to 4,571 only without a deduction
  assert.strictEqual(estimateTax({ annual_income: 100000, hecs_balance: 50000 }, D).hecs, 4421);
  assert.strictEqual(estimateTax({ annual_income: 100000, hecs_balance: 50000 }, '2026-01-01').hecs, 4950);
});

// ─── HECS marginal system (FY2026-27) ─────────────────────────────────────────
console.log('\ncomputeHecsRepayment (FY2026-27 marginal system)');

test('below $69,528 threshold: no repayment', () => {
  assert.strictEqual(computeHecsRepayment(69000, 20000, D).annualRepayment, 0);
});

test('$80,000: 15c on income above threshold = $1,571', () => {
  assert.strictEqual(computeHecsRepayment(80000, 50000, D).annualRepayment, 1571);
});

test('$150,000: $9,028 band 1 + 17c band 2 = $12,476', () => {
  assert.strictEqual(computeHecsRepayment(150000, 50000, D).annualRepayment, 12476);
});

test('$200,000 (above $186,050): flat 10% of total income = $20,000', () => {
  assert.strictEqual(computeHecsRepayment(200000, 50000, D).annualRepayment, 20000);
});

test('repayment never exceeds the remaining balance', () => {
  assert.strictEqual(computeHecsRepayment(200000, 5000, D).annualRepayment, 5000);
});

test('zero HECS balance never triggers a repayment regardless of income', () => {
  const r = computeHecsRepayment(300000, 0, D);
  assert.strictEqual(r.annualRepayment, 0);
  assert.strictEqual(r.yearsToPayOff, null);
});

test('negative taxable income is clamped to zero (no negative tax)', () => {
  const r = computeIncomeTax(-5000, D, { standardDeduction: false });
  assert.strictEqual(r.grossIncome, 0);
  assert.strictEqual(r.totalTax, 0);
  assert.strictEqual(r.netIncome, 0);
});

test('band boundaries are continuous (no cliff in the repayment curve)', () => {
  for (const set of Object.values(CONSTANT_SETS)) {
    const h = set.hecs;
    const band1Total = (h.band1To - h.minThreshold) * h.band1Rate;
    const marginalAtSwitch = band1Total + (h.tenPercentAbove - h.band1To) * h.band2Rate;
    const flatAtSwitch = h.tenPercentAbove * 0.10;
    assert.ok(Math.abs(marginalAtSwitch - flatAtSwitch) < 2,
      set.fy + ': marginal curve (' + marginalAtSwitch.toFixed(0) + ') must meet 10% rule (' + flatAtSwitch.toFixed(0) + ') at $' + h.tenPercentAbove);
  }
});

// ─── lib/tax.js consumes the same constants ───────────────────────────────────
console.log('\nlib/tax.js (single source of truth)');

test('estimateTax uses the current-FY brackets and HECS bands', () => {
  // estimateTax is computeIncomeTax plus HELP, so the parts must match exactly.
  const r = estimateTax({ annual_income: 100000, hecs_balance: 30000 });
  const expected = computeIncomeTax(100000);
  assert.strictEqual(r.incomeTax, expected.incomeTax);
  assert.strictEqual(r.medicare, expected.medicare);
  assert.strictEqual(r.hecs, computeHecsRepayment(r.taxableIncome, 30000).annualRepayment);
});

// ─── Prompt injection stays in sync with the data ─────────────────────────────
console.log('\nbuildConstantsPrompt');

test('prompt is derived from the current set (never drifts from the data)', () => {
  const p = buildConstantsPrompt(D);
  assert.ok(p.includes('FY2026-27'), 'FY label');
  assert.ok(p.includes('15%'), 'second bracket 15%');
  assert.ok(p.includes('$69,528'), 'HECS threshold');
  assert.ok(p.includes('SG rate 12.0%'), 'SG rate');
  assert.ok(p.includes('$32,500'), 'concessional cap');
  assert.ok(p.includes('AUTHORITATIVE'), 'authority marker');
});

test('historical prompt renders the historical figures', () => {
  const p = buildConstantsPrompt('2026-06-15');
  assert.ok(p.includes('FY2025-26'));
  assert.ok(p.includes('16%'));
  assert.ok(p.includes('$67,000'));
});

// ─── Key dates, standard deduction prompt, forecast block ─────────────────────
console.log('\nkey dates and prompt');

test('2026-27 has Payday Super date instead of quarterly SG dates; 2025-26 keeps them', () => {
  const k = CONSTANT_SETS['2026-27'].keyDates;
  for (const q of ['sgQ1Due', 'sgQ2Due', 'sgQ3Due', 'sgQ4Due']) assert.ok(!(q in k), q + ' removed');
  assert.ok(k.superGuaranteeDue, 'superGuaranteeDue present');
  assert.strictEqual(CONSTANT_SETS['2025-26'].keyDates.sgQ4Due, 'July 28');
});

test('prompt mentions Payday Super and the standard deduction only where they apply', () => {
  const now = buildConstantsPrompt(D);
  assert.ok(now.includes('Payday Super') && now.includes('Standard deduction') && !now.includes('SG Q4'));
  const prior = buildConstantsPrompt('2026-06-15');
  assert.ok(prior.includes('SG Q4 due July 28') && !prior.includes('Standard deduction'));
});

test('forecast block stays flagged for human review', () => {
  const f = CONSTANT_SETS['2026-27'].forecast;
  assert.strictEqual(f.needsHumanReview, true);
  assert.strictEqual(f.reviewed, null);
});

// ─── CGT reform (royal assent 26 June 2026, applies 1 July 2027) ──────────────
console.log('\nCGT reform');

test('FY2026-27 keeps the 50% discount but carries the legislated reform block', () => {
  const set = CONSTANT_SETS['2026-27'];
  assert.strictEqual(set.cgt.discountRate, 0.5, 'discount still applies through 30 June 2027');
  const r = set.cgt.reform;
  assert.ok(r && r.legislated === true, 'reform block present and legislated');
  assert.strictEqual(r.appliesFrom, '2027-07-01', 'applies from 1 July 2027');
  assert.strictEqual(r.royalAssent, '2026-06-26', 'royal assent date');
  assert.ok(Array.isArray(r.sources) && r.sources.length >= 1, 'reform cites sources');
  assert.ok(/indexation/i.test(r.summary) && /30%/.test(r.summary), 'summary names indexation + 30% minimum rate');
});

test('current prompt surfaces the legislated CGT change so the advisor cannot miss it', () => {
  const p = buildConstantsPrompt(D);
  assert.ok(p.includes('LEGISLATED CHANGE'), 'prompt flags the change');
  assert.ok(p.includes('2027-07-01'), 'prompt names the start date');
});

test('2026-27 reviewed rules carry the benchmark fixes, each with a source', () => {
  const rules = getConstants(D).reviewedRules;
  assert.ok(Array.isArray(rules) && rules.length >= 10, 'rules present');
  for (const r of rules) {
    assert.ok(r.topic && r.text && r.source, 'topic, text and source on ' + r.topic);
    assert.ok(r.text.length < 700, 'rule stays short: ' + r.topic);
  }
  const all = rules.map(r => r.text).join(' ');
  assert.ok(/worldwide income/.test(all) && /whether or not they stay an Australian tax resident/.test(all), 'HELP overseas uses worldwide income for non-residents too');
  assert.ok(/one-third CGT discount/.test(all) && /effective 10%/.test(all), 'super fund discount is one-third (10%)');
  assert.ok(/banned from charging exit fees since 1 July 2019/.test(all), 'super exit fees banned');
  assert.ok(/every 3 months/.test(all), 'free credit report every 3 months');
  assert.ok(/70 cents per hour/.test(all), 'WFH fixed rate');
  assert.ok(/\$300 a fortnight/.test(all) && /\$11,800/.test(all), 'Work Bonus');
  assert.ok(/\$10,000 a financial year/.test(all) && /\$30,000 over five financial years/.test(all), 'gifting limits');
  assert.ok(/\$15,000 a financial year and \$50,000/.test(all), 'FHSS caps');
  const fhss = rules.find(r => r.topic === 'First Home Super Saver').text;
  assert.match(fhss, /determination from the ATO BEFORE settlement \(it can be after signing\)[\s\S]*within 60 days of the determination[\s\S]*within 90 DAYS of signing[\s\S]*14 days to ask, 28 to notify\) apply only to determinations made before 15 September 2024/, 'FHSS timing (HEL-416)');
  // Only part of a release is taxed (ATO TR 2024/4): the rule used to say all of it was.
  assert.match(fhss, /Only the before-tax \(concessional\) contributions and the earnings are taxed on release, at marginal rates less a 30% offset; after-tax contributions are not taxed again/, 'FHSS tax (HEL-421)');
  assert.ok(/\$540/.test(all) && /\$37,000/.test(all) && /\$40,000/.test(all), 'spouse offset');
  assert.ok(/\$75,000/.test(all), 'GST threshold');
});

test('reviewed rules carry the 23 Dec 2026 benchmark fixes (HEL-377)', () => {
  const rule = (topic, date = D) => {
    const line = buildConstantsPrompt(date).split('\n').find(l => l.startsWith('- ' + topic + ': '));
    assert.ok(line, 'rule reaches the advisor prompt: ' + topic);
    return line;
  };
  assert.match(rule('Super on overtime'), /do NOT have to pay super guarantee on overtime[\s\S]*can't be told apart[\s\S]*super is due/);
  assert.match(rule('Wash sales (sell at a loss, buy back)'), /can reject the loss[\s\S]*no safe number of days/);
  assert.match(rule('Division 296 tax (large super balances)'), /is LAW, not a proposal[\s\S]*1 July 2026[\s\S]*15% tax[\s\S]*above \$3 million[\s\S]*further 10%[\s\S]*above \$10 million/);
  assert.match(rule('Insurance in super for new members under 25'), /under 25, or whose balance is under \$6,000, does NOT get insurance automatically/);
  assert.match(rule('Hit by an uninsured driver'), /uninsured motorist extension[\s\S]*up to around \$5,000/);
  assert.match(rule('Pets in a NSW rental'), /bans ALL pets is not valid[\s\S]*21 days to answer; with no answer the pet is approved/);
  assert.match(rule('Witnessing a will you benefit from (NSW)'), /at least 2 other witnesses[\s\S]*husband, wife or partner does NOT fail/);
  const baby = rule('Newborn Upfront Payment and Newborn Supplement');
  assert.match(baby, /\$708 per child, PLUS[\s\S]*\$2,125\.76 for a first child[\s\S]*\$709\.80 for a later child/);
  assert.ok(baby.includes('up to $' + (708 + 2125.76).toLocaleString('en-AU', { minimumFractionDigits: 2 }) + ' or $' + (708 + 709.8).toLocaleString('en-AU', { minimumFractionDigits: 2 }) + ' altogether'), 'totals add up');
  assert.match(rule('Income maintenance period (Centrelink after a redundancy)'), /10 weeks' pay generally means about 10 weeks/);
  assert.match(rule('Commonwealth Prac Payment'), /\$338\.60 a week in 2026 and \$351\.80 a week from 1 January 2027/);
  assert.match(rule('Commonwealth Prac Payment'), /under \$1,536\.37 a week before tax in 2026, or \$1,592\.07 from 1 January 2027/);
  assert.match(rule('Bucket donations without a receipt'), /up to \$10 in total for the year[\s\S]*approved one for a specific natural disaster/);

  const money = (n) => '$' + n.toLocaleString('en-AU');
  // Worked amounts follow from the rule's own figures.
  const loan = rule('Student Start-up Loan');
  const each = Number(loan.match(/is \$([\d,]+) per loan period in 2026/)[1].replace(',', ''));
  assert.equal(each, 1349);
  assert.ok(loan.includes('up to ' + money(each * 2) + ' in 2026'));
  assert.match(loan, /\$1,402 from 1 January 2027/);
  const fee = rule('FEE-HELP loan fee');
  assert.match(fee, /NO loan fee for postgraduate study/);
  assert.ok(fee.includes('a $1,000 unit becomes a ' + money(1000 * 1.2) + ' debt'));

  // Yearly figures say they are old once their year ends.
  const old = /REVIEWED FOR THE PERIOD TO/;
  for (const t of ['Commonwealth Prac Payment', 'Student Start-up Loan']) assert.ok(!old.test(rule(t, '2027-01-01')), t);
  for (const t of ['Division 296 tax (large super balances)', 'Newborn Upfront Payment and Newborn Supplement']) {
    assert.ok(!old.test(rule(t, '2027-06-30')), t);
    if (!CONSTANT_SETS['2027-28']) assert.match(rule(t, '2027-07-01'), /PERIOD TO 2027-06-30/);
  }
});

test('2026-27 reviewed rules carry the second benchmark fixes (20 Dec 2026)', () => {
  const rule = (topic) => {
    const r = getConstants(D).reviewedRules.find(x => x.topic === topic);
    assert.ok(r, 'rule present: ' + topic);
    return r.text;
  };
  assert.match(rule('Dying without a will in NSW'), /partner gets the WHOLE estate/);
  assert.match(rule('Inherited home and CGT'), /does NOT lose the exemption/);
  assert.match(rule('Rental bond disputes'), /14 days[\s\S]*paid out as the landlord claimed/);
  assert.match(rule('Super death benefit to a non-dependant'), /IS assessable income/);
  assert.match(rule('Youth Allowance for students'), /aged 18 to 24[\s\S]*each 1 January/);
  assert.match(rule('Carer Allowance'), /IS income-tested[\s\S]*\$250,000/);
  assert.match(rule('Home Equity Access Scheme'), /not a line of credit, but it can be repaid[\s\S]*3\.95%/);
  assert.match(rule('CTP and your own injuries'), /depends on the state/);
  assert.match(rule('Family Tax Benefit'), /on 1 July, not in March[\s\S]*does NOT stop at 5[\s\S]*never to 19/);
  assert.match(rule('What a will covers'), /owned in one name alone passes under the will/);
  assert.doesNotMatch(rule('Indexed Centrelink figures'), /FTB/);
  assert.match(rule('Age Pension assets test for couples'), /added together/);
  assert.match(rule('Paid Parental Leave'), /130 days[\s\S]*\$200\.94/);
  assert.match(rule('Carer Allowance'), /\$162\.60[\s\S]*\$168\.90 a fortnight from 1 January 2027/);
  assert.match(rule('Rent Assistance'), /\$223\.80/);
  assert.match(rule('HELP debt 20% cut and death'), /20%, before indexation/);
  assert.match(rule('Super co-contribution'), /\$49,293/);
  assert.match(rule('Private health insurance rebate'), /24\.118%/);
  assert.match(rule('Help to Buy'), /\$103,000[\s\S]*\$165,000/);
  assert.match(rule('Payday loans'), /20% establishment fee plus 4%/);
  assert.match(rule('First Home Owner Grant'), /not established ones/);
  assert.match(rule('Electric car novated leases'), /reportable fringe benefit/);
  // The worked example must match its own rate.
  const car = rule('Work car expenses: cents per kilometre');
  const cents = Number(car.match(/(\d+) cents per kilometre for 2026-27/)[1]);
  assert.ok(car.includes('4,000 km is $' + (4000 * cents / 100).toLocaleString('en-AU')));
});

test('genuine redundancy rule reaches the advisor with 2026-27 figures (HEL-327)', () => {
  const line = buildConstantsPrompt(D).split('\n').find(l => l.startsWith('- Genuine redundancy payment tax: '));
  assert.ok(line, 'rule rendered into the advisor prompt');
  assert.match(line, /^- Genuine redundancy payment tax: Open with sympathy for the job loss, never congratulations\./, 'tone fits a job loss');
  const base = 13598, perYear = 6801, years = 8;
  assert.equal(base + perYear * years, 68006, 'worked example adds up');
  assert.match(line, /\$13,598 plus \$6,801 per completed year of service \(8 years = \$68,006\)/, 'tax-free limit and example');
  assert.match(line, /genuinely redundant[\s\S]*under Age Pension age[\s\S]*no deal to re-employ/, 'eligibility conditions');
  assert.match(line, /no more than 32% including Medicare levy under 60, or 17% at 60 or over/, 'capped ETP rates, not marginal rates');
  assert.match(line, /\$270,000 ETP cap/, 'ETP cap');
  assert.match(line, /annual and long service leave is taxed separately/, 'leave is separate');
  assert.match(line, /\[ATO: Employment termination payments/, 'source rendered');
  assert.doesNotMatch(line, /REVIEWED FOR THE PERIOD TO/, 'current inside 2026-27');
  const later = buildConstantsPrompt('2027-07-15').split('\n').find(l => l.startsWith('- Genuine redundancy payment tax: '));
  assert.ok(later, 'still rendered after the year ends');
  assert.match(later, /REVIEWED FOR THE PERIOD TO 2027-06-30/, 'flagged as old after 30 June 2027 so it is refreshed each July');
});

test('terminal illness super rule reaches the advisor (25 Dec 2026 benchmark)', () => {
  const line = buildConstantsPrompt(D).split('\n').find(l => l.startsWith('- Super with a terminal medical condition: '));
  assert.ok(line, 'rule rendered into the advisor prompt');
  assert.match(line, /Open with sympathy/, 'tone');
  assert.match(line, /Two registered medical practitioners, at least one a specialist[\s\S]*within 24 months/, 'certificates');
  assert.match(line, /Apply to the super fund; super held by the ATO can be claimed through the fund or directly from the ATO/, 'where to apply');
  assert.match(line, /TAX-FREE, including under 60[\s\S]*within those 24 months[\s\S]*within 90 days[\s\S]*never apply the ordinary under-60 lump sum tax rates/, 'no 20% tax');
  assert.match(line, /Only lump sums get this/, 'income streams differ');
  assert.match(line, /\[ATO: Access due to a terminal medical condition/, 'source rendered');
});

test('hardship early release rule reaches the advisor (HEL-326)', () => {
  const line = buildConstantsPrompt(D).split('\n').find(l => l.startsWith('- Early super release for severe financial hardship: '));
  assert.ok(line, 'rule rendered into the advisor prompt');
  assert.match(line, /Apply to the super FUND, which decides; the ATO does not handle hardship/, 'fund decides, not the ATO');
  assert.match(line, /26 weeks in a row, still receiving it/, 'income support test');
  assert.match(line, /\$1,000 to \$10,000 before tax in any 12 months/, 'amount limit');
  assert.match(line, /22% including Medicare levy[\s\S]*tax-free from a taxed fund/, 'tax under and over 60');
  assert.match(line, /39 weeks[\s\S]*no \$10,000 limit/, 'preservation age plus 39 weeks test');
  assert.match(line, /free National Debt Helpline/, 'points to free help');
  assert.match(line, /\[ATO: Access due to severe financial hardship/, 'source rendered');
});

test('reviewed rules carry the 25 Dec 2026 benchmark fixes (HEL-382)', () => {
  const rule = (topic, date = D) => {
    const line = buildConstantsPrompt(date).split('\n').find(l => l.startsWith('- ' + topic + ': '));
    assert.ok(line, 'rule reaches the advisor prompt: ' + topic);
    return line;
  };
  const money = (n) => '$' + n.toLocaleString('en-AU');
  const c = getConstants(D);

  assert.match(rule('Inherited shares and CGT'), /generally what the deceased PAID[\s\S]*NOT the value at the date of death[\s\S]*worked out from \$8,000/);
  const cert = rule('Clearance certificate when selling property');
  assert.match(cert, /withhold 15% of the price of ANY Australian property[\s\S]*old \$750,000 threshold is gone/);
  assert.ok(cert.includes('$620,000 sale, ' + money(620000 * 15 / 100) + ' is withheld'), 'worked example adds up');
  assert.match(rule('Granny flat interest (Centrelink)'), /swapping the WHOLE home for that right is generally NOT a gift/);
  const ess = rule('Employee shares: the $1,000 reduction');
  assert.ok(ess.includes('cut by up to ' + money(c.ess.upfrontReduction.amount) + ' before tax'));
  assert.ok(ess.includes('Income must be ' + money(c.ess.upfrontReduction.maxAdjustedTaxableIncome) + ' or less'));
  assert.match(rule('Stepped and level premiums'), /Neither kind of premium is fixed for life[\s\S]*insurer can still raise them/);
  assert.match(rule('OS-HELP for overseas study'), /2026 it is up to \$10,130 in Asia[\s\S]*\$8,442 elsewhere; in 2027, \$10,494 \(plus \$1,393\) or \$8,745/);
  assert.match(rule('Income protection payouts and tax'), /TAXABLE[\s\S]*even if the person never claimed the premiums/);
  assert.match(rule('Off-the-plan sunset clause (NSW)'), /at least 28 days' written notice[\s\S]*written consent or an order of the Supreme Court/);
  assert.match(rule('Cancelling a HELP debt after illness'), /the UNIVERSITY or provider decides[\s\S]*within 12 months/);
  assert.match(rule('Interest-free deals'), /balance STILL OWED, not on the full price[\s\S]*as high as 29%/);
  assert.match(rule('Franking credits and the 45-day rule'), /at least 45 days[\s\S]*between the day after buying and the 45th day after the shares go ex-dividend[\s\S]*under \$5,000/);
  assert.match(rule('Ambulance costs'), /Medicare does NOT cover ambulances[\s\S]*Pensioner Concession Card[\s\S]*\$56\.47 a year[\s\S]*ambulance\.vic\.gov\.au\/membership/);
  assert.ok(!buildConstantsPrompt(D).includes('servicelinks'), 'the wrong address is nowhere in the prompt');
  assert.match(rule('Instant asset write-off'), /under \$10 million[\s\S]*LESS than \$20,000[\s\S]*permanent from 1 July 2026/);
  assert.match(rule('Disaster payments'), /\$1,000 per adult and \$400 per child[\s\S]*up to 13 weeks/);
  assert.match(rule('Investment bonds and the 10-year rule'), /year 9, two-thirds of it; in year 10, one-third[\s\S]*125% of the year before's[\s\S]*START AGAIN/);
  assert.match(rule('Paying off NSW fines without money'), /up to \$1,000 of fines a MONTH/);

  // The weekly limit is where a single pension reaches nil, so it follows from the Age Pension set.
  const p = c.forecast.agePension;
  const weekly = (p.incomeTest.freeAreaSingleFortnightly + p.maxFortnightlySingle / p.incomeTest.taperRate) / 2;
  const compo = rule('Compensation payouts and Centrelink');
  assert.ok(compo.includes('about ' + money(Math.round(weekly / 10) * 10) + ' from 20 September 2026'), 'weekly limit ' + weekly);
  assert.ok(compo.includes('$200,000 is about ' + Math.floor(200000 / 2 / weekly) + ' weeks'), 'worked example adds up');

  // The yearly ASFA figures are the same ones the Forecast uses.
  const a = c.forecast.asfaRetirementStandard;
  const cost = rule('What a comfortable retirement costs a year');
  assert.ok(cost.includes(money(a.comfortableSingle) + ' a year for a single person and ' + money(a.comfortableCouple) + ' for a couple; modest is ' + money(a.modestSingle) + ' and ' + money(a.modestCouple)));
  assert.ok(cost.includes(a.asAt));

  const ends = { 'Compensation payouts and Centrelink': '2027-03-19', 'What a comfortable retirement costs a year': '2027-03-31', 'Ambulance costs': '2027-06-30', 'OS-HELP for overseas study': '2027-12-31' };
  for (const [t, end] of Object.entries(ends)) {
    assert.equal(c.reviewedRules.find(r => r.topic === t).figuresUntil, end, t);
    assert.ok(!/REVIEWED FOR THE PERIOD TO/.test(rule(t)), t);
  }
  assert.match(rule('Compensation payouts and Centrelink', '2027-03-20'), /PERIOD TO 2027-03-19/);
});

test('reviewed rules carry the 27 Dec 2026 benchmark fixes (HEL-397)', () => {
  const rule = (topic, date = '2026-12-28') => {
    const line = buildConstantsPrompt(date).split('\n').find(l => l.startsWith('- ' + topic + ': '));
    assert.ok(line, 'rule reaches the advisor prompt: ' + topic);
    return line;
  };
  const money = (n) => '$' + n.toLocaleString('en-AU');

  assert.match(rule('Sun protection for outdoor workers'), /landscapers[\s\S]*CAN claim sunscreen, sunhats and sunglasses[\s\S]*only the work share[\s\S]*paid for themselves/);
  const tax = rule('Super contributions tax: why less reaches the fund');
  assert.ok(tax.includes('$11,000 on payslips less 15% (' + money(11000 * 15 / 100) + ') is ' + money(11000 * 85 / 100)), 'worked example adds up');
  assert.match(rule('Age-based discount on hospital cover'), /up to 10% off hospital cover for people who join at 18 to 25[\s\S]*2% at 29, and nothing from 30/);
  assert.match(rule("Moving a late person's car into your name (NSW)"), /probate is NOT required first[\s\S]*no transfer fee and no stamp duty[\s\S]*signed advice from the executor/);
  assert.match(rule('Geared and leveraged ETFs in Australia'), /Do NOT say[\s\S]*reset daily[\s\S]*have not been permitted here/);
  assert.match(rule('An inheritance while on JobSeeker'), /within 14 days[\s\S]*\$333,000 for a single homeowner or \$600,000[\s\S]*Do NOT raise the liquid assets waiting period/);
  assert.match(rule('Rent bidding (NSW)'), /above the advertised rent[\s\S]*A renter can still offer more on their own/);
  assert.match(rule('Law and business degrees: student contribution in 2027'), /\$18,025 in 2027/);
  const kitchen = rule('New kitchen or renovation in a rental property');
  assert.ok(kitchen.includes('2.5% of the cost a year for 40 years') && kitchen.includes('$18,000 is ' + money(18000 * 25 / 1000) + ' for a full year'), 'worked example adds up');
  assert.match(rule('Childhood vaccinations and family payments'), /\$36\.54 a fortnight for each child[\s\S]*63 days[\s\S]*catch-up schedule[\s\S]*COUNTS/);
  assert.match(rule('Paying uni fees upfront'), /NO discount[\s\S]*ended on 1 January 2023/);
  assert.match(rule('NSW executor paying out early'), /at least 6 months after the death AND 30 days after[\s\S]*up to 12 months/);
  assert.match(rule('Behind on the home loan: default notice and hardship'), /gives 30 days[\s\S]*within 21 days[\s\S]*AFCA/);
  assert.match(rule('Frozen managed funds and hardship withdrawals'), /up to \$100,000 per investor in a calendar year[\s\S]*28 February 2027/);
  // Both were wrong in 3 of 3 advisor evals on main after PR 516.
  assert.match(rule('Driving from one job to another'), /CAN generally be claimed[\s\S]*neither workplace is the person's home[\s\S]*from home to the first job/);
  assert.match(rule("JobSeeker: newly arrived resident's waiting period"), /on or after 1 January 2019 generally waits 4 YEARS as a resident[\s\S]*2 years only for orphan relative and remaining relative visas[\s\S]*Exempt: Australian citizens, refugees/);

  const ends = { 'Super contributions tax: why less reaches the fund': '2027-06-30', 'An inheritance while on JobSeeker': '2027-06-30', 'Childhood vaccinations and family payments': '2027-06-30', 'Law and business degrees: student contribution in 2027': '2027-12-31', 'Frozen managed funds and hardship withdrawals': '2027-02-28' };
  for (const [t, end] of Object.entries(ends)) {
    assert.equal(getConstants(D).reviewedRules.find(r => r.topic === t).figuresUntil, end, t);
    assert.ok(!/REVIEWED FOR THE PERIOD TO/.test(rule(t)), t);
  }
  assert.match(rule('Frozen managed funds and hardship withdrawals', '2027-03-01'), /PERIOD TO 2027-02-28/);
});

test('reviewed rules carry the 28 Dec 2026 benchmark fixes (HEL-400)', () => {
  const rule = (topic, date = '2026-12-28') => {
    const line = buildConstantsPrompt(date).split('\n').find(l => l.startsWith('- ' + topic + ': '));
    assert.ok(line, 'rule reaches the advisor prompt: ' + topic);
    return line;
  };
  const y = getConstants(D);

  assert.match(rule('Zone tax offset (living in a remote area)'), /do NOT say it was phased out[\s\S]*183 days or more[\s\S]*Darwin is in Zone A[\s\S]*\$338 for Zone A, \$57 for Zone B, \$1,173 for a special area[\s\S]*fly-in fly-out/);
  assert.match(rule('Board paid by a close family member (Centrelink)'), /parent, child, brother or sister[\s\S]*is NOT counted as income[\s\S]*70% for lodging only, 50% with breakfast, 20% with all meals/);
  assert.match(rule('Upgrading hospital cover for mental health care'), /After 2 months on any level of hospital cover[\s\S]*WITHOUT serving another waiting period[\s\S]*once in their lifetime/);
  assert.match(rule('Medicare levy when a person cannot get Medicare'), /full exemption from the Medicare levy, even if they are a resident for tax[\s\S]*Medicare Entitlement Statement[\s\S]*every dependant who is an Australian resident for tax, including a spouse, must also be in an exemption category/);
  const roof = rule('Fixing damage that was there when a rental was bought');
  assert.ok(roof.includes('2.5% of the cost a year for 40 years') && roof.includes('$6,000 is $' + 6000 * 25 / 1000 + ' for a full year'), 'worked example adds up');
  assert.match(roof, /less the capital works deductions/);
  const pause = rule('Pausing private health cover while overseas');
  assert.match(pause, /AGREES to does not use up the 1,094 days[\s\S]*not covered days for the Medicare levy surcharge/);
  assert.ok(pause.includes('$' + y.mlsSinglesTiers[0].upTo.toLocaleString('en-AU') + ' single, $' + y.privateHealth.mlsFamilyTiers[0].upTo.toLocaleString('en-AU') + ' family'), 'thresholds match the surcharge tiers');
  assert.match(rule('Tax refund taken for HECS or HELP'), /too little was withheld[\s\S]*two jobs[\s\S]*pays down the loan[\s\S]*Withholding declaration/);
  assert.match(rule('JobSeeker and travel overseas'), /STOPS from the day a person leaves Australia for a holiday[\s\S]*approved reason[\s\S]*6 weeks at most/);
  const cap = rule('The earnings cap on compulsory super');
  // The ATO sets the base as the concessional cap over the SG rate, rounded down to $10.
  const base = Math.floor(y.super.concessionalCap * 100 / (y.super.sgRate * 100) / 10) * 10;
  assert.equal(base, 270830);
  assert.ok(cap.includes('$' + base.toLocaleString('en-AU') + ' for 2026-27'));
  assert.ok(cap.includes('$' + (base * 12 / 100).toLocaleString('en-AU', { minimumFractionDigits: 2 }) + ', not $' + (300000 * 12 / 100).toLocaleString('en-AU')), 'worked example adds up');
  assert.match(cap, /YEARLY figure, not quarterly/);
  assert.match(rule('Served with a statement of claim (NSW)'), /28 days from the day they were served[\s\S]*default judgment[\s\S]*pay by instalments/);
  assert.match(rule('Using super for dental or medical treatment'), /CAN qualify[\s\S]*acute or chronic pain[\s\S]*Apply to the ATO, not the fund, with two medical reports[\s\S]*last resort/);

  for (const t of ['Zone tax offset (living in a remote area)', 'Pausing private health cover while overseas', 'The earnings cap on compulsory super']) {
    assert.equal(y.reviewedRules.find(r => r.topic === t).figuresUntil, '2027-06-30', t);
    assert.ok(!/REVIEWED FOR THE PERIOD TO/.test(rule(t)), t);
  }
});

test('reviewed rules carry the 29 Dec 2026 benchmark fixes (HEL-415)', () => {
  const rule = (topic, date = '2026-12-29') => {
    const line = buildConstantsPrompt(date).split('\n').find(l => l.startsWith('- ' + topic + ': '));
    assert.ok(line, 'rule reaches the advisor prompt: ' + topic);
    return line;
  };
  const money = (n) => '$' + n.toLocaleString('en-AU');

  const visa = rule('Buying a home on a temporary visa');
  assert.match(visa, /Generally NO for an existing home[\s\S]*1 April 2025 to 30 June 2029[\s\S]*NEW home or vacant land[\s\S]*JOINT TENANTS with a spouse/);
  assert.match(rule("Seeing a parent's will after they die (NSW)"), /YES in NSW: a child of the person who died has a legal right[\s\S]*at the child's own cost[\s\S]*does not cover the will of a living parent/);
  assert.match(rule('Telling banks and other organisations about a death'), /There IS one place to start: the Australian Death Notification Service[\s\S]*free[\s\S]*only the organisations that take part/);
  const raise = rule('A pay rise below inflation');
  assert.ok(raise.includes('on $80,000 pay becomes ' + money(80000 * 103 / 100) + ', but it takes ' + money(80000 * 104 / 100)), 'worked example adds up');
  assert.equal(Math.round((1.03 / 1.04 - 1) * 100), -1);
  assert.match(raise, /3% raise with 4% price rises leaves them about 1% worse off/);
  assert.match(rule('How early to claim the Age Pension'), /up to 13 weeks before reaching Age Pension age, which is 67[\s\S]*not paid before 67/);
  assert.match(rule('Rent increases in Victoria'), /at least 90 DAYS' written notice[\s\S]*once every 12 months[\s\S]*WITHIN 30 DAYS of getting the notice/);
  assert.match(rule('Super on unused leave when a job ends'), /NO super guarantee is owed on unused annual leave[\s\S]*DO attract super[\s\S]*pay in lieu of notice/);
  assert.match(rule('HECS taken from pay and 1 June indexation'), /does NOT come off the loan before indexation on 1 June[\s\S]*lodges their tax return[\s\S]*VOLUNTARY repayment is different/);

  // The ban has an end date, so the rule says so once it has passed.
  assert.equal(getConstants(D).reviewedRules.find(r => r.topic === 'Buying a home on a temporary visa').figuresUntil, '2029-06-30');
  assert.ok(!/REVIEWED FOR THE PERIOD TO/.test(visa));
});

test('reviewed rules carry the 31 Dec 2026 benchmark fixes (HEL-425)', () => {
  const rule = (topic, date = '2027-01-01') => {
    const line = buildConstantsPrompt(date).split('\n').find(l => l.startsWith('- ' + topic + ': '));
    assert.ok(line, 'rule reaches the advisor prompt: ' + topic);
    return line;
  };
  const money = (n) => '$' + n.toLocaleString('en-AU');

  assert.match(rule('Using super to stop a forced sale of your home'), /CAN sometimes be released[\s\S]*apply to the ATO, not the fund[\s\S]*no Centrelink payment is needed[\s\S]*3 months of repayments plus 12 months of interest/);
  assert.match(rule('Early super release for severe financial hardship'), /For a forced sale of a home, use the compassionate rule/);
  assert.match(rule('Scholarships and tax'), /TAX FREE for a full-time student[\s\S]*no condition to work[\s\S]*Part-time study makes it taxable/);
  assert.match(rule('Divorced spouse still nominated for super'), /judged at the time of death[\s\S]*Do not say the fund must pay the ex[\s\S]*Separated but not divorced is different/);
  assert.match(rule('Child support and Family Tax Benefit Part A'), /within 13 weeks of separating[\s\S]*only the BASE rate[\s\S]*does not by itself break this test/);
  assert.match(rule('HECS or HELP without a tax file number yet'), /YES[\s\S]*By the census date[\s\S]*Certificate of Application for a TFN[\s\S]*within 21 days/);
  const deposit = rule('Home building deposits (NSW)');
  assert.match(deposit, /10% of the contract price, by law/);
  assert.ok(deposit.includes('on a $45,000 bathroom the limit is ' + money(45000 / 10)), 'worked example adds up');
  assert.match(rule('Witnessing a will by video (NSW)'), /YES: NSW[\s\S]*two witnesses[\s\S]*section 14G[\s\S]*electronic signatures are not accepted for wills/);
  assert.match(rule('Grandparents raising grandchildren'), /at least 35% care[\s\S]*ONLY if the grandparent or their partner gets an income support payment, has at least 65% care[\s\S]*Foster Child Health Care Card/);
  assert.match(rule('Child Dental Benefits Schedule'), /\$1,158 for a two-calendar-year period that starts with a first visit in 2026[\s\S]*first visit in 2027 say the new figure needs checking/);
  assert.match(rule('Gift card expiry'), /By LAW[\s\S]*1 November 2019 must work for at least 3 years/);
  assert.match(rule('Unpaid super when an employer goes broke'), /does NOT cover unpaid super[\s\S]*report it to the ATO and tell the liquidator/);
  assert.match(rule('JobSeeker when sick or injured'), /at least 8 hours a week[\s\S]*up to 24 months[\s\S]*Keep meeting the requirements/);
  const under = rule('Home underinsured: part claims');
  assert.ok(under.includes('= ' + money(90000 * 400000 / (0.8 * 600000)) + ' before the excess'), 'section 44 example adds up');
  assert.match(under, /no cut if the sum insured is at least 80% of the value/);

  // From asking the questions again on the live site, 1 Jan 2027.
  assert.match(rule('Child Care Subsidy hours'), /activity test is GONE[\s\S]*at least 72 hours[\s\S]*even if nobody is working[\s\S]*100 hours if each parent has more than 48 hours/);
  assert.match(rule('Child support and Family Tax Benefit Part A'), /Part A can be cut for money that never came/);
  assert.match(rule('Grandparents raising grandchildren'), /grandparent COUPLE, Part B does not stop when the youngest turns 13/);
  assert.match(rule('Family Tax Benefit'), /youngest turns 13, EXCEPT grandparent carers/);
  // Part B ends where 20% of the excess uses up the yearly rate and supplement.
  const partB = rule('Family Tax Benefit Part B: two income limits for a couple');
  assert.match(partB, /LOWER earner's own income[\s\S]*20 cents for each dollar[\s\S]*Age Pension, the main earner's test is not applied, but the lower earner's test STILL is/);
  const free = 7154;
  for (const [fortnight, limit] of [[200.34, 35661], [139.86, 27777]]) {
    assert.ok(partB.includes(money(free)) && partB.includes(money(limit)));
    const supplement = (limit - free) * 0.2 - fortnight * 365 / 14;
    assert.ok(supplement > 470 && supplement < 485, 'one supplement fits both limits: ' + supplement);
  }
  assert.match(rule('HECS or HELP and a low family income'), /worked out on the person's OWN income[\s\S]*CAN remove it/);

  // The dental cap set for 2026 visits runs to the end of 2027.
  assert.ok(!/REVIEWED FOR THE PERIOD TO/.test(rule('Child Dental Benefits Schedule', '2027-12-31')));
  assert.equal(getConstants(D).reviewedRules.find(r => r.topic === 'Child Dental Benefits Schedule').figuresUntil, '2027-12-31');
});

test('NSW land tax, children\'s dividends and inactive super insurance rules reach the advisor (HEL-331)', () => {
  const prompt = buildConstantsPrompt(D).split('\n');
  const line = topic => prompt.find(l => l.startsWith('- ' + topic + ': '));

  const land = line('NSW land tax');
  assert.ok(land, 'land tax rule rendered');
  assert.match(land, /general threshold is \$1,075,000 for the 2026 and 2027 land tax years/, 'gives the figure');
  assert.match(land, /\$100 plus 1\.6% of the value above \$1,075,000/, 'general rate');
  assert.match(land, /\$6,571,000 it is \$88,036 plus 2%/, 'premium rate');
  assert.match(land, /Co-owners get one threshold for land owned together/, 'co-owners share one threshold');
  assert.match(land, /\[Revenue NSW: Land tax thresholds and rates/, 'source rendered');
  // The premium base must equal the general formula at the premium threshold.
  assert.strictEqual(Math.round(100 + 0.016 * (6571000 - 1075000)), 88036, 'premium base matches the general rate');

  const kids = line("Dividends or interest in a child's name");
  assert.ok(kids, 'children\'s unearned income rule rendered');
  assert.match(kids, /\$417 to \$1,307: 66% of the part over \$416/, 'shading-in band');
  assert.match(kids, /Over \$1,307: 45% of the WHOLE amount/, '45% on the whole amount');
  assert.match(kids, /\$2,000 of unearned income \(franking credits included\) is taxed \$900/, 'worked example');
  assert.match(kids, /\[Income Tax Rates Act 1986/, 'source rendered');
  const childTax = x => (x <= 416 ? 0 : x <= 1307 ? 0.66 * (x - 416) : 0.45 * x);
  assert.strictEqual(childTax(2000), 900, 'example figure');
  assert.ok(Math.abs(childTax(1307) - childTax(1308)) < 1, 'bands meet at $1,307 (no cliff)');

  const ins = line('Insurance in an inactive super account');
  assert.ok(ins, 'inactive super insurance rule rendered');
  assert.match(ins, /no contributions or rollovers for 16 months in a row/, '16 months');
  assert.match(ins, /told the fund in writing that they want to keep the cover/, 'written election keeps cover');
  assert.match(ins, /notices at 9, 12 and 15 months/, 'notice schedule');
  assert.match(ins, /\[Moneysmart: Insurance through super/, 'source rendered');
});

test('Age Pension overseas rule reaches the advisor (HEL-325)', () => {
  const line = buildConstantsPrompt(D).split('\n').find(l => l.startsWith('- Age Pension overseas: '));
  assert.ok(line, 'rule rendered into the advisor prompt');
  assert.match(line, /keeps being paid[\s\S]*for any length of trip/, 'pension continues overseas');
  assert.match(line, /does NOT stop after 6 weeks/, 'corrects the benchmark error');
  assert.match(line, /From 12 weeks the Pension Supplement stops \(since 20 September 2026/, '12-week point');
  assert.match(line, /From 26 weeks[\s\S]*working life residence[\s\S]*35 years/, '26-week point');
  assert.match(line, /Each loss starts at its point, not on departure: never say both supplements are lost for the whole trip/, 'losses timed from 6 and 12 weeks (HEL-334)');
  assert.match(line, /\[Services Australia: When you leave Australia/, 'source rendered');
});

test('HELP rules for two jobs, voluntary repayments and borrowing power reach the advisor (HEL-328)', () => {
  const prompt = buildConstantsPrompt(D).split('\n');
  const line = (topic) => {
    const l = prompt.find(x => x.startsWith('- ' + topic + ': '));
    assert.ok(l, 'rule rendered into the advisor prompt: ' + topic);
    return l;
  };
  // Two jobs: figures must agree with the 2026-27 HELP constants.
  const h = getConstants(D).hecs;
  const owed = Math.round(h.band1Rate * (80000 - h.minThreshold));
  assert.equal(owed, 1571, 'combined $80,000 owes about $1,571');
  const weekly = Math.round(h.minThreshold / 52);
  const weeklyNoTft = Math.round((h.minThreshold - 18200) / 52);
  const jobs = line('HELP with two jobs');
  assert.ok(jobs.includes('$' + weekly.toLocaleString('en-AU') + ' a week where the tax-free threshold is claimed'), 'withholding level with tax-free threshold');
  assert.ok(jobs.includes('$' + weeklyNoTft + ' a week where it is not'), 'withholding level without tax-free threshold');
  assert.ok(Math.round(40000 / 52) < weeklyNoTft, 'each $40,000 job is below both withholding levels');
  assert.ok(jobs.includes('owes about $' + owed.toLocaleString('en-AU')), 'tax-time amount matches the constants');
  assert.match(jobs, /combined repayment income[\s\S]*bill at tax time[\s\S]*answer "yes"/, 'opens with yes: a bill is likely');
  const vol = line('Voluntary HELP repayments');
  assert.match(vol, /^- Voluntary HELP repayments: Answer "no": there is no discount or bonus/, 'opens with no');
  assert.match(vol, /before 1 June lowers the balance that is indexed on 1 June/, 'benefit is less indexation');
  assert.match(vol, /does not replace or reduce the compulsory repayment/, 'compulsory repayment still applies');
  const home = line('HELP debt and home loan borrowing power');
  assert.match(home, /Answer "yes, mainly through your repayment"/, 'opens with the repayment effect');
  assert.match(home, /depends on income, not the size of the balance/, 'balance is not the main driver');
  assert.match(home, /repaid within about 12 months/, 'APRA near-term exclusion');
  assert.match(home, /\[APRA: Clarifying the treatment of HELP debt/, 'source rendered');
});

test('debt rules for defaults, bankruptcy and debt collectors reach the advisor (HEL-329)', () => {
  const prompt = buildConstantsPrompt(D).split('\n');
  const line = (topic) => {
    const l = prompt.find(x => x.startsWith('- ' + topic + ': '));
    assert.ok(l, 'rule rendered into the advisor prompt: ' + topic);
    return l;
  };
  const def = line('Credit default listing');
  assert.match(def, /\$150 or more/, 'minimum default amount');
  assert.match(def, /at least 60 days overdue/, '60 days overdue');
  assert.match(def, /Do not say a few hundred dollars is the threshold/, 'corrects the benchmark error');
  assert.match(def, /5 years, or 7 years for a clearout/, 'how long a default stays');
  assert.match(def, /\[Moneysmart: Credit scores and credit reports/, 'source rendered');
  const bk = line('Bankruptcy records');
  assert.match(bk, /National Personal Insolvency Index permanently/, 'NPII listing is permanent');
  assert.match(bk, /credit report for 5 years/, 'credit report entry is 5 years');
  assert.match(bk, /\[Moneysmart: Bankruptcy and debt agreements/, 'source rendered');
  const dc = line('Debt collector contact limits');
  assert.match(dc, /no more than 3 contacts a week or 10 a month/, 'contact limit');
  assert.match(dc, /7:30am and 9pm on weekdays and 9am and 9pm on weekends/, 'phone hours');
  assert.match(dc, /not on national public holidays/, 'public holidays');
  assert.match(dc, /harassment[\s\S]*against the law/, 'harassment is illegal');
  assert.match(dc, /\[ACCC and ASIC: Debt collection guideline/, 'source rendered');
});

test('reviewed rules carry the 22 Dec 2026 benchmark fixes (HEL-344)', () => {
  const rule = (topic) => {
    const line = buildConstantsPrompt(D).split('\n').find(l => l.startsWith('- ' + topic + ': '));
    assert.ok(line, 'rule reaches the advisor prompt: ' + topic);
    return line;
  };
  const money = (n) => '$' + n.toLocaleString('en-AU');

  const card = rule('Low Income Health Care Card');
  const weekly = Number(card.match(/is \$(\d+) a week for a single person/)[1]);
  assert.equal(weekly, 826);
  assert.ok(card.includes('(' + money(weekly * 8) + ' over 8 weeks)'), '8-week figure matches the weekly one');
  assert.ok(card.includes('($1,032.50 a week single)') && weekly * 1.25 === 1032.5, 'keep-the-card limit is 25% higher');
  assert.match(card, /Never compare this income with the Medicare levy surcharge/);

  // The $400 example must follow from the rule's own free area and tapers.
  const js = rule('JobSeeker income test');
  const [, free, c1, from, to, c2, over] = js.match(/first \$(\d+) has no effect, then the payment drops by (\d+) cents for each dollar from \$(\d+) to \$(\d+), then (\d+) cents for each dollar over \$(\d+)/).map(Number);
  assert.deepEqual([free, c1, from, to, c2, over], [150, 50, 150, 256, 60, 256]);
  const low = (to - free) * c1 / 100, high = (400 - over) * c2 / 100;
  assert.ok(js.includes('$' + (low + high).toFixed(2) + ' ($' + low + ' plus $' + high.toFixed(2) + ')'), 'worked example adds up');

  assert.match(rule('Crisis Payment (family and domestic violence)'), /Safety comes first: 000[\s\S]*1800RESPECT[\s\S]*within 7 days/);
  assert.match(rule('HELP loan limit'), /\$129,883 in 2026 and \$134,558 in 2027/);
  const vsl = rule('VET Student Loan fee');
  assert.match(vsl, /20% loan fee/);
  assert.ok(vsl.includes('a $1,000 unit becomes a ' + money(1000 * 1.2) + ' debt'));
  assert.match(rule('Super contributions at 75 and over'), /super guarantee\) have NO upper age limit/);
  assert.match(rule('Insurance cooling-off period'), /at least 14 days/);
  const lease = rule('Breaking a fixed-term lease in NSW');
  assert.match(lease, /4 weeks' rent if less than 25%[\s\S]*3 weeks at 25% to under 50%, 2 weeks at 50% to under 75%, and 1 week at 75% or more/);
  assert.ok(lease.includes('4 months into 12 is ' + Math.round(4 / 12 * 100) + "%, so 3 weeks' rent"));
  assert.match(rule('Marriage and an earlier will in NSW'), /marriage generally revokes a will made before it/);

  // Centrelink limits move on 20 March, so those rules say their amounts are old after that.
  const later = buildConstantsPrompt('2027-03-20').split('\n');
  for (const t of ['Low Income Health Care Card', 'JobSeeker income test']) {
    assert.match(later.find(l => l.startsWith('- ' + t + ': ')), /REVIEWED FOR THE PERIOD TO 2027-03-19/);
  }
});

test('reviewed rules carry the 24 Dec 2026 benchmark fixes (HEL-376)', () => {
  const rule = (topic) => {
    const line = buildConstantsPrompt(D).split('\n').find(l => l.startsWith('- ' + topic + ': '));
    assert.ok(line, 'rule reaches the advisor prompt: ' + topic);
    return line;
  };
  assert.match(rule('Queensland first home, new build'), /NO transfer duty[\s\S]*no price cap[\s\S]*1 May 2025 or later[\s\S]*\$780,000 new apartment is nil/);
  assert.match(rule('Ride-sourcing (Uber) and GST'), /before their first trip[\s\S]*\$75,000 turnover threshold does NOT apply/);
  assert.match(rule('Side income, ABN and GST'), /Ride-sourcing[\s\S]*is the exception/, 'the general GST rule no longer contradicts it');
  assert.match(rule('SA-HELP and the student services fee'), /\$373 in 2026 and \$386 in 2027/);
  assert.match(rule('ATO debts on a credit report'), /never say it does not report[\s\S]*ABN, at least \$100,000 is more than 90 days overdue/);
  assert.match(rule('Shares or property left to a charity in a will'), /deductible gift recipient[\s\S]*is disregarded/);
  assert.match(rule('Payslips'), /within 1 working day of pay day/);
  assert.match(rule('HELP debt cut for very remote teachers'), /4 years full time[\s\S]*within 6 years[\s\S]*Indexation can be waived/);
  assert.match(rule('Funeral bonds and prepaid funerals (Centrelink)'), /\$16,250[\s\S]*no dollar limit/);
  const pbs = rule('PBS medicine costs');
  const [, net, scripts, copay] = pbs.match(/Safety Net is \$([\d.]+) in 2026 \((\d+) scripts at \$([\d.]+)\)/).map(Number);
  assert.equal(Math.round(scripts * copay * 100), Math.round(net * 100), 'Safety Net matches the script count');
  assert.match(rule('PAYG instalments: when they start'), /\$4,000[\s\S]*\$1,000[\s\S]*\$500/);
  assert.match(rule('No TFN on a bank account'), /\$120[\s\S]*under 16 the threshold is \$420/);
  assert.match(rule('Reversionary super pensions and the transfer balance cap'), /12 months after the date of death/);
  assert.match(rule('Super performance test'), /second fail in a row the product is closed to NEW members/);
  const later = buildConstantsPrompt('2027-07-01').split('\n').find(l => l.startsWith('- Funeral bonds'));
  assert.match(later, /REVIEWED FOR THE PERIOD TO 2027-06-30/, 'the bond limit is indexed each July');
});

// 30 Dec 2026 benchmark (HEL-417): one test per wrong answer.
const rule30 = (topic, date = '2026-12-30') => {
  const line = buildConstantsPrompt(date).split('\n').find(l => l.startsWith('- ' + topic + ': '));
  assert.ok(line, 'rule reaches the advisor prompt: ' + topic);
  return line;
};

test('HEL-417: Parenting Payment Single stops when the youngest turns 14', () => {
  const t = rule30('Parenting Payment when the youngest child gets older');
  assert.match(t, /Parenting Payment Single STOPS when the youngest child turns 14; never say no payment stops[\s\S]*partner, Parenting Payment stops when the youngest turns 6[\s\S]*JobSeeker[\s\S]*pays less/);
  assert.ok(t.includes('$1,068.20'), 'single rate with supplement');
  assert.equal((1037.50 + 30.70).toFixed(2), '1068.20');
  assert.match(rule30('Parenting Payment when the youngest child gets older', '2027-03-20'), /REVIEWED FOR THE PERIOD TO 2027-03-19/, 'rates change each March');
});

test('HEL-417: the work test still applies to deducting super from 67 to 74', () => {
  const t = rule30('Claiming a tax deduction for super from age 67');
  assert.match(t, /still applies to CLAIMING A DEDUCTION[\s\S]*from age 67 to 74[\s\S]*at least 40 hours of work in 30 days in a row[\s\S]*under \$300,000[\s\S]*can still put the money in, but cannot deduct it/);
});

test('HEL-417: a fund can keep a single adult child on family cover up to 31', () => {
  const t = rule30('Adult children on a family health policy');
  assert.match(t, /CAN stay on a family policy up to age 31 if the fund allows it, even when working and not studying[\s\S]*does not have to offer cover for non-students[\s\S]*must not have a partner/);
});

test('HEL-417: low family income can remove the compulsory HELP repayment', () => {
  const t = rule30('HECS or HELP and a low family income');
  assert.match(t, /Nothing is due, even above the threshold, if low family income means the person gets a Medicare levy reduction or pays no levy/);
  const limit = 59047 + 3 * 5423;
  assert.ok(t.includes('$' + limit.toLocaleString('en-AU') + ' with three'), 'worked example adds up');
  assert.ok(72000 <= limit && 72000 > getConstants('2026-12-30').hecs.minThreshold, 'the example is over the threshold and under the family limit');
});

test('HEL-417: IVF is on the compassionate release list, with conditions', () => {
  const t = rule30('Using super for IVF');
  assert.match(t, /IVF IS on the ATO's list[\s\S]*not automatic[\s\S]*not be readily available in the public system[\s\S]*two medical reports[\s\S]*psychiatrist/);
});

test('HEL-417: a caravan counts at what it would sell for, unless it is home', () => {
  const t = rule30('Buying a caravan, car or boat on the Age Pension');
  assert.match(t, /does NOT take the whole price off counted assets[\s\S]*what it would SELL for[\s\S]*caravan or boat that is their main home/);
  assert.ok(t.includes('A $60,000 caravan that would sell for $50,000 lowers counted assets by about $' + (60000 - 50000).toLocaleString('en-AU')));
});

test('HEL-417: a gift to a child who dies first is section 41 in NSW', () => {
  const t = rule30('A child who dies before the will-maker (NSW)');
  assert.match(t, /child's own children generally take the share[\s\S]*SECTION 41 of the Succession Act 2006 \(NSW\), not section 39[\s\S]*by 30 days[\s\S]*different intention/);
});

test('HEL-417: supported place fees are never deductible; full fees with FEE-HELP can be', () => {
  const t = rule30('Uni fees on tax');
  assert.match(t, /Commonwealth supported place[\s\S]*NEVER be claimed, whether paid upfront or with HECS-HELP[\s\S]*FULL-FEE course fees can be claimed, including fees paid with FEE-HELP[\s\S]*current job[\s\S]*Loan repayments of any kind are never deductible/);
});

test('HEL-466: the eight rules from the 1 January benchmark reach the advisor', () => {
  const lines = buildConstantsPrompt('2027-01-02').split('\n');
  const rule = (topic) => lines.find((l) => l.startsWith('- ' + topic + ': ')) || '';
  assert.match(rule('Downsizer contribution'), /ONCE IN A LIFETIME[\s\S]*NEVER make one from another home[\s\S]*spouse who has never made one still can[\s\S]*\$300,000 each[\s\S]*10 years or more, within 90 days/);
  assert.equal(lines.filter((l) => /^- Downsizer/.test(l)).length, 1, 'one downsizer rule');
  assert.match(rule('Travel to a residential rental property'), /CANNOT be claimed[\s\S]*since 1 July 2017[\s\S]*BUSINESS of letting[\s\S]*commercial property can be claimed/);
  assert.match(rule('Lost crypto keys or stolen crypto'), /CAN be a capital loss[\s\S]*can still be recovered, it is not lost yet[\s\S]*proof the wallet was theirs[\s\S]*only reduces capital gains/);
  assert.match(rule('Child Care Subsidy for care by a grandparent or relative'), /NOT paid for informal care by a grandparent[\s\S]*In Home Care is not a way around it/);
  assert.match(rule('Adding a newborn to private hospital cover'), /Do NOT wait for the birth[\s\S]*one to three months BEFORE the birth, and some as early as 12 months/);
  assert.match(rule('Sharing the cost of a dividing fence (NSW)'), /share the cost of a SUFFICIENT dividing fence equally[\s\S]*after a month, either can ask NCAT or the Local Court/);
  assert.match(rule('Medical bills on tax'), /CANNOT be claimed[\s\S]*caused by WORK is still private/);
  assert.match(rule('Making a will under 18 (NSW)'), /NOT valid[\s\S]*they are married[\s\S]*about to marry[\s\S]*COURT approves[\s\S]*no exception for the armed forces/);
});

test('HEL-469: who can get JobSeeker names the income, assets and partner tests', () => {
  const rule = (topic) => buildConstantsPrompt('2027-01-02').split('\n').find((l) => l.startsWith('- ' + topic + ': ')) || '';
  const who = rule('Who can get JobSeeker');
  assert.match(who, /income test AND the assets test[\s\S]*partner's income/);
  // An answer once gave the member's saved age, 34, as the minimum.
  assert.match(who, /at least 22 \(NEVER give another minimum age, such as their own\)[\s\S]*under Age Pension age/);
  assert.match(who, /up to 4 years for a new permanent resident/);
  // The partner limit is also in the income test rule: both change together.
  const limit = (t) => (rule(t).match(/\$1,\d{3} a fortnight/) || [])[0];
  assert.ok(limit('Who can get JobSeeker'));
  assert.equal(limit('Who can get JobSeeker'), (rule('JobSeeker income test').match(/partner's income over (\$1,\d{3} a fortnight)/) || [])[1]);
});

test('HEL-472: the new resident wait for JobSeeker is given in years only', () => {
  const rule = buildConstantsPrompt('2027-01-02').split('\n').find((l) => l.startsWith("- JobSeeker: newly arrived resident's waiting period: ")) || '';
  // "4 YEARS (208 weeks)" came back from the advisor as "4 weeks".
  assert.doesNotMatch(rule, /\bweeks?\b/i);
  assert.match(rule, /only MONTHS ago generally CANNOT get JobSeeker yet, unless exempt/);
});

test('a rule past its figuresUntil date says its amounts are old', () => {
  const line = (date, topic) => buildConstantsPrompt(date).split('\n').find(l => l.startsWith('- ' + topic + ': '));
  const old = /REVIEWED FOR THE PERIOD TO/;
  assert.ok(!old.test(line('2027-03-19', 'Rent Assistance')), 'last day still current');
  assert.ok(/REVIEWED FOR THE PERIOD TO 2027-03-19/.test(line('2027-03-20', 'Rent Assistance')), 'next day flagged');
  assert.ok(!old.test(line('2027-03-20', 'Carer Allowance')), 'others unaffected');
  // 11:30 pm on 19 March in Sydney (UTC+11) is current; half an hour later it is not.
  assert.ok(!old.test(line(new Date('2027-03-19T12:30:00Z'), 'Rent Assistance')));
  assert.ok(old.test(line(new Date('2027-03-19T13:00:00Z'), 'Rent Assistance')));
  // No reviewed set for the new financial year yet: every 2026-27 rule is flagged.
  if (!CONSTANT_SETS['2027-28']) assert.ok(/PERIOD TO 2027-06-30/.test(line('2027-07-01', 'Paid Parental Leave')));
  for (const r of getConstants(D).reviewedRules) {
    if (r.figuresUntil) assert.match(r.figuresUntil, /^\d{4}-\d{2}-\d{2}$/, r.topic);
  }
});

test('prompt renders the reviewed rules with their sources', () => {
  const p = buildConstantsPrompt(D);
  assert.ok(p.includes('Reviewed rules (same authority as the figures above):'), 'heading present');
  assert.ok(p.includes('- Work Bonus (Age Pension): '), 'rule rendered');
  assert.ok(p.includes('[ATO: Fixed rate method'), 'source rendered');
  assert.ok(!buildConstantsPrompt('2026-06-15').includes('Reviewed rules'), '2025-26 set has none');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
