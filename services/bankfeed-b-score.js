'use strict';

// TaleFin's Smart Score for a finished report. Off unless
// BANKFEED_B_SCORE_ENABLED is 'true', because each scored member costs extra.
// It is only stored: no screen or API shows it until TaleFin agrees in writing
// that members may see it.
//
// A score covers the banks in one report, and we make one report per bank. With
// several banks there are several scores, each blind to the other banks.

const client = require('../lib/bankfeed-b-client');
const { mapScore } = require('../lib/bankfeed-b-mapping');
const { safeError } = require('../lib/safe-log');

const RETRIES = 5;
const RETRY_MS = 2000;

function isEnabled() {
  return (process.env.BANKFEED_B_SCORE_ENABLED || '').trim() === 'true';
}

/** The provider answers 500 while a new report is still settling, so wait and ask again. */
async function fetchScore(reference, { retryMs = RETRY_MS } = {}) {
  const { vendorLabel } = client.requireConfig();
  for (let attempt = 0; ; attempt++) {
    try {
      return mapScore(await client.call(`/api/v1/score/calculate/${vendorLabel}/`, {
        method: 'POST', body: { vendor_specific_id: reference }, label: 'score',
      }));
    } catch (error) {
      if (error.status !== 500 || attempt >= RETRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryMs));
    }
  }
}

const running = new Set();

/** Scores one report if it needs it. Never throws: the bank data matters more, and the next refresh tries again. */
async function scoreReport(userId, reference, { store = require('../db/bankfeed-b'), retryMs } = {}) {
  if (!isEnabled() || running.has(reference)) return false;
  running.add(reference);
  try {
    if (!await store.needsScore(userId, reference)) return false;
    await store.saveScore(userId, reference, await fetchScore(reference, { retryMs }));
    return true;
  } catch (error) {
    console.error('[bank-feeds] Smart Score failed: bankfeed-b', safeError(error));
    return false;
  } finally {
    running.delete(reference);
  }
}

module.exports = { isEnabled, fetchScore, scoreReport };
