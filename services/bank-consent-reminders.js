'use strict';
// services/bank-consent-reminders.js: emails a member once, about 14 days before
// the permission they gave a bank runs out, so they can renew it before their
// balances stop updating. Runs in the daily sweep. Members who turned optional
// email off still see the notice on Accounts.

const { safeError } = require('../lib/safe-log');
const { REMIND_DAYS, banksToRemind, markReminded } = require('../lib/bank-consents');

function sydneyDate(iso) {
  return new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Sydney' });
}

async function sendDueBankReminders({
  now = new Date(),
  registry = require('../lib/bank-feed-registry'),
  healthStore = require('../db/connection-health'),
  sendEmail = require('./email').sendEmail,
  email = require('./auth-emails').bankRenewalEmail,
} = {}) {
  let sent = 0;
  let failed = 0;
  for (const provider of Object.keys(registry.DEFINITIONS)) {
    if (!registry.isEnabled(provider)) continue;
    const until = new Date(now.getTime() + REMIND_DAYS * 86400000);
    for (const row of await healthStore.listExpiringConsents(provider, until)) {
      const banks = registry.isAllowlisted(row.email) ? banksToRemind(row.details, now) : [];
      if (!banks.length) continue;
      try {
        await sendEmail({
          to: row.email,
          ...email({ banks: banks.map((bank) => ({ name: bank.name, endsOn: sydneyDate(bank.expires_at) })) }),
          idempotencyKey: `bank-renewal:${provider}:${row.user_id}:${banks.map((bank) => bank.expires_at).sort().join(',')}`,
        });
        await healthStore.mergeDetails(row.user_id, provider, { reminded: markReminded(row.details, banks) });
        sent += 1;
      } catch (error) {
        failed += 1;
        console.error('[bank-renewal] member failed:', safeError(error));
      }
    }
  }
  return { sent, failed };
}

module.exports = { sendDueBankReminders };
