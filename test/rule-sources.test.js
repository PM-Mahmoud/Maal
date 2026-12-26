'use strict';
// HEL-335: a reviewed rule's official page shows as a "Based on" chip when the
// rule matches the member's question by its stored keywords.

const test = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['AZURE_OPENAI_ENDPOINT', 'AZURE_OPENAI_API_KEY', 'AZURE_OPENAI_DEPLOYMENT',
  'AZURE_OPENAI_EMBEDDING_DEPLOYMENT', 'GROQ_API_KEY', 'ANTHROPIC_API_KEY', 'AI_API_KEY', 'DEEPSEEK_API_KEY',
  'GATEWAY_BASE_URL', 'GATEWAY_API_KEY', 'LLM_MODEL_STRONG', 'LLM_MODEL_CHEAP']) {
  delete process.env[key];
}

const { ruleSources, mergeSources, ruleMatches, sourceLinks, ruleChip, MAX_CHIPS } = require('../lib/rule-sources');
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

test('a rule whose source has no address adds no chip, even when its keywords match', () => {
  assert.equal(ruleChip({ topic: 'Act only', source: 'Higher Education Support Act 2003; ATO: Voluntary repayments' }), null);
  assert.deepEqual(sourceLinks('Income Tax Assessment Act 1997 s 83-170'), []);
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

test('the advisor answer puts the matching rule chip first and keeps at most 3 chips', async () => {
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
    assert.deepEqual(links.map((c) => c.url), [REDUNDANCY_URL, library[0].url, library[1].url]);

    const other = await advisor.chatRich({ name: 'Sam' }, {}, null, [{ role: 'user', content: 'How does salary sacrifice work?' }], [], {},
      { knowledge: Promise.resolve({ section: '', sources: library }) });
    assert.deepEqual(other.citations.filter((c) => c.url), library, 'no rule matched: retrieval chips unchanged');
  } finally {
    Object.assign(gateway, saved);
  }
});
