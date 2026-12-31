'use strict';
// Checks TWELVE_DATA_API_KEY with four small calls and says what the plan
// covers. Run it on the host, where the key is: node scripts/check-twelvedata.js
// It never prints the key, and works before TWELVE_DATA_ENABLED is set.
const { hasKey, listing, isFor, request } = require('../services/twelvedata');

const CHECKS = [
  ['US price (Apple)', 'AAPL', '/quote', {}],
  ['US price history (S&P 500 fund)', 'SPY', '/time_series', { interval: '1day', outputsize: '5' }],
  ['ASX price (CBA)', 'CBA.AX', '/quote', {}],
  ['ASX price history (CBA)', 'CBA.AX', '/time_series', { interval: '1day', outputsize: '5' }],
];
const REASONS = {
  401: 'the key was not accepted',
  403: 'not in this plan',
  404: 'not found, or not in this plan',
  429: 'the free allowance is used up, try again in a minute',
};

async function main() {
  if (!hasKey()) {
    console.log('TWELVE_DATA_API_KEY is not set here, or has a space or line break inside it.');
    process.exitCode = 1;
    return;
  }
  for (const [label, symbol, path, extra] of CHECKS) {
    const l = listing(symbol);
    try {
      const r = await request(path, { symbol: l.symbol, ...l.where, ...extra });
      const about = r.meta || r;
      const latest = r.values ? r.values[0] : r;
      const price = latest && Number(latest.close);
      if (isFor(about, l) && price > 0) console.log(`OK    ${label}: ${price} ${about.currency} on ${about.exchange}, ${latest.datetime}`);
      else {
        console.log(`WRONG ${label}: got ${about.symbol || 'no symbol'} in ${about.currency || 'no currency'} on ${about.exchange || 'no exchange'} (${about.mic_code || 'no code'})`);
        process.exitCode = 1;
      }
    } catch (e) {
      console.log(`NO    ${label}: ${REASONS[e.code] || 'no answer from Twelve Data'}`);
      // The free plan has few ASX listings, so only a missing US price is a failure.
      if (!l.asx) process.exitCode = 1;
    }
  }
}

if (require.main === module) main();
module.exports = { main };
