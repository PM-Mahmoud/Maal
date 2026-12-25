// GENERATED from shared/merchant-logos.mjs by scripts/build-shared-cjs.js. Do not edit:
// change the .mjs file and run `node scripts/build-shared-cjs.js`.
'use strict';
// shared/merchant-logos.mjs — the merchants HelloMaal shows a logo for. The
// browser matches a transaction to one of these and asks for that name alone,
// so descriptions, which can hold people's names, never go in an address.
// The server (lib/logo-keys.js) matches again and never trusts what it is sent.

// Merchant name fragments → domain. Longest fragment wins ('uber eats' before
// 'uber'). Fragments are matched on whole words of the normalised name.
const MERCHANT_DOMAINS = {
  woolworths: 'woolworths.com.au', coles: 'coles.com.au', aldi: 'aldi.com.au', iga: 'iga.com.au',
  costco: 'costco.com.au', bunnings: 'bunnings.com.au', kmart: 'kmart.com.au', target: 'target.com.au',
  'big w': 'bigw.com.au', 'jb hi fi': 'jbhifi.com.au', officeworks: 'officeworks.com.au',
  'harvey norman': 'harveynorman.com.au', 'the good guys': 'thegoodguys.com.au', ikea: 'ikea.com',
  myer: 'myer.com.au', 'david jones': 'davidjones.com', 'chemist warehouse': 'chemistwarehouse.com.au',
  priceline: 'priceline.com.au', 'dan murphys': 'danmurphys.com.au', bws: 'bws.com.au',
  liquorland: 'liquorland.com.au', '7 eleven': '7eleven.com.au', ampol: 'ampol.com.au', bp: 'bp.com',
  shell: 'shell.com.au', netflix: 'netflix.com', spotify: 'spotify.com', stan: 'stan.com.au',
  binge: 'binge.com.au', kayo: 'kayosports.com.au', foxtel: 'foxtel.com.au', 'disney plus': 'disneyplus.com',
  youtube: 'youtube.com', amazon: 'amazon.com.au', 'amazon prime': 'amazon.com.au', apple: 'apple.com',
  google: 'google.com', microsoft: 'microsoft.com', adobe: 'adobe.com', openai: 'openai.com',
  chatgpt: 'openai.com', uber: 'uber.com', 'uber eats': 'ubereats.com', doordash: 'doordash.com',
  menulog: 'menulog.com.au', didi: 'didiglobal.com', telstra: 'telstra.com.au', optus: 'optus.com.au',
  vodafone: 'vodafone.com.au', tpg: 'tpg.com.au', 'aussie broadband': 'aussiebroadband.com.au',
  agl: 'agl.com.au', 'origin energy': 'originenergy.com.au', energyaustralia: 'energyaustralia.com.au',
  'red energy': 'redenergy.com.au', mcdonalds: 'mcdonalds.com.au', kfc: 'kfc.com.au',
  'hungry jacks': 'hungryjacks.com.au', 'guzman y gomez': 'guzmanygomez.com.au', dominos: 'dominos.com.au',
  grilld: 'grilld.com.au', starbucks: 'starbucks.com.au', qantas: 'qantas.com',
  'virgin australia': 'virginaustralia.com', jetstar: 'jetstar.com', airbnb: 'airbnb.com.au',
  'booking com': 'booking.com', paypal: 'paypal.com', afterpay: 'afterpay.com',
  medibank: 'medibank.com.au', bupa: 'bupa.com.au', nib: 'nib.com.au', hcf: 'hcf.com.au',
  'anytime fitness': 'anytimefitness.com.au', 'fitness first': 'fitnessfirst.com.au',
  linkt: 'linkt.com.au', 'transport for nsw': 'transport.nsw.gov.au', opal: 'transport.nsw.gov.au',
  myki: 'ptv.vic.gov.au', 'go card': 'translink.com.au', ebay: 'ebay.com.au', temu: 'temu.com',
  shein: 'shein.com', 'the iconic': 'theiconic.com.au', canva: 'canva.com',
};

const MERCHANT_KEYS = Object.keys(MERCHANT_DOMAINS)
  .map((k) => [k, k.split(' ')])
  .sort((a, b) => b[0].length - a[0].length);

/** Lower case, '&' → 'and', apostrophes dropped, other punctuation → space. */
function normaliseMerchantName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/\+/g, ' plus ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Merchant name ('WOOLWORTHS METRO 1234 SYDNEY') → its key ('woolworths'), or null. */
function merchantKey(name) {
  const words = normaliseMerchantName(name).split(' ').filter(Boolean);
  if (!words.length || words.length > 40) return null;
  for (const [key, parts] of MERCHANT_KEYS) {
    for (let i = 0; i + parts.length <= words.length; i += 1) {
      if (parts.every((p, j) => words[i + j] === p)) return key;
    }
  }
  return null;
}

module.exports = { MERCHANT_DOMAINS, normaliseMerchantName, merchantKey };
