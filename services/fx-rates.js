'use strict';

// What one unit of each foreign currency is worth in Australian dollars, from
// the European Central Bank's daily reference rates (Frankfurter). Throws when
// they can't be read, because a holding must never be saved at a made-up rate.

const ENDPOINTS = ['https://api.frankfurter.dev/v1', 'https://api.frankfurter.app'];
const TTL_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 8000;
let saved = null;

/** { AUD: 1, USD: 1.54, … } from an answer of "units per A$1", or null when it isn't one. */
function audPerUnit(json) {
  if (!json || json.base !== 'AUD' || Number(json.amount) !== 1 || !json.rates || typeof json.rates !== 'object') return null;
  const rates = { AUD: 1 };
  for (const [currency, perAud] of Object.entries(json.rates)) {
    if (/^[A-Z]{3}$/.test(currency) && Number(perAud) > 0) rates[currency] = 1 / Number(perAud);
  }
  return Object.keys(rates).length > 1 ? rates : null;
}

async function getAudRates({ fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  if (saved && saved.until > now) return saved.rates;
  for (const base of ENDPOINTS) {
    try {
      const response = await fetchImpl(`${base}/latest?from=AUD`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const rates = response.ok ? audPerUnit(await response.json()) : null;
      if (rates) {
        saved = { rates, until: now + TTL_MS };
        return rates;
      }
    } catch { /* try the next address */ }
  }
  throw new Error('Exchange rates are unavailable');
}

module.exports = { getAudRates, audPerUnit };
