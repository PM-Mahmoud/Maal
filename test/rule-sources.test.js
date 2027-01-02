'use strict';
// HEL-335: a reviewed rule's official page shows as a "Based on" chip when the
// rule matches the member's question by its stored keywords.

const test = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['AZURE_OPENAI_ENDPOINT', 'AZURE_OPENAI_API_KEY', 'AZURE_OPENAI_DEPLOYMENT',
  'AZURE_OPENAI_EMBEDDING_DEPLOYMENT', 'ANTHROPIC_API_KEY', 'AI_API_KEY', 'DEEPSEEK_API_KEY',
  'GATEWAY_BASE_URL', 'GATEWAY_API_KEY', 'LLM_MODEL_STRONG', 'LLM_MODEL_CHEAP']) {
  delete process.env[key];
}

const { ruleSources, namedIn, mergeSources, ruleMatches, sourceLinks, ruleChip, MAX_CHIPS } = require('../lib/rule-sources');
const { getConstants } = require('../lib/au-constants');

const D = '2026-12-21';
const REDUNDANCY_URL = 'https://www.ato.gov.au/individuals-and-families/jobs-and-employment-types/working-as-an-employee/leaving-your-job/genuine-redundancy-payments';
const PENSION_URL = 'https://www.servicesaustralia.gov.au/when-you-leave-australia-if-you-get-age-pension';
const REDUNDANCY_Q = 'I was made redundant after 8 years and got a $90,000 payout. How much tax will I pay on it?';
const PENSION_Q = "I'm on the Age Pension and want to spend 6 months overseas with family. Will my pension stop?";

test('the redundancy question gets the ATO genuine redundancy page chip, labelled with publisher and page', () => {
  const chips = ruleSources(REDUNDANCY_Q, D);
  assert.deepEqual(chips, [{ label: 'ATO: Genuine redundancy payments', url: REDUNDANCY_URL }]);
});

test('an unrelated question does not get the redundancy chip', () => {
  const chips = ruleSources(PENSION_Q, D);
  assert.ok(!chips.some((c) => c.url === REDUNDANCY_URL));
  assert.deepEqual(chips, [{ label: 'Services Australia: When you leave Australia if you get Age Pension', url: PENSION_URL }]);
});

test('each 22 Dec benchmark question leads with its own official page (HEL-344)', () => {
  const expected = [
    ["I'm single, earn about $700 a week and don't get any Centrelink payments. Can I get a health care card?", 'income-test-for-low-income-health-care-card'],
    ["I'm single with no kids and on JobSeeker. If I earn $400 in a fortnight, how much will my payment drop?", 'income-test-for-jobseeker-payment'],
    ["I've just left a violent relationship and I have almost no money. Is there anything Centrelink can do quickly?", 'who-can-get-crisis-payment'],
    ['Is there a limit on how much HECS-HELP I can borrow for uni?', 'your-borrowing-limit'],
    ["I'm thinking of doing a diploma at a private college with a VET Student Loan. Is it the same as HECS?", 'dewr.gov.au/node/15998'],
    ["I'm 76. Can I still put extra money into super?", 'restrictions-on-voluntary-contributions'],
    ['I bought car insurance three days ago and found a cheaper one. Can I cancel and get my money back?', 'how-to-choose-insurance'],
    ["I'm 4 months into a 12-month lease in Sydney and need to move out. What will it cost me?", 'breaking-a-fixed-term-residential-tenancy-early'],
    ['I made a will in 2019 leaving everything to my sister and got married last year. I live in NSW. Is the will still good?', 'act-2006-080'],
  ];
  for (const [q, page] of expected) {
    const chips = ruleSources(q, D);
    assert.ok(chips.length && chips[0].url.includes(page), q + ' -> ' + JSON.stringify(chips));
  }
  // The HELP home loan page still leads for borrowing-power questions.
  for (const q of ['Does my HECS debt affect how much I can borrow?', 'I have a HECS debt, how much can I borrow for a unit in Sydney?']) {
    assert.deepEqual(ruleSources(q, D).map((c) => new URL(c.url).hostname), ['www.apra.gov.au'], q);
  }
  // Dollar amounts are not ages, and a car lease is not a tenancy.
  for (const q of ['I earn $75,000. How much super should I have?', "I've got $750k in super. Is that enough?", 'My salary is $78k. What about my super?',
    'If I leave my job what happens to my novated lease?', 'Can I end my car lease early?', 'Can I cancel my life insurance policy?']) {
    assert.deepEqual(ruleSources(q, D), [], q);
  }
  // Near misses: "will" as a verb, and insurance a super fund cancelled.
  assert.deepEqual(ruleSources('I just got married. Will my tax change?', D), []);
  assert.ok(!ruleSources('Could my insurance in super have been cancelled?', D).some((c) => c.url.includes('how-to-choose-insurance')));
});

test('terminal illness super questions lead with the ATO terminal medical condition page', () => {
  for (const q of [
    'My husband is 52 and has been told he has less than two years to live. Can he get his super now, and is it taxed?',
    "I'm terminally ill. Can I access my super early?",
    'Is super tax-free with a terminal illness?',
    'He has 18 months left to live, can we withdraw his super?',
    'My husband has stage 4 cancer. Is his super taxed at 52?',
    'He is in palliative care, how is his super taxed?',
  ]) {
    const chips = ruleSources(q, D);
    assert.ok(chips.length && chips[0].url.endsWith('/access-due-to-a-terminal-medical-condition'), q + ' -> ' + JSON.stringify(chips));
  }
  // Without super in the question, or without the illness, the page stays away.
  for (const q of ['Which airport terminal has cheap parking?', 'How much super do I need to retire?',
    'I have 20 years to live off my super. Is it enough?', 'What happens to super when dying without a will?']) {
    assert.ok(!ruleSources(q, D).some((c) => c.url.includes('terminal-medical-condition')), q);
  }
});

