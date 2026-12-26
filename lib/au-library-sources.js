'use strict';
// The AU library's reading list (advisor plan step 3). `pages` are single
// official pages, most of them already cited by the reviewed figures in
// shared/au-constants.json. `hubs` are section index pages: a refresh reads
// the hub, then the pages it links to under `prefixes`, `depth` levels down,
// up to `max` pages per hub. Only *.gov.au addresses are ever fetched
// (lib/au-library.js isOfficialUrl). Pages that 404 are marked 'gone' and
// listed by `node scripts/refresh-au-library.js --report`, so a moved page
// shows up rather than going quietly stale.

const ATO = 'ATO';
const SA = 'Services Australia';

const pages = [
  // Tax
  [ATO, 'tax', 'https://www.ato.gov.au/tax-rates-and-codes/tax-rates-australian-residents'],
  [ATO, 'tax', 'https://www.ato.gov.au/individuals-and-families/income-deductions-offsets-and-records/deductions-you-can-claim/work-related-deductions/standard-deduction-for-work-related-expenses'],
  [ATO, 'tax', 'https://www.ato.gov.au/individuals-and-families/income-deductions-offsets-and-records/deductions-you-can-claim/working-from-home-expenses/fixed-rate-method'],
  [ATO, 'tax', 'https://www.ato.gov.au/individuals-and-families/medicare-and-private-health-insurance/medicare-levy-surcharge/medicare-levy-surcharge-income-thresholds-and-rates'],
  [ATO, 'cgt', 'https://www.ato.gov.au/individuals-and-families/investments-and-assets/capital-gains-tax/cgt-discount'],
  [ATO, 'cgt', 'https://www.ato.gov.au/individuals-and-families/investments-and-assets/capital-gains-tax/capital-gains-tax-reform'],
  // The newest full ATO explanation of share schemes is the yearly tax return page: move it on each July.
  [ATO, 'tax', 'https://www.ato.gov.au/forms-and-instructions/individual-tax-return-2026-instructions/income-questions-1-12-individual-tax-return-2026/12-employee-share-schemes-2026'],
  [ATO, 'help', 'https://www.ato.gov.au/tax-rates-and-codes/study-and-training-support-loans-rates-and-repayment-thresholds'],
  // Super
  [ATO, 'super', 'https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/contributions-caps'],
  [ATO, 'super', 'https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/payments-from-super'],
  [ATO, 'super', 'https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/transfer-balance-cap'],
  [ATO, 'super', 'https://www.ato.gov.au/individuals-and-families/super-for-individuals-and-families/super/withdrawing-and-using-your-super/super-withdrawal-options'],
  [ATO, 'super', 'https://www.ato.gov.au/individuals-and-families/super-for-individuals-and-families/super/withdrawing-and-using-your-super/retirement-withdrawal-lump-sum-or-income-stream'],
  // Written for SMSFs, but it holds the minimum yearly payment rates by age, which are the same for every fund.
  [ATO, 'super', 'https://www.ato.gov.au/individuals-and-families/super-for-individuals-and-families/self-managed-super-funds-smsf/paying-smsf-benefits/income-stream-pension-rules-and-payments'],
  [ATO, 'super', 'https://www.ato.gov.au/businesses-and-organisations/super-for-employers/about-payday-super'],
  // Centrelink
  [SA, 'centrelink', 'https://www.servicesaustralia.gov.au/age-pension'],
  [SA, 'centrelink', 'https://www.servicesaustralia.gov.au/who-can-get-age-pension'],
  [SA, 'centrelink', 'https://www.servicesaustralia.gov.au/how-much-age-pension-you-can-get'],
  [SA, 'centrelink', 'https://www.servicesaustralia.gov.au/assets-test-for-age-pension'],
  [SA, 'centrelink', 'https://www.servicesaustralia.gov.au/income-test-for-age-pension'],
  [SA, 'centrelink', 'https://www.servicesaustralia.gov.au/deeming'],
  [SA, 'centrelink', 'https://www.servicesaustralia.gov.au/how-work-bonus-works'],
  [SA, 'centrelink', 'https://www.servicesaustralia.gov.au/family-tax-benefit'],
  [SA, 'centrelink', 'https://www.servicesaustralia.gov.au/commonwealth-seniors-health-card'],
  // Health cover, housing
  ['privatehealth.gov.au', 'health', 'https://www.privatehealth.gov.au/health_insurance/surcharges_incentives/lifetime_health_cover.htm'],
  ['Housing Australia', 'housing', 'https://www.housingaustralia.gov.au/support-buy-home/first-home-guarantee'],
  // Stamp duty (state revenue offices)
  ['Revenue NSW', 'stamp-duty', 'https://www.revenue.nsw.gov.au/taxes-duties-levies-royalties/transfer-duty'],
  ['Revenue NSW', 'stamp-duty', 'https://www.revenue.nsw.gov.au/grants-schemes/assistance-scheme'],
  ['Queensland Revenue Office', 'stamp-duty', 'https://qro.qld.gov.au/duties/transfer-duty/'],
  ['RevenueSA', 'stamp-duty', 'https://www.revenuesa.sa.gov.au/stamp-duty-land/rate-of-stamp-duty'],
  ['ACT Revenue Office', 'stamp-duty', 'https://www.revenue.act.gov.au/duties/conveyance-duty'],
  ['ACT Revenue Office', 'stamp-duty', 'https://www.revenue.act.gov.au/home-buyer-assistance/home-buyer-concession-scheme/about-the-home-buyer-concession-scheme'],
  ['State Revenue Office Tasmania', 'stamp-duty', 'https://www.sro.tas.gov.au/property-transfer-duties'],
  ['Territory Revenue Office', 'stamp-duty', 'https://treasury.nt.gov.au/dtf/territory-revenue-office/stamp-duty'],
].map(([publisher, topic, url]) => ({ publisher, topic, url }));

