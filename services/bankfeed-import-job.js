'use strict';

const { createProviderImportHandler } = require('./provider-import-job');
const { createBankfeedSync } = require('./bankfeed-sync');
const { createStore } = require('../db/bankfeed-import');
const registry = require('../lib/bank-feed-registry');

function handlerFor(providerId) {
  const sync = createBankfeedSync({
    providerId,
    adapter: registry.adapterFor(providerId),
    mapping: registry.mappingFor(providerId),
    store: createStore(providerId),
  });
  return createProviderImportHandler({ provider: providerId, sync });
}

module.exports = {
  bankfeedAImportHandler: handlerFor('bankfeed-a'),
  bankfeedBImportHandler: handlerFor('bankfeed-b'),
};