test('each 24 Dec benchmark question leads with its own official page (HEL-376)', () => {
  const expected = [
    ["I'm a first home buyer in Queensland buying a new apartment for $780,000. How much stamp duty?", 'first-home-new-home'],
    ["I've started driving for Uber on weekends. Do I need to register for GST?", 'ride-sourcing/registrations'],
    ["I can't afford the student services and amenities fee this semester. What can I do?", '2026-sa-help-fact-sheet'],
    ['I owe the ATO money. Will it show up on my credit report?', 'disclosure-of-business-tax-debts'],
    ['I want to leave my shares to a charity in my will. Is there capital gains tax?', 'how-cgt-applies-to-inherited-assets'],
    ["My boss hasn't given me a payslip. What should be on it?", 'pay-slips'],
    ["I'm teaching at a school in a very remote community. Can I get my HECS debt reduced?", 'reduction-help-debts-teachers-very-remote-areas'],
    ['Does a funeral bond count in the Age Pension assets test?', 'funeral-bonds-and-prepaid-funerals'],
    ['How much do I pay for a prescription with a concession card?', 'pbs-co-payments'],
    ['Why did the ATO put me on PAYG instalments?', 'starting-payg-instalments'],
    ["I haven't given my bank my TFN. What happens to my interest?", 'withholding-from-investment-income'],
    ['My wife died and her pension is reversionary. When does it count toward my cap?', 'superannuation-death-benefits'],
    ['My super fund failed the performance test. What happens now?', 'your-future-your-super'],
  ];
  for (const [q, page] of expected) {
    const chips = ruleSources(q, D);
    assert.ok(chips.some((c) => c.url.includes(page)), q + ' -> ' + JSON.stringify(chips));
  }
  for (const [q, page] of [
    ['I am a first-home buyer in Queensland buying a new apartment. What duty do I pay?', 'first-home-new-home'],
    ['First home buyer, Gold Coast, off-the-plan unit. Any stamp duty?', 'first-home-new-home'],
    ['I drive for DiDi, what tax do I pay?', 'ride-sourcing/registrations'],
    ['How much do prescriptions cost?', 'pbs-co-payments'],
  ]) assert.ok(ruleSources(q, D).some((c) => c.url.includes(page)), q);
  // Near misses stay clear of the new pages.
  const pages = expected.map(([, page]) => page);
  for (const q of ['How much did I spend on Uber last month?', 'Is my bank charging me too much interest?', 'Can I teach from a remote office?',
    'How much have I given to charity this year?', 'What is my credit score?', 'When will the ATO pay my refund?', 'Can I buy an established first home in Brisbane?',
    'How do I pay for a funeral?', 'I live in New South Wales, can I buy my first home in Queensland?', 'I got a new job, can I afford a first home in Brisbane?',
    'How much did I spend on rideshare last month?', 'Can I claim Uber rides on tax?', 'How much tax on a bequest from my grandmother?', 'I have a tax debt and credit card debt, which first?', 'What are the fees on my super fund?']) {
    assert.ok(!ruleSources(q, D).some((c) => pages.some((p) => c.url.includes(p))), q);
  }
});

test('each 27 Dec benchmark question leads with its own official page (HEL-397)', () => {
  const expected = [
    ["I'm a landscaper. Can I claim sunscreen, a hat and sunglasses?", 'protective-items-equipment-and-products'],
    ['My payslips show $11,000 of super went in this year but my fund only shows about $9,350. Where did the rest go?', 'tax-and-super'],
    ["I'm 24. Is there a discount on private health insurance for being young?", 'discount_age'],
    ["How do I put my late dad's car into my name in NSW?", 'due-to-the-death-of-the-registered-operator'],
    ['Are geared ETFs a good idea to hold long term?', 'rg282'],
    ["I'm on JobSeeker, I rent, and I'm about to inherit $50,000. Do I have to tell Centrelink?", 'lump-sums-while-income-support'],
    ["A Sydney agent told me I'd have a better chance if I offered $50 a week over the advertised rent. Are they allowed to say that?", 'advertising-and-rent-bidding'],
    ["I'm starting a law degree in 2027. How much will one year add to my HECS debt?", 'student-contribution-amounts'],
    ['I put a new $18,000 kitchen in my rental. Can I claim it all this year?', 'work-out-the-category-of-your-rental-expense'],
    ['My 2-year-old is behind on vaccines. Will that affect my Family Tax Benefit or childcare subsidy?', 'what-are-immunisation-requirements'],
    ['Can I pay some of my uni fees upfront and put the rest on HECS? Do I get a discount?', 'provider-updates-march-2023'],
    ["I'm the executor of an estate in NSW. My brother wants his share now. Can I pay him early?", 'guide-for-executors'],
    ["I've missed two mortgage repayments. What happens next?", 'problems-paying-your-mortgage'],
    ['My mortgage fund has frozen withdrawals. Is my money gone?', 'has-your-managed-fund-been-frozen'],
    ["I can't make my mortgage repayment this month.", 'problems-paying-your-mortgage'],
    ['My dad passed away in NSW. How do I transfer his ute?', 'due-to-the-death-of-the-registered-operator'],
    ['I finish at my first job and drive straight to my second job. Can I claim that trip on tax?', 'trips-you-can-and-can-t-claim'],
    ["I became a permanent resident four months ago and I've lost my job. Can I get JobSeeker?", 'social-security-guide/3/1/2/40'],
    ['Will my unvaccinated child lose childcare subsidy?', 'what-are-immunisation-requirements'],
  ];
  for (const [q, page] of expected) {
    const chips = ruleSources(q, D);
    assert.ok(chips.some((c) => c.url.includes(page)), q + ' -> ' + JSON.stringify(chips));
  }
  // Near misses stay clear of every new page.
  for (const q of ['What sunscreen should I buy?', "My employer hasn't paid the super on my payslip for three months. What can I do?", 'How much does private health insurance cost a family?',
    'How much is car insurance in Sydney?', 'Which ETF has the lowest fees?', 'Does JobSeeker go up in March?', 'How much rent can I afford in Sydney?',
    'How much HECS will I repay on $80,000?', 'How much should I budget for a new kitchen?', 'How much is childcare subsidy on $120,000?', 'Should I pay my HECS early?',
    'Should I pay my mortgage off early?', 'My bank account is frozen. What do I do?', 'How does probate work in Victoria?',
    'I own real estate in Sydney, should I buy shares now?', 'I was late paying my car rego in NSW. Is there a fine?', 'My wife died in NSW. Can I get Carer Payment?',
    'My super fund froze my account. What now?', 'My dad died in NSW. Who pays the card debt?',
    'Can the estate agent in Sydney make me pay a holding fee?', "I can't make sense of my mortgage offset", "I can't afford the deposit for a mortgage", "I can't afford a mortgage yet, how much deposit do I need?", 'My phone company sent a default notice.',
    'Can I salary sacrifice 15% of my pay into super?', 'How much are travel vaccines?', "I'm between jobs and want to travel. Any tips?", 'Will a second job push me into a higher tax bracket?',
    'Can a permanent resident buy a house?', 'I am a permanent resident. Will Centrelink pay me the Age Pension?', 'Which super fund has the best returns?']) {
    assert.ok(!ruleSources(q, D).some((c) => expected.some(([, p]) => c.url.includes(p))), q + ' -> ' + JSON.stringify(ruleSources(q, D)));
  }
});

