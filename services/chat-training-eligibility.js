'use strict';
// services/chat-training-eligibility.js
// May this member's advisor chat text be used beyond answering them (advisor
// analytics content, training pairs)? Uses the model-training consent rules
// in lib/training-consent.js: a chat is 'general' data unless bank data could
// be in it, in which case it needs the 'cdr' grant, which nothing can give
// yet. Bank data in play = any linked account, any transaction or any
// provider-imported cash, investment, debt or super account (conservative:
// manual-only members are treated the same way).
// Any error means no. Deps are injectable for tests.

async function isChatEligible(userId, deps = {}) {
  try {
    if (userId == null) return false;
    const listConsents = deps.listConsents || require('../db/training-consents').listForUser;
    const listAccounts = deps.listAccounts || require('../db/linked_accounts').getAccountsByUserId;
    const hasTransactions = deps.hasTransactions || require('../db/transactions').hasAnyTransactions;
    const listProviderAssets = deps.listProviderAssets || require('../db/assets').listProviderAccountsForQuality;
    const { isEligibleForSource } = require('../lib/training-consent');
    const [rows, accounts, txns, assets] = await Promise.all([
      listConsents(userId), listAccounts(userId), hasTransactions(userId), listProviderAssets(userId),
    ]);
    const bankData = (accounts && accounts.length) || txns || (assets && assets.length);
    const provenance = bankData ? 'cdr' : 'general';
    const now = deps.now || new Date();
    return isEligibleForSource(rows, 'chat', now, now, provenance) === true;
  } catch {
    return false;
  }
}

module.exports = { isChatEligible };
