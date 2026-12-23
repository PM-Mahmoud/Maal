'use strict';

// Withdraws a member's bank consents at the provider before their data is
// erased (Delete account, Reset all my data). Once our connection row is gone
// nothing can withdraw them, and the provider would keep collecting and
// billing for the bank data of someone who has left.

const connections = require('../db/provider-connections');
const registry = require('../lib/bank-feed-registry');
const { safeError } = require('../lib/safe-log');

async function revokeAllConsents(userId, { connectionStore = connections, adapterFor = registry.adapterFor, log = console } = {}) {
  let revoked = 0;
  for (const connection of await connectionStore.listConnections(userId)) {
    const adapter = adapterFor(connection.provider);
    if (!adapter?.revokeConsent) continue;
    try {
      revoked += await adapter.revokeConsent(connection);
    } catch (error) {
      log.error('[bank-feeds] consent withdrawal failed; nothing erased:', connection.provider, safeError(error));
      const failure = new Error('Bank consent could not be withdrawn');
      failure.code = 'bank_consent_failed';
      throw failure;
    }
  }
  return revoked;
}

module.exports = { revokeAllConsents };