test('each 28 Dec benchmark question leads with its own official page (HEL-400)', () => {
  const expected = [
    ['I live in Darwin. Can I get money off my tax for living here?', 'zone-tax-offset'],
    ["I'm on the Age Pension and my 30-year-old son pays me $150 a week board. Does Centrelink count that?", 'servicesaustralia.gov.au/income?context=22526'],
    ['I have basic hospital cover and need a private hospital for depression. Do I have to wait if I upgrade?', 'howitworks/waiting_periods'],
    ["I'm on a student visa and can't get Medicare. Do I still pay the Medicare levy?", 'not-entitled-to-medicare-benefits'],
    ['I just bought a rental and spent $6,000 fixing a leaking roof before tenants moved in. Can I claim it?', 'repair-and-maintenance-expenses'],
    ["I'm going overseas for four months. Can I pause my private health insurance?", 'surcharges_incentives/medicare_levy'],
    ['I was expecting a $1,800 tax refund but it all went to HECS. Why?', 'tell-your-employer-about-your-study-or-training-loan'],
    ["I'm on JobSeeker and going to Fiji for two weeks. Will my payments keep going?", 'what-approved-reasons-for-travel-overseas'],
    ['I earn $300,000. Does my employer have to pay 12% super on all of it?', 'maximum-contributions-base'],
    ["I've been handed a statement of claim for a credit card debt. I'm in NSW. What do I do?", 'Have_you_received_a_Statement_of_Claim'],
    ['Can I use my super to pay for $9,000 of dental work?', 'compassionate-release-of-super/medical-treatment'],
    ['Can I access super for dental work?', 'compassionate-release-of-super/medical-treatment'],
    ['I earn $300,000. Does my employer pay super on all my salary?', 'maximum-contributions-base'],
    ['Do international students pay the Medicare levy?', 'not-entitled-to-medicare-benefits'],
    ['Why did the ATO take my tax return for HECS?', 'tell-your-employer-about-your-study-or-training-loan'],
    ['Can I put my health insurance on hold while I travel?', 'surcharges_incentives/medicare_levy'],
  ];
  for (const [q, page] of expected) {
    const chips = ruleSources(q, D);
    assert.ok(chips[0] && chips[0].url.includes(page), q + ' -> ' + JSON.stringify(chips));
  }
  // Near misses stay clear of every new page.
  for (const q of ['How do I plan a trip to Darwin?', 'My 23-year-old is back home and earns $1,050 a week. How much board is fair?', 'How much Age Pension can my mum get?',
    'How long is the waiting period on income protection for depression?', 'How does the Medicare levy surcharge work?', 'Which visa lets my parents stay?',
    'Can I claim repairs on my rental?', 'I bought an investment property with a fixed rate loan. Is the interest deductible?', 'How much is private health insurance?',
    'Can I pause my gym membership while overseas?', 'When will I get my tax refund?', 'How much HECS will I repay on $80,000?', 'Can I report my JobSeeker income on a public holiday?',
    "I'm going to Bali. Do I need travel insurance?", 'Does employer super count towards the concessional cap?', "I've been served a statement of claim in Victoria.",
    'How much does a dental crown cost?', 'Is the supermarket dental plan worth it?', 'How does salary sacrifice into my super work?', 'How does tax work on my Darwin investment property?', 'My son is on the board of a company. Does that affect my pension?',
    'Does JobSeeker pay for travel to job interviews?', 'Does my employer have to pay super on all my hours as a casual?', 'Is dental insurance inside my superannuation?', 'My health insurance claim is on hold. Who do I call?', 'Should I put my tax refund on my HECS debt?']) {
    assert.ok(!ruleSources(q, D).some((c) => expected.some(([, p]) => c.url.includes(p))), q + ' -> ' + JSON.stringify(ruleSources(q, D)));
  }
});

test('each 29 Dec benchmark topic leads with its own official page (HEL-415)', () => {
  const expected = [
    ["I'm on a temporary work visa. Can I buy an existing house in Sydney?", 'residential-property-application-for-foreign-investors'],
    ['Can someone on a student visa buy an apartment here?', 'residential-property-application-for-foreign-investors'],
    ["My mum died in NSW and my brother won't show me the will. Do I have a right to see it?", 'wills-probate/copies-and-access'],
    ["Can I get a copy of my late dad's will? He lived in Sydney.", 'wills-probate/copies-and-access'],
    ['My dad died. Do I have to tell each bank separately?', 'cancel-or-transfer-services'],
    ['My wife passed away. How do I let her banks know?', 'cancel-or-transfer-services'],
    ['I got a 3% raise but inflation is 4%. Am I better off?', 'australias-inflation-target'],
    ['My pay rise was 3% and prices went up 4%. Am I ahead?', 'australias-inflation-target'],
    ['How early can I apply for the Age Pension?', 'how-to-prepare-to-claim-age-pension'],
    ['I turn 67 in May. Can I put in my Age Pension claim before I turn 67?', 'how-to-prepare-to-claim-age-pension'],
    ['How much notice does my landlord in Melbourne have to give before a rent increase?', 'rent/rent-increases'],
    ["I rent in Victoria. My landlord wants to put my rent up next month. Is that allowed?", 'rent/rent-increases'],
    ['I quit my job. Should I get super on my unused annual leave?', 'what-payments-are-qualifying-earnings'],
    ['Does my boss pay super on annual leave paid out when I resign?', 'what-payments-are-qualifying-earnings'],
    ['HECS comes out of every pay. Does that count before indexation in June?', 'study-and-training-support-loans/compulsory-repayments'],
    ["Can non-residents buy a house in Australia?", 'residential-property-application-for-foreign-investors'],
    ['Am I entitled to a copy of my parents will?', 'wills-probate/copies-and-access'],
    ['Dad has passed. Is there one place to notify everyone?', 'cancel-or-transfer-services'],
    ['My salary went up 3% but inflation is 4%. Am I better off?', 'australias-inflation-target'],
    ["When can I lodge my Age Pension claim? I'm 66.", 'how-to-prepare-to-claim-age-pension'],
    ['My rent in Melbourne is going up $100 a week. Can they do that?', 'rent/rent-increases'],
    ['Is super paid on unused annual leave?', 'what-payments-are-qualifying-earnings'],
    ["Why hasn't my HECS gone down?", 'study-and-training-support-loans/compulsory-repayments'],
    ["My employer withholds for HECS, so why hasn't my balance gone down?", 'study-and-training-support-loans/compulsory-repayments'],
  ];
  for (const [q, page] of expected) {
    const chips = ruleSources(q, D);
    assert.ok(chips[0] && chips[0].url.includes(page), q + ' -> ' + JSON.stringify(chips));
  }
  // Near misses stay clear of every new page.
  for (const q of ['Can I buy groceries on my Visa card?', 'Should I buy an existing house or build?', "I'm a permanent resident. Can I buy a house?", 'Will I see a tax refund this year?',
    'Should I write a will?', 'My will leaves my house to my kids', 'My dad died and left me his CBA shares. What tax do I pay?', 'My husband died. Can I get his super?',
    'How do I tell which bank has the best savings rate?', 'How does inflation affect my savings?', 'How do I ask for a pay rise?', 'How much Age Pension can my mum get?',
    "I'm 67. Does my house count for the Age Pension?", 'Can I give my kids $50,000 before I apply for the Age Pension?', 'My landlord in Sydney wants a rent increase', 'Can the rent on my Victorian investment property cover the loan?',
    'Do I get super on annual leave while I am on holiday?', 'How is unused annual leave taxed when I quit?', 'When does my HECS debt get indexed and is there any way to avoid it?', 'How much HECS will I repay on $90,000?', 'What is a balanced index fund?',
    'How do I see the willingness of lenders to negotiate?', 'Do you see the will affecting my tax?', 'My mum died and I inherited money. Do I need to tell Centrelink?', 'How do I notify my super fund of my death benefit nomination?',
    "I'm on a permanent skilled visa. Can I buy a house?", "I'm on a student visa. Should I buy home insurance?", 'Can I gift money to my kids before I turn 67 without affecting my Age Pension?']) {
    assert.ok(!ruleSources(q, D).some((c) => expected.some(([, p]) => c.url.includes(p))), q + ' -> ' + JSON.stringify(ruleSources(q, D)));
  }
});

