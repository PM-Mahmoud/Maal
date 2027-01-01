'use strict';

const { createProviderImportHandler } = require('./provider-import-job');
const { createBankfeedSync } = require('./bankfeed-sync');
const { createStore } = require('../db/bankfeed-import');
const { createShareAccountsSync } = require('./share-accounts-sync');
const registry = require('../lib/bank-feed-registry');
const shareAccounts = require('../lib/share-accounts');

function handlerFor(providerId) {
  const sync = createBankfeedSync({
    providerId,
    adapter: registry.adapterFor(providerId),
    mapping: registry.mappingFor(providerId),
    store: createStore(providerId),
  });
  return createProviderImportHandler({ provider: providerId, sync });
}

const importHandlers = Object.fromEntries(
  Object.entries(registry.DEFINITIONS).map(([id, definition]) => [definition.jobType, handlerFor(id)])
);

// Share trading accounts (lib/share-accounts.js) run through the same job.
importHandlers[shareAccounts.definition(shareAccounts.PROVIDER).jobType] = createProviderImportHandler({
  provider: shareAccounts.PROVIDER, sync: createShareAccountsSync(),
});

module.exports = { importHandlers };
