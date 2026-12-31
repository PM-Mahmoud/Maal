'use strict';

// Reads a member's connected share accounts from SnapTrade and saves them as
// one step, so a failure part-way leaves the last good figures in place.

const connections = require('../db/provider-connections');
const connectionHealth = require('../db/connection-health');
const { PROVIDER, brokerNamed } = require('../lib/share-accounts');
const mapping = require('../lib/snaptrade-mapping');

// SnapTrade reads a new connection in the background, usually within a minute.
const FIRST_READ_MS = 30 * 60 * 1000;
const READY_TRIES = 4;
const READY_WAIT_MS = 8000;
// Far more than anyone has, so a faulty answer can't fill the tables.
const MAX_ACCOUNTS = 40;
const MAX_HOLDINGS = 2000;

function createShareAccountsSync({
  adapter = require('./snaptrade'), store = require('../db/share-accounts'), connectionStore = connections, healthStore = connectionHealth,
  getRates = require('./fx-rates').getAudRates, now = () => Date.now(), wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
} = {}) {
  /** The member's connections, each with its accounts: { id, broker, disabled, waiting, accounts }. */
  async function readConnections(connection) {
    const [links, accounts] = [await adapter.listConnections(connection), await adapter.listAccounts(connection)];
    return links.map((link) => {
      const known = brokerNamed(link.brokerage?.display_name, link.brokerage?.name);
      const own = accounts.filter((account) => account?.connection_id === link.id && mapping.usableAccount(account, { sandbox: known?.id === 'sandbox' }));
      const ready = own.filter((account) => account.sync_status?.positions && account.sync_status?.balances);
      return {
        id: link.id,
        broker: known?.name || String(link.brokerage?.display_name || link.brokerage?.name || 'Share account').slice(0, 60),
        disabled: link.disabled === true,
        // Only a new connection is worth waiting for. An older one with nothing to read is saved as it is.
        waiting: link.disabled !== true && (!own.length || ready.length < own.length)
          && now() - new Date(link.created_date || 0).getTime() < FIRST_READ_MS,
        accounts: ready,
      };
    });
  }

  return async function syncShareAccounts(userId, options = {}) {
    const withFence = options.withFence || (async (mutation) => mutation());
    const connection = await connectionStore.getConnection(userId, PROVIDER);
    if (!connection) throw new Error('No snaptrade provider connection');

    let links = await readConnections(connection);
    for (let tries = 1; links.some((link) => link.waiting) && tries < READY_TRIES; tries += 1) {
      await wait(READY_WAIT_MS);
      links = await readConnections(connection);
    }
    if (links.some((link) => link.waiting)) throw new Error('snaptrade is still reading a new connection');
    if (links.reduce((count, link) => count + link.accounts.length, 0) > MAX_ACCOUNTS) throw new Error('snaptrade returned too many accounts');

    const rates = await getRates();
    const holdings = [];
    const cash = [];
    let leftOut = 0;
    for (const link of links) {
      for (const account of link.accounts) {
        const mapped = mapping.mapAccount({
          account, broker: link.broker, rates,
          label: mapping.accountLabel(link.broker, account, link.accounts.length > 1),
          positions: await adapter.listPositions(connection, account.id),
          cash: await adapter.listCash(connection, account.id),
        });
        holdings.push(...mapped.holdings);
        if (mapped.cash) cash.push(mapped.cash);
        leftOut += mapped.left_out;
      }
    }
    if (holdings.length > MAX_HOLDINGS) throw new Error('snaptrade returned too many holdings');

    await withFence(() => store.replaceHoldings(userId, { holdings, cash }, { connectionId: connection.id }));
    await healthStore.mergeDetails(userId, PROVIDER, {
      brokers: links.map((link) => ({ name: link.broker, accounts: link.accounts.length, stopped: link.disabled })),
      left_out: leftOut,
    });
    return { accounts: links.reduce((count, link) => count + link.accounts.length, 0), holdings: holdings.length, left_out: leftOut };
  };
}

module.exports = { createShareAccountsSync };
