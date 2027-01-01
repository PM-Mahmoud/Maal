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
  /** The member's connections, each with its investment accounts: { id, broker, slug, disabled, waiting, accounts, others }. */
  async function readConnections(connection) {
    const [links, accounts] = [await adapter.listConnections(connection), await adapter.listAccounts(connection)];
    return links.map((link) => {
      const known = brokerNamed(link.brokerage?.display_name, link.brokerage?.name);
      const all = accounts.filter((account) => account?.connection_id === link.id);
      const own = all.filter((account) => mapping.usableAccount(account, { sandbox: known?.id === 'sandbox' }));
      return {
        id: link.id,
        broker: known?.name || String(link.brokerage?.display_name || link.brokerage?.name || 'Share account').slice(0, 60),
        slug: link.brokerage?.slug || null,
        disabled: link.disabled === true,
        // Only a new connection is worth waiting for. Some brokers never say when
        // they were read, so after that we ask for the accounts whatever this says.
        waiting: link.disabled !== true && (!all.length || own.some((account) => !account.sync_status?.positions || !account.sync_status?.balances))
          && now() - new Date(link.created_date || 0).getTime() < FIRST_READ_MS,
        accounts: own,
        // Bank accounts, cards, loans, annuities and employee share plans. We read investment accounts only, and say so.
        others: all.filter((account) => account.kind !== 'investment' && !['closed', 'archived'].includes(account.status)).length,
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
    links = mapping.dropRepeats(links);
    if (links.reduce((count, link) => count + link.accounts.length, 0) > MAX_ACCOUNTS) throw new Error('snaptrade returned too many accounts');

    const rates = await getRates();
    const holdings = [];
    const cash = [];
    const unpriced = [];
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
        cash.push(mapped.cash);
        unpriced.push(...mapped.unpriced);
        leftOut += mapped.left_out;
      }
    }
    if (holdings.length > MAX_HOLDINGS) throw new Error('snaptrade returned too many holdings');

    const { kept } = await withFence(() => store.replaceHoldings(userId, { holdings, cash, unpriced }, { connectionId: connection.id }));
    leftOut += unpriced.length - kept;
    await healthStore.mergeDetails(userId, PROVIDER, {
      brokers: links.map((link) => ({ name: link.broker, slug: link.slug, accounts: link.accounts.length, stopped: link.disabled })),
      left_out: leftOut,
      other_accounts: links.reduce((count, link) => count + link.others, 0),
    });
    return { accounts: links.reduce((count, link) => count + link.accounts.length, 0), holdings: holdings.length, left_out: leftOut };
  };
}

module.exports = { createShareAccountsSync };
