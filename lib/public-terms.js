'use strict';

const membership = require('./membership');
const referrals = require('./referrals');
const { termsClauses, PRIVACY_CLAUSES, UPDATED_LABEL } = require('./hellomaal-docs');

function publicTermsUrl(flag = process.env.PUBLIC_TERMS_LINKS) {
  return flag === '1' ? '/terms' : null;
}

function termsLocals(flag) {
  const { firstYearCents, yearCents } = membership.MEMBERSHIP;
  const locals = {
    draft: !publicTermsUrl(flag),
    firstYear: membership.formatAud(firstYearCents),
    renewal: membership.formatAud(yearCents),
    trialDays: membership.TRIAL_DAYS,
    requiredPaid: referrals.REQUIRED_PAID,
    waitlistInvites: referrals.MAX_INVITE_SIGNUPS,
  };
  // Clause copy lives in lib/hellomaal-docs.js so the Vault shows the same words.
  return { ...locals, updated: UPDATED_LABEL, termsClauses: termsClauses(locals), privacyClauses: PRIVACY_CLAUSES };
}

module.exports = { publicTermsUrl, termsLocals };