test('a Part B question shows the lower earner page beside the rates list (HEL-425)', () => {
  const urls = ruleSources('Can we get FTB Part B if my wife earns $40,000?', D).slice(0, MAX_CHIPS).map((c) => c.url);
  assert.ok(urls.some((u) => u.includes('family-assistance-guide/3/1/9/20')), urls.join());
  assert.ok(!ruleSources('How much Family Tax Benefit will I get?', D).some((c) => c.url.includes('3/1/9/20')));
});

test('each 31 Dec benchmark topic leads with its own official page (HEL-425)', () => {
  const expected = [
    ["My bank says it will sell my home because I'm behind on my mortgage. Could my super stop that?", 'preventing-foreclosure-or-forced-sale-of-home'],
    ['Can I access super to stop a foreclosure?', 'preventing-foreclosure-or-forced-sale-of-home'],
    ['Is my full-time PhD scholarship taxed?', 'scholarship-payments'],
    ["I'm divorced but my ex-husband is the beneficiary of my super. Does he get it?", 'superannuation-death-benefits'],
    ["My ex stopped paying child support. Does my FTB drop?", 'child-support-guide/1/4/2'],
    ['Can I get a HECS loan while I wait for my TFN?', 'tax-file-number-tfn-requirements'],
    ['How much deposit can a builder ask for in Sydney?', 'preparing/contracts'],
    ['Can two people witness my will on Zoom in NSW?', 'electronic%20witnessing%20provisions'],
    ['My granddaughter lives with me now. Are there any Centrelink payments?', 'family-assistance-guide/2/8/2/10'],
    ["I can't afford the dentist for my kids. What can I do?", 'child-dental-benefits-schedule'],
    ['My gift voucher expired after 18 months. Can they do that?', 'gift-cards-and-discount-vouchers'],
    ['My employer went into liquidation and still owes my super.', 'fair-entitlements-guarantee'],
    ["I'm on JobSeeker and having surgery. Do I keep looking for work?", 'social-security-guide/3/11/5/10'],
    ['My boss went bust owing me super', 'fair-entitlements-guarantee'],
    ['My employer went into liquidation and owes me super', 'fair-entitlements-guarantee'],
    ["Company I work for went into liquidation, does FEG cover super?", 'fair-entitlements-guarantee'],
    ['My two grandkids live with me full time, what help can I get?', 'family-assistance-guide/2/8/2/10'],
    ["My gift card is two years old and the shop won't take it", 'gift-cards-and-discount-vouchers'],
    ["I'm not working at the moment. Can my toddler still go to day care with the subsidy?", 'child-care-subsidy-changes'],
    ['I lost my job. Do we keep our childcare?', 'child-care-subsidy-changes'],
    ['How many hours of Child Care Subsidy do we get?', 'child-care-subsidy-changes'],
    ["Can I get CCS if I don't work?", 'child-care-subsidy-changes'],
    ["I've been made redundant, do we lose our childcare?", 'child-care-subsidy-changes'],
    ["My partner isn't working, can we get childcare?", 'child-care-subsidy-changes'],
    ['What is the three day guarantee?', 'child-care-subsidy-changes'],
    ['We are underinsured. What happens if we make a small claim?', 'ica1984220/s44'],
  ];
  for (const [q, page] of expected) {
    const chips = ruleSources(q, D).slice(0, MAX_CHIPS);
    assert.ok(chips.some((c) => c.url.includes(page)), q + ' -> ' + JSON.stringify(chips));
  }
  // Near misses stay clear of every new page.
  for (const q of ['Should I sell my house and put the money into super?', 'If I sell my house can I put the money into my super as a downsizer contribution?',
    'Kidney surgery: is dental work covered by medicare?', 'My 70-year-old mum needs dental work, is there any help?', "I'm on JobSeeker and sold my broken car. Do I report it?",
    'The stock market collapsed, should I move my super? I work for a big company', 'How long does it take for a gift card to arrive?', "I'm behind on my mortgage. What can I do?", 'How much do supermarkets pay in tax?',
    'How do I apply for a scholarship?', 'How do I nominate a beneficiary for my existing super?', 'Can I split super with my ex-wife in the divorce?',
    'How is child support worked out?', 'How much Family Tax Benefit will I get?', "I haven't given my bank my TFN. What happens to my interest?", 'How much HECS will I repay on $80,000?',
    'How much deposit do I need for a house in Sydney?', 'Should I renovate or save for a deposit in Sydney?', 'Can my sister witness my will in NSW?', 'Can I write a will online?',
    'Can I give my grandson $20,000 without affecting my pension?', 'Should I open a savings account for my granddaughter?', 'How much does a dental crown cost?', 'How much is childcare for my son?', 'Is childcare tax deductible?', 'Is childcare subsidy taxable?', 'How much child care subsidy did I get last month?', 'How much did I spend on day care last month?',
    'My kid is filling in a tax form. Is it free?', 'How much did I spend on gift cards last month?', "My boss hasn't paid my super. What can I do?", 'My shares collapsed. Should I move my super to cash?',
    'The company I own shares in went into liquidation. Can I claim the loss?', 'I called in sick. Do I get paid leave?', 'How much is JobSeeker?', 'How do I insure my house?', 'What does home insurance cost?']) {
    assert.ok(!ruleSources(q, D).some((c) => expected.some(([, p]) => c.url.includes(p))), q + ' -> ' + JSON.stringify(ruleSources(q, D)));
  }
});

