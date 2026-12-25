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

const { ruleSources, mergeSources, ruleMatches, sourceLinks, ruleChip } = require('../lib/rule-sources');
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
