'use strict';

const profiles = require('../db/profiles');
const assets = require('../db/assets');
const transactions = require('../db/transactions');
const { profileFacts } = require('../lib/score-inputs');
const { buildHomeInsights } = require('../lib/home-insights');
const { safeError } = require('../lib/safe-log');
const { withSharedReads } = require('../lib/shared-reads');

/** Cash runway and the indicative tax estimate for one member. */
async function homeInsights(userId) {
  const [row, summary, effective] = await withSharedReads(() => Promise.all([
    profiles.getProfileByUserId(userId),
    assets.getAssetSummary(userId),
    transactions.getCashFlowTransactions(userId),
  ]));
  // The same cash and HECS-HELP the score reads: accounts first, then typed amounts.
  const profile = assets.mergeAssetSummaryIntoProfile(row, summary);
  const { cash } = profileFacts(profile);
  // A confirmed zero-balance account still supports a zero-month estimate.
  return buildHomeInsights({ profile: { ...profile, cash_savings: cash }, hasCash: cash !== null, transactions: effective });
}

async function homeInsightsHandler(req, res) {
  const userId = req.session.userId;
  if (!userId) return res.status(401).json({ error: 'Not authenticated' });

  try {
    return res.json(await homeInsights(userId));
  } catch (error) {
    console.error('/api/v1/home-insights error:', safeError(error));
    return res.status(500).json({ error: 'Could not load Home estimates.' });
  }
}

module.exports = { homeInsights, homeInsightsHandler };