test('each 1 Jan benchmark topic leads with its own official page (HEL-466)', () => {
  const expected = [
    ['We used the downsizer rule in 2021. Can we do it again on this house?', 'downsizer-super-contributions'],
    ["We're selling the house. Can some of it go into super?", 'downsizer-super-contributions'],
    ['Are flights to inspect my investment property tax deductible?', 'rental-properties-and-travel-expenses'],
    ['Can I claim a hotel when I visit my rental in Perth?', 'rental-properties-and-travel-expenses'],
    ['I forgot my password and can’t get into my bitcoin. Is it a tax loss?', 'loss-or-theft-of-crypto-assets'],
    ['My crypto was stolen. Can I claim it?', 'loss-or-theft-of-crypto-assets'],
    ['Can grandma get paid through the childcare subsidy?', 'providing-care-relatives'],
    ['Does CCS cover my sister minding the kids?', 'providing-care-relatives'],
    ["I'm pregnant. Does our health insurance cover the baby?", 'obstetrics-and-pregnancy'],
    ['Who pays for a fence between neighbours in NSW?', 'fences/your-rights-and-obligations'],
    ['Is my physio tax deductible? I hurt my back at work.', 'medical-and-dental-expenses'],
    ['Can I put hospital bills on my tax return?', 'medical-and-dental-expenses'],
    ['Can a 17 year old make a will in NSW?', 'sa2006138/s5'],
    ['My daughter is 16. Can she make a will?', 'sa2006138/s5'],
    ["I'm 60 and selling my house. Can I contribute $300,000 to super?", 'downsizer-super-contributions'],
    ['Can I claim my medical bills?', 'medical-and-dental-expenses'],
    ['How do I add my newborn to our private hospital insurance?', 'obstetrics-and-pregnancy'],
    ['I lost my ledger with two bitcoin on it. Can I claim that?', 'loss-or-theft-of-crypto-assets'],
  ];
  for (const [q, page] of expected) {
    const chips = ruleSources(q, D).slice(0, MAX_CHIPS);
    assert.ok(chips.some((c) => c.url.includes(page)), q + ' -> ' + JSON.stringify(chips));
  }
  for (const q of ['Should I sell my house and rent?', 'How much super do I need?', 'Can I claim interest on my investment property loan?', 'How much did I spend on flights last month?',
    'Can I claim travel to a second job?', 'How is crypto taxed when I sell it?', 'How much child care subsidy will I get?', 'My mum wants to give me $20,000. Is it taxed?',
    'How much does a baby cost in the first year?', 'What does hospital cover cost?', 'How much should I budget for a fence?', 'How much did I spend on physio last month?',
    "I'm 17. Do I pay tax on my wages?", 'I am 17 and have a job. Will I get super?', 'How do I make a will in NSW?', 'What is the Medicare levy?', 'I want to leave money to a minor in my will', 'Can I leave my house to my 17 year old in my will?',
    'Is rental car travel tax deductible for work trips?', "I've forgotten how crypto tax works", 'How do I keep my crypto private key safe?', "Does my mother's income count for childcare subsidy?",
    'I run a physio clinic. Is rent deductible?', 'Can I claim my surgery on my health insurance?', 'We have a relatively low income. What child care subsidy do we get?']) {
    assert.ok(!ruleSources(q, D).some((c) => expected.some(([, p]) => c.url.includes(p))), q + ' -> ' + JSON.stringify(ruleSources(q, D)));
  }
});

test('a question about who can get JobSeeker shows its official page (HEL-469)', () => {
  const page = 'https://www.servicesaustralia.gov.au/jobseeker-payment';
  const shows = (q) => ruleSources(q, D).slice(0, MAX_CHIPS).some((c) => c.url === page);
  for (const q of ["I've lost my job. Can I get JobSeeker?", 'Am I eligible for JobSeeker?', 'Who can get job seeker payment?', 'I was laid off. Do I qualify for JobSeeker?',
    "I've just lost my job and my partner earns $1,600 a fortnight before tax. Can I get JobSeeker?", 'I lost my job. What can I get from Centrelink?',
    'Am I entitled to JobSeeker?', 'How do I apply for JobSeeker?', 'I got sacked, can I get Centrelink?']) {
    assert.ok(shows(q), q + ' -> ' + JSON.stringify(ruleSources(q, D)));
  }
  for (const q of ['How much is JobSeeker?', 'Does JobSeeker go up in March?', 'Am I eligible for the Age Pension?', 'I lost my job. How long will my savings last?',
    "I'm on JobSeeker and sold my broken car. Do I report it?",
    'Can I get my super early on JobSeeker?', "I'm on JobSeeker. Am I eligible for a No Interest Loan?"]) {
    assert.ok(!shows(q), q);
  }
});

test('questions that match no rule, or only part of a keyword pair, get no rule chip', () => {
  assert.deepEqual(ruleSources('How does salary sacrifice work?', D), []);
  // "hardship" alone is a loan question, not early super release.
  assert.deepEqual(ruleSources("I'm in hardship and can't make my loan repayments this month.", D), []);
  assert.equal(ruleSources('Can I get my super early on hardship grounds?', D)[0].url,
    'https://www.ato.gov.au/individuals-and-families/super-for-individuals-and-families/super/withdrawing-and-using-your-super/early-access-to-super/access-due-to-severe-financial-hardship');
  // Keywords start at a word boundary: "etp" must not match inside "pets".
  assert.equal(ruleMatches({ keywords: ['etp'] }, 'Can I claim my pets?'), false);
  assert.equal(ruleMatches({ keywords: ['etp'] }, 'How is my ETP taxed?'), true);
  assert.equal(ruleMatches({ keywords: [] }, 'anything'), false);
  assert.deepEqual(ruleSources('', D), []);
});

