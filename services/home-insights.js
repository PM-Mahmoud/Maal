'use strict';

const profiles = require('../db/profiles');
const assets = require('../db/assets');
const transactions = require('../db/transactions');
const { profileFacts } = require('../lib/score-inputs');
const { buildHomeInsights } = require('../lib/home-insights');
const { safeError } = require('../lib/safe-log');

async function homeInsightsHandler(req, res) {
  const userId = req.session.userId;
  if (!userId) return res.status(401).json({ error: 'Not authenticated' });

  try {
    const [row, summary, effective] = await Promise.all([
      profiles.getProfileByUserId(userId),
      assets.getAssetSummary(userId),
      transactions.getCashFlowTransactions(userId),
    ]);
    // The same cash and HECS-HELP the score reads: accounts first, then typed amounts.
    const profile = assets.mergeAssetSummaryIntoProfile(row, summary);
    const { cash } = profileFacts(profile);
    // A confirmed zero-balance account still supports a zero-month estimate.
    return res.json(buildHomeInsights({ profile: { ...profile, cash_savings: cash }, hasCash: cash !== null, transactions: effective }));
  } catch (error) {
    console.error('/api/v1/home-insights error:', safeError(error));
    return res.status(500).json({ error: 'Could not load Home estimates.' });
  }
}

module.exports = { homeInsightsHandler };
