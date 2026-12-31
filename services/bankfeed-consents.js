'use strict';

// Withdraws a member's bank consents and share account connections at the provider before their data is
// erased (Delete account, Reset all my data). Once our connection row is gone
// nothing can withdraw them, and the provider would keep collecting and
// billing for the bank data of someone who has left.

const connections = require('../db/provider-connections');
const registry = require('../lib/bank-feed-registry');
const shareAccounts = require('../lib/share-accounts');
const { safeError } = require('../lib/safe-log');

const anyAdapter = (provider) => registry.adapterFor(provider) || shareAccounts.adapterFor(provider);

function withdrawalFailed(provider, error, log) {
  log.error('[bank-feeds] withdrawal at the provider failed; nothing erased:', provider, safeError(error));
  const failure = new Error('Bank consent could not be withdrawn');
  failure.code = 'bank_consent_failed';
  return failure;
}

/** Withdraws every consent and removes our connection, so the app shows the bank as disconnected. */
async function revokeAllConsents(userId, { connectionStore = connections, adapterFor = anyAdapter, log = console } = {}) {
  let revoked = 0;
  for (const user of await connectionStore.listProviderUsers(userId)) {
    const adapter = adapterFor(user.provider);
    if (!adapter?.revokeConsent) continue;
    try {
      revoked += await adapter.revokeConsent(user);
    } catch (error) {
      throw withdrawalFailed(user.provider, error, log);
    }
    await connectionStore.deleteConnection(userId, user.provider);
    // The provider no longer knows them, so asking it to delete them again could only fail.
    if (adapter.revokeDeletesMember) await connectionStore.forgetProviderUser(userId, user.provider);
  }
  return revoked;
}

/** Deletes the provider's own record of a member whose account is being deleted: their email and name. */
async function forgetMember(userId, { connectionStore = connections, adapterFor = anyAdapter, log = console } = {}) {
  for (const user of await connectionStore.listProviderUsers(userId)) {
    try {
      await adapterFor(user.provider)?.deleteEndUser?.(user);
    } catch (error) {
      throw withdrawalFailed(user.provider, error, log);
    }
  }
}

module.exports = { revokeAllConsents, forgetMember };