test('each 23 Dec benchmark question shows its own official page (HEL-377)', () => {
  const expected = [
    ['Does my employer have to pay super on overtime?', 'what-payments-are-qualifying-earnings'],
    ["Can I sell my shares at a loss in June and buy them back in July?", 'wash-sales'],
    ['I have $4 million in super. What is Division 296?', 'better-targeted-superannuation-concessions'],
    ["I'm 22 and just started my first job. Do I have life insurance through my super?", 'insurance-through-super'],
    ['An uninsured driver hit my car and I only have third party property. Can I claim?', 'crashed-your-car'],
    ["My landlord in Sydney says strata bans pets so I can't have a dog. Is that right?", 'pets-rentals'],
    ['My sister witnessed the will and she is a beneficiary. We live in NSW. Does she lose her gift?', 'act-2006-080'],
    ["We're having a baby in March. Is there a Centrelink payment for that?", 'newborn-upfront-payment'],
    ['I got a redundancy payout. How long until I can get JobSeeker?', 'understanding-income-maintenance-period'],
    ["I'm a nursing student on an unpaid placement. Is there any help?", 'commonwealth-prac-payment'],
    ["I'm on Youth Allowance and need a laptop for uni. Any help?", 'student-start-up-loan'],
    ['I put $10 in a bucket for bushfire relief and donated without a receipt. Can I claim it?', 'natural-disaster-relief-appeal'],
    ['Is there a loan fee on FEE-HELP for my masters?', 'help-loans/fee-help'],
    ['The other driver isn’t insured and hit my car. What now?', 'crashed-your-car'], // curly apostrophe, as phones type it
    ['Does overtime count towards super?', 'what-payments-are-qualifying-earnings'],
    ['Is there a payment for teaching prac?', 'commonwealth-prac-payment'],
    ['Can I keep a cat in my rental in Sydney?', 'pets-rentals'],
  ];
  for (const [q, page] of expected) {
    const chips = ruleSources(q, D);
    assert.ok(chips.slice(0, MAX_CHIPS).some((c) => c.url.includes(page)), q + ' -> ' + JSON.stringify(chips));
  }
  // Near misses stay clear of the new pages (the under 25 rule shares its page with an older rule).
  const pages = expected.map(([, page]) => page).filter((p) => p !== 'insurance-through-super' && p !== 'act-2006-080');
  for (const q of ['I work overtime at a supermarket. How is it taxed?', 'Should I sell my shares in the company buy-back?', 'I have $300,000 in super. Is that enough?',
    'Can I claim petrol for my rental property in NSW?', 'What category does my rent go in? I live in Sydney', 'How much did I spend on my dog last month?',
    'Can I get a start-up loan for my business?', 'How much have I given to charity this year?', 'Is there a limit on FEE-HELP?',
    'I have annual leave owing. Can I cash it out?', 'How do I budget for a newborn?', 'Is my car insurance too expensive?', 'How do I sell my house and buy another?',
    'Can I use the bucket method to budget?', 'How does salary sacrifice work?', 'Is there a loan fee on a Mastercard?',
    'Can I claim a petrol cost driving to my rental in Sydney?', 'My landlord in Sydney wants a category of tenant',
    'Is my dog insurance worth it in Sydney? I also pay rent', 'My mum needs a nursing home placement, how do we pay?',
    "I'm having a baby, how do I handle my mortgage payments?"]) {
    assert.ok(!ruleSources(q, D).some((c) => pages.some((p) => c.url.includes(p))), q + ' -> ' + JSON.stringify(ruleSources(q, D)));
  }
  assert.deepEqual(ruleSources('Will my bank be a witness in court?', D), []);
});

test('a First Home Super Saver question shows the ATO page with the current deadlines', () => {
  for (const q of ['How does the First Home Super Saver scheme work?', 'I signed a contract last week. Can I still use FHSS?']) {
    assert.ok(ruleSources(q, D)[0].url.endsWith('/changes-to-the-first-home-super-saver-scheme'), q);
  }
  assert.ok(!ruleSources('Which super fund is best for a first home buyer?', D).some((c) => c.url.includes('first-home-super-saver')));
});

test('a rule whose source has no address adds no chip, even when its keywords match', () => {
  assert.equal(ruleChip({ topic: 'Act only', source: 'Higher Education Support Act 2003; ATO: Voluntary repayments' }), null);
  assert.deepEqual(sourceLinks('Income Tax Assessment Act 1997 s 83-170'), []);
});

