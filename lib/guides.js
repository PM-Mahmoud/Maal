'use strict';

/**
 * Public guides and the /score FAQ — owns: the guide list (slugs, titles,
 * descriptions), the figures the guide pages print, and FAQPage JSON-LD.
 * Does NOT own: tax and HECS rules (lib/au-constants.js and
 * shared/au-constants.json, reviewed each July) or the free score's formula
 * (lib/quick-score.js). Figures on the pages are worked out from those, so a
 * July constants update flows into the guides without editing them.
 */

const { getConstants, computeHecsRepayment } = require('./au-constants');

const GUIDES = [
  {
    slug: 'net-worth-australia',
    title: 'How to calculate your net worth in Australia, including super and HECS | HelloMaal',
    description: 'Net worth is what you own minus what you owe. How to count super, HECS-HELP, your home, an offset account and car loans, with a worked example. General information, not financial advice.',
  },
  {
    slug: 'pay-off-hecs-or-invest',
    title: 'Should I pay off HECS early or invest? | HelloMaal',
    description: 'How HECS-HELP indexation and compulsory repayments work in 2026–27, what a voluntary repayment saves, and what to weigh before investing instead. General information, not financial advice.',
  },
];

const aud = (n) => `$${Math.round(n).toLocaleString('en-AU')}`;
const pct = (r) => `${Math.round(r * 1000) / 10}%`;

// The financial year a date falls in, e.g. "2026–27".
function fyLabel(date) {
  const d = new Date(date);
  const start = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
  return `${start}–${String(start + 1).slice(2)}`;
}

// HECS-HELP figures for the guide: thresholds, indexation and a repayment
// table worked out by the same function the app and the advisor use.
function hecsFacts(date = new Date()) {
  const { hecs } = getConstants(date);
  const incomes = [60000, 70000, 80000, 100000, 120000, 150000, 200000];
  const rows = incomes.map((income) => {
    const r = computeHecsRepayment(income, Number.MAX_SAFE_INTEGER, date);
    return { income: aud(income), yearly: aud(r.annualRepayment), fortnightly: aud(r.annualRepayment / 26) };
  });
  return {
    fy: fyLabel(date),
    threshold: aud(hecs.minThreshold),
    band1To: aud(hecs.band1To),
    band1Rate: `${Math.round(hecs.band1Rate * 100)}c`,
    band2Rate: `${Math.round(hecs.band2Rate * 100)}c`,
    tenPercentAbove: aud(hecs.tenPercentAbove),
    indexation: pct(hecs.indexationRate),
    savedPer1000: aud(1000 * hecs.indexationRate),
    rows,
  };
}

// Worked example for the net worth guide. Made-up figures; the totals are
// computed so the page can't print a sum that doesn't add up.
function netWorthExample() {
  const assets = [
    ['Cash, savings and offset account', 25000],
    ['Super', 65000],
    ['Shares and ETFs', 20000],
    ['Home (what it would sell for today)', 750000],
    ['Car (what it would sell for today)', 18000],
  ];
  const debts = [
    ['Home loan balance', 500000],
    ['HECS-HELP balance', 30000],
    ['Car loan', 10000],
    ['Credit card balance', 2000],
  ];
  const sum = (xs) => xs.reduce((t, [, v]) => t + v, 0);
  const totalAssets = sum(assets);
  const totalDebts = sum(debts);
  const superBal = assets[1][1];
  return {
    assets: assets.map(([k, v]) => [k, aud(v)]),
    debts: debts.map(([k, v]) => [k, aud(v)]),
    totalAssets: aud(totalAssets),
    totalDebts: aud(totalDebts),
    netWorth: aud(totalAssets - totalDebts),
    outsideSuper: aud(totalAssets - totalDebts - superBal),
  };
}

// ASFA Retirement Standard figures quoted on /score. Read from ASFA's page on
// 21 Dec 2026 (https://www.superannuation.asn.au/consumers/retirement-standard/):
// the December 2026 standard for homeowners, and the lump sums for a comfortable
// retirement at 67, which ASFA doesn't update every quarter. Refresh with the
// constants each quarter. Not used in any calculation.
const ASFA_STANDARD = {
  asAt: 'December 2026',
  url: 'https://www.superannuation.asn.au/consumers/retirement-standard/',
  rows: [
    ['Comfortable lifestyle, single', '$56,966 a year', '$630,000'],
    ['Comfortable lifestyle, couple', '$79,989 a year', '$730,000'],
    ['Modest lifestyle, single', '$37,045 a year', '$110,000'],
    ['Modest lifestyle, couple', '$53,303 a year', '$120,000'],
  ],
};

const SCORE_FAQ = [
  ['How do I know if I’m doing OK with money?', 'Look at five things together: how many months your savings would cover, how your debts compare with what you earn, whether your super is on track, how your net worth compares with other Australians your age, and whether you are protected if something goes wrong. The free HelloMaal Score estimates three of them (debt, super and wealth) from six answers. The full score in HelloMaal covers all five.'],
  ['Is the HelloMaal Score a credit score?', 'No. A credit score is for lenders deciding whether to lend to you. The HelloMaal Score is for you: it measures your overall financial health and never affects your credit file.'],
  ['Do I need to connect my bank or give a card?', 'No. The free score asks six questions about your age, income, what you own, what you owe, any HECS-HELP and your super. It takes about two minutes.'],
  ['Is this financial advice?', 'No. The HelloMaal Score is general information for educational purposes. It does not consider your full situation, so check anything important with a licensed professional.'],
];

// FAQPage JSON-LD for questions shown on the same page.
function faqJsonLd(items) {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  }).replace(/</g, '\\u003c');
}

module.exports = { GUIDES, hecsFacts, netWorthExample, ASFA_STANDARD, SCORE_FAQ, faqJsonLd, fyLabel };