const hubs = [
  { publisher: ATO, topic: 'tax', url: 'https://www.ato.gov.au/tax-rates-and-codes', prefixes: ['/tax-rates-and-codes/'], depth: 1, max: 40 },
  { publisher: ATO, topic: 'tax', url: 'https://www.ato.gov.au/individuals-and-families/income-deductions-offsets-and-records', prefixes: ['/individuals-and-families/income-deductions-offsets-and-records/'], depth: 2, max: 70 },
  { publisher: ATO, topic: 'cgt', url: 'https://www.ato.gov.au/individuals-and-families/investments-and-assets', prefixes: ['/individuals-and-families/investments-and-assets/'], depth: 2, max: 60 },
  { publisher: ATO, topic: 'super', url: 'https://www.ato.gov.au/individuals-and-families/super-for-individuals-and-families', prefixes: ['/individuals-and-families/super-for-individuals-and-families/'], depth: 2, max: 70 },
  { publisher: ATO, topic: 'tax', url: 'https://www.ato.gov.au/individuals-and-families/medicare-and-private-health-insurance', prefixes: ['/individuals-and-families/medicare-and-private-health-insurance/'], depth: 1, max: 20 },
  { publisher: ATO, topic: 'help', url: 'https://www.ato.gov.au/individuals-and-families/study-and-training-support-loans', prefixes: ['/individuals-and-families/study-and-training-support-loans/'], depth: 1, max: 20 },
  { publisher: ATO, topic: 'residency', url: 'https://www.ato.gov.au/individuals-and-families/coming-to-australia-or-going-overseas', prefixes: ['/individuals-and-families/coming-to-australia-or-going-overseas/'], depth: 1, max: 25 },
  { publisher: 'Moneysmart', topic: 'money', url: 'https://moneysmart.gov.au', prefixes: ['/budgeting', '/how-super-works', '/managing-debt', '/credit-reports-and-scores', '/home-loans', '/retirement-income', '/banking', '/investing', '/glossary', '/financial-advice', '/insurance', '/check-and-report-scams'], depth: 2, max: 90 },
];

// A cap on the whole library, so a hub that grows can't run up embedding cost.
const MAX_PAGES = 500;

module.exports = { pages, hubs, MAX_PAGES };