test('each 25 Dec benchmark question shows its own official page (HEL-382)', () => {
  const expected = [
    ['I inherited shares from my mum. She paid $8,000 and they were worth $60,000 when she died. What is my cost base?', 'cost-base-of-inherited-assets'],
    ["I'm selling my house for $620,000. Do I need a clearance certificate?", 'australian-residents-and-clearance-certificates'],
    ['If I sign over my house to my daughter and live there for life, will it affect my pension?', 'guide/4/6/4/50'],
    ['My employer gave me $1,000 of free shares. Do I pay tax on them?', '12-employee-share-schemes-2026'],
    ['Should I choose stepped or level premiums?', 'income-protection-insurance'],
    ["I'm doing a semester overseas in Japan. Can HECS help with the costs?", '2026-os-help-fact-sheet'],
    ["I get income protection payments. Are they taxed if I never claimed the premiums?", 'investments-insurance-and-super/income-protection-insurance'],
    ['The developer wants to use the sunset clause to cancel my off the plan contract in Sydney. Can they?', 'buying-property-off-plan'],
    ['I got sick and withdrew from uni after the census date. Can my HECS be wiped?', 'cancel-your-help-debt'],
    ['Is a 24 months interest-free fridge from a store a good deal?', 'interest-free-deals'],
    ['What is the 45 day rule for franking credits?', 'refund-of-franking-credits-for-individuals'],
    ['How much does an ambulance cost in Victoria?', 'ambulance.vic.gov.au/membership'],
    ["I'm a sole trader. Can I write off a ute and tools this year?", 'instant-asset-writeoff'],
    ['I got a $200,000 compensation payout. When can I get Centrelink?', 'how-we-calculate-preclusion-periods'],
    ['My house was damaged in a flood. Is there a government payment?', 'understanding-government-disaster-support'],
    ['How much does a single person need a year to retire comfortably?', 'retirement-standard'],
    ['How does the 10 year rule work on an investment bond?', 'friendly-societies-bonuses'],
    ["I live in NSW and can't afford to pay my fines. What can I do?", 'work-and-development-order'],
  ];
  for (const [q, page] of expected) {
    const chips = ruleSources(q, D);
    assert.ok(chips.slice(0, 3).some((c) => c.url.includes(page)), q + ' -> ' + JSON.stringify(chips));
  }
  // Other ways people ask the same things.
  for (const [q, page] of [
    ['My dad died and I got his CBA shares. What tax do I pay when I sell?', 'cost-base-of-inherited-assets'],
    ['Why did the buyer keep 15% of my sale price?', 'australian-residents-and-clearance-certificates'],
    ["Mum is transferring her house to me and will live with us for life. What about her pension?", 'guide/4/6/4/50'],
    ['My boss gave me shares. Is there tax?', '12-employee-share-schemes-2026'],
    ['I got an injury payout. Can I still get Centrelink?', 'how-we-calculate-preclusion-periods'],
    ['We lost everything in the floods, is there money from the government?', 'understanding-government-disaster-support'],
    ['How much money do I need each year in retirement?', 'retirement-standard'],
  ]) assert.ok(ruleSources(q, D).some((c) => c.url.includes(page)), q);
  // Near misses stay clear of every new page.
  const pages = expected.map(([, page]) => page);
  for (const q of ['We exchange contracts on a unit next week. What should I check?', 'How does compound interest affect my pension?', 'What exchange rate will I get for euros?',
    'Can I withdraw my super to pay off my HECS?', 'Should I sell my shares?', 'How do I buy government bonds?', 'Is my rental bond safe?',
    'How much super should I have to retire at 60?', 'Is flood cover included in home insurance?', 'How much tax is withheld from my wages?',
    'Can I give my daughter $20,000 for a house?', 'What interest rate am I paying on my card?', 'I got fined at work. Is that legal?', 'Can I build a granny flat to rent out?',
    'What is the best time to sell a house?', 'How much is car insurance for a ute?',
    'My employer shares my tax file number with my super fund, is that ok?', 'Can I give my home address to Centrelink?', 'Can I transfer my home loan while on the pension?',
    'I will retire next year, do I need to sell my house a year before?', 'I withdrew my savings to pay my HECS', 'I want an interest-free home loan, how many months deposit?',
    "I'm an ambulance officer in Brisbane, how much tax do I pay?", 'What compensation does my super fund pay for bad pension advice?', 'I dropped out of uni, can I make voluntary HECS repayments?']) {
    assert.ok(!ruleSources(q, D).some((c) => pages.some((p) => c.url.includes(p))), q + ' -> ' + JSON.stringify(ruleSources(q, D)));
  }
});

test('each 30 Dec benchmark topic shows its own official page (HEL-417)', () => {
  const expected = [
    ["I'm a single mum on Parenting Payment and my youngest turns 14 soon. What changes?", 'who-can-get-parenting-payment'],
    ['When does Parenting Payment stop?', 'who-can-get-parenting-payment'],
    ["I'm 70 and retired. Can I claim a deduction for putting money into super?", 'restrictions-on-voluntary-contributions'],
    ["I'm 69. Can I claim super contributions on tax?", 'restrictions-on-voluntary-contributions'],
    ['What happens to my single parent payment when my son turns 14?', 'who-can-get-parenting-payment'],
    ['My 27 year old son works. Can he be on our family health cover?', 'age-of-dependants-measure'],
    ['Can I stay on my parents health insurance at 24?', 'age-of-dependants-measure'],
    ['I have three kids and earn 72k. What is my compulsory HECS?', 'study-and-training-support-loans/compulsory-repayments'],
    ['My daughter died. Do her kids inherit her share under my will?', 'act-2006-080'],
    ['Is there still a work test for super?', 'restrictions-on-voluntary-contributions'],
    ['Can my daughter, 26 and working, stay on our family health insurance?', 'age-of-dependants-measure'],
    ['What age do kids come off family health cover?', 'age-of-dependants-measure'],
    ['My wife stays home with our kids. Do I have to pay HECS on $70,000?', 'study-and-training-support-loans/compulsory-repayments'],
    ["Does my husband's income change my HECS repayment?", 'study-and-training-support-loans/compulsory-repayments'],
    ['Can I use my super to pay for IVF?', 'compassionate-release-of-super/medical-treatment'],
    ['Will super cover fertility treatment?', 'compassionate-release-of-super/medical-treatment'],
    ["If we buy a caravan with our savings, does our pension change?", 'asset-types'],
    ['Will buying a boat affect my Age Pension?', 'asset-types'],
    ['If my son dies before me, do his kids get his share of my will?', 'act-2006-080'],
    ['Do my grandchildren get the share in my will if my daughter dies first?', 'act-2006-080'],
    ['Can I claim my uni fees on tax?', 'self-education-expenses'],
    ['Is FEE-HELP tax deductible?', 'self-education-expenses'],
  ];
  for (const [q, page] of expected) {
    const chips = ruleSources(q, '2026-12-30');
    assert.ok(chips.some((c) => c.url.includes(page)), q + ' -> ' + JSON.stringify(chips));
  }
  const pages = expected.map(([, page]) => page);
  for (const q of ['I earn $72,000. Is my super contribution tax deductible?', 'Do I pass the Centrelink work test?', 'How much is Parenting Payment?', "I'm 69. How much super can I put in?", 'Can I claim a deduction for super at 45?', 'Do I need health insurance for my son?',
    'How much does family health insurance cost?', 'How much HECS will I repay on $90,000?', 'My wife and I want to buy a car. Does my HECS debt matter?', 'Can I use super for a house deposit?',
    'Can I afford a caravan?', 'How much Age Pension can my mum get?', 'Who gets my super if I die?', 'Will my HECS debt pass to my children when I die?', 'How do I claim HECS-HELP?', 'Can I claim a laptop on tax?']) {
    assert.ok(!ruleSources(q, '2026-12-30').some((c) => pages.some((p) => c.url.includes(p))), q + ' -> ' + JSON.stringify(ruleSources(q, '2026-12-30')));
  }
});

test('questions about someone, not "me", show the rule page too (HEL-423)', () => {
  for (const [q, page] of [
    ['When someone dies, is there one place to tell all the banks?', 'cancel-or-transfer-services'],
    ['If a person dies, who has to tell the bank?', 'cancel-or-transfer-services'],
    ['After a death, does the family notify each bank separately?', 'cancel-or-transfer-services'],
    ["In NSW, if a child dies before their parent, do the grandchildren get that child's share under the parent's will?", 'act-2006-080'],
    ['In New South Wales, what happens under the will when a daughter died before the parent?', 'act-2006-080'],
  ]) assert.ok(ruleSources(q, '2026-12-30').some((c) => c.url.includes(page)), q);
  for (const q of ['What happens to a joint bank account when someone dies?', 'Does super go to the parents if a child dies?', 'Is there a tax on death benefits paid to a bank account?',
    'If a child dies before their parents, who will get their super?', 'What is the best bank for life cover on death?',
    "In Victoria, if a child dies before their parent, do the grandchildren inherit under the parent's will?", 'If a member dies before a parent, does the super fund follow the will?', 'Do I need to tell the bank about a death benefit super payment?']) {
    assert.ok(!ruleSources(q, '2026-12-30').some((c) => /cancel-or-transfer-services|act-2006-080/.test(c.url)), q);
  }
});

