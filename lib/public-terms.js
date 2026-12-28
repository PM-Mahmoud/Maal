'use strict';

const membership = require('./membership');
const referrals = require('./referrals');
const { termsClauses, PRIVACY_CLAUSES, UPDATED_LABEL } = require('./hellomaal-docs');

// Terms and privacy are linked across the site (Mahmoud, 22 Dec 2026).
// PUBLIC_TERMS_LINKS=0 is the switch to hide them again without a deploy.
function publicTermsUrl(flag = process.env.PUBLIC_TERMS_LINKS) {
  return flag === '0' ? null : '/terms';
}

function termsLocals(flag) {
  const { monthCents, yearCents } = membership.MEMBERSHIP;
  const locals = {
    draft: !publicTermsUrl(flag),
    month: membership.formatAud(monthCents),
    year: membership.formatAud(yearCents),
    referralReward: membership.formatAud(referrals.RENEWAL_DISCOUNT_CENTS),
    trialDays: membership.TRIAL_DAYS,
    requiredPaid: referrals.REQUIRED_PAID,
    waitlistInvites: referrals.MAX_INVITE_SIGNUPS,
  };
  // Clause copy lives in lib/hellomaal-docs.js so the Vault shows the same words.
  return { ...locals, updated: UPDATED_LABEL, termsClauses: termsClauses(locals), privacyClauses: PRIVACY_CLAUSES };
}

module.exports = { publicTermsUrl, termsLocals };