test('a library page counts as named by its whole title, and a short title only after "page on"', () => {
  const chips = [{ label: 'ATO: Payments from super', url: 'https://www.ato.gov.au/a' }, { label: 'Services Australia: Age Pension', url: 'https://www.servicesaustralia.gov.au/b' }];
  assert.deepEqual(namedIn(chips, 'See “Payments from super” on the ATO site.'), [chips[0]]);
  assert.deepEqual(namedIn(chips, 'The Age Pension is separate from any payments from superannuation.'), []);
  assert.deepEqual(namedIn(chips, 'See the Services Australia page on the Age Pension.'), [chips[1]]);
  assert.deepEqual(namedIn(null, 'Text'), []);
  assert.deepEqual(namedIn([null, { url: 'https://www.ato.gov.au/x' }], null), []);
});

test('the chip is the first address in the source unless chipUrl names another one in it', () => {
  const source = 'ATO: First page https://www.ato.gov.au/a; ATO: Second page https://www.ato.gov.au/b, ok';
  assert.deepEqual(ruleChip({ source }), { label: 'ATO: First page', url: 'https://www.ato.gov.au/a' });
  assert.deepEqual(ruleChip({ source, chipUrl: 'https://www.ato.gov.au/b' }), { label: 'ATO: Second page', url: 'https://www.ato.gov.au/b' });
  // A chipUrl that is not in the source can't add a page: the first one is used.
  assert.deepEqual(ruleChip({ source, chipUrl: 'https://evil.example/x' }), { label: 'ATO: First page', url: 'https://www.ato.gov.au/a' });
  // No label before the address: the host stands in.
  assert.deepEqual(sourceLinks('SIRA NSW https://www.sira.nsw.gov.au; https://www.tac.vic.gov.au'),
    [{ label: 'SIRA NSW', url: 'https://www.sira.nsw.gov.au' }, { label: 'tac.vic.gov.au', url: 'https://www.tac.vic.gov.au' }]);
});

test('rule chips lead, chips are de-duplicated by address, and there are at most 3', () => {
  const rule = [{ label: 'ATO: Genuine redundancy payments', url: REDUNDANCY_URL }];
  const library = [
    { label: 'ATO: Genuine redundancy payments (library)', url: REDUNDANCY_URL },
    { label: 'ATO: Payments from super', url: 'https://www.ato.gov.au/super' },
    { label: 'ATO: Standard deduction', url: 'https://www.ato.gov.au/sd' },
    { label: 'ATO: Tax rates', url: 'https://www.ato.gov.au/rates' },
  ];
  assert.deepEqual(mergeSources(rule, library), [rule[0], library[1], library[2]]);
  assert.deepEqual(mergeSources([], library.slice(1, 3)), library.slice(1, 3));
});

test('every rule keyword set and chipUrl is well formed', () => {
  for (const r of getConstants(D).reviewedRules) {
    if (r.keywords !== undefined) {
      assert.ok(Array.isArray(r.keywords) && r.keywords.length > 0, 'keywords on ' + r.topic);
      for (const k of r.keywords) assert.ok(typeof k === 'string' && k === k.toLowerCase() && k.trim().length >= 3, r.topic + ': ' + k);
      assert.ok(ruleChip(r), 'a rule with keywords has an address to show: ' + r.topic);
    }
    if (r.chipUrl !== undefined) {
      assert.ok(sourceLinks(r.source).some((l) => l.url === r.chipUrl), 'chipUrl is in the source: ' + r.topic);
    }
  }
});

test('the advisor answer shows the matching rule page, and a library page only when it is named', async () => {
  const gateway = require('../services/gateway');
  const advisor = require('../services/advisor');
  const saved = { hasAnyProvider: gateway.hasAnyProvider, completeAs: gateway.completeAs, verifyAndRevise: gateway.verifyAndRevise };
  gateway.hasAnyProvider = () => true;
  gateway.completeAs = async () => 'Sorry to hear about the job. Here is how the tax works.';
  gateway.verifyAndRevise = async ({ draft: text }) => ({ text, accepted: true, revised: false, issues: [] });
  const library = [
    { label: 'ATO: Payments from super', url: 'https://www.ato.gov.au/super' },
    { label: 'ATO: Standard deduction', url: 'https://www.ato.gov.au/sd' },
    { label: 'ATO: Tax rates', url: 'https://www.ato.gov.au/rates' },
  ];
  const knowledge = Promise.resolve({ section: '', sources: library });
  try {
    const rich = await advisor.chatRich({ name: 'Sam' }, {}, null, [{ role: 'user', content: REDUNDANCY_Q }], [], {}, { knowledge });
    const links = rich.citations.filter((c) => c.url);
    // HEL-423: pages that were only near the question used to follow the rule page.
    assert.deepEqual(links.map((c) => c.url), [REDUNDANCY_URL]);

    gateway.completeAs = async () => 'The ATO’s page on payments from super says more about the super side.';
    const ask = async (extra) => (await advisor.chatRich({ name: 'Sam' }, {}, null, [{ role: 'user', content: REDUNDANCY_Q }], [], {},
      { knowledge: Promise.resolve({ section: '', sources: library, ...extra }) })).citations.filter((c) => c.url).map((c) => c.url);
    assert.deepEqual(await ask({}), [REDUNDANCY_URL, library[0].url], 'a page the reply names');
    const live = [{ title: 'Payments', url: library[0].url, text: 'Page text.' }];
    assert.deepEqual(await ask({ live }), [REDUNDANCY_URL, library[0].url, library[1].url], 'live search pages stay, at most 3 in all');

    const other = await advisor.chatRich({ name: 'Sam' }, {}, null, [{ role: 'user', content: 'How does salary sacrifice work?' }], [], {},
      { knowledge: Promise.resolve({ section: '', sources: library }) });
    assert.deepEqual(other.citations.filter((c) => c.url), library, 'no rule matched: retrieval chips unchanged');
  } finally {
    Object.assign(gateway, saved);
  }
});
