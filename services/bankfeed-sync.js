'use strict';

// Generic sync: read accounts, balances and transactions through a provider
// adapter, map them, and persist through the provider's own store, which also
// copies the balances to where net worth and the score read them. Investment
// holdings are not read.

const connections = require('../db/provider-connections');
const { safeError } = require('../lib/safe-log');

function transactionWindowStart(now = new Date(), days = 120) {
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - days);
  return start.toISOString().slice(0, 10);
}

/**
 * Where each account's stale-row cleanup may start, when the provider loads
 * history in stages: after the oldest transaction it returned. Anything older
 * may only be missing because it has not loaded yet, and deleting it would take
 * the member's categories and notes with it. Null for an account with none.
 */
function stagedWindowStart(transactions) {
  const oldest = transactions.map((row) => row.post_date).filter(Boolean).sort()[0];
  if (!oldest) return null;
  const next = new Date(`${oldest}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

function createBankfeedSync({ providerId, adapter, mapping, store, connectionStore = connections, now = () => new Date() }) {
  const activeUsers = new Set();

  // An extra beside the balances and transactions, which are already saved:
  // whatever goes wrong here must not fail the import, except when this import
  // no longer owns the job. The bank is read before the fence, which holds a lock.
  async function savePaymentPlans(userId, connection, accounts, withFence) {
    if (!adapter.getPaymentPlans) return;
    try {
      const plans = mapping.mapPaymentPlans(await adapter.getPaymentPlans(connection));
      await withFence(() => store.replacePaymentPlans(userId, plans, {
        connectionId: connection.id, accountReferences: accounts.map((account) => account.account_reference),
      }));
    } catch (error) {
      if (error.code === 'JOB_LEASE_LOST' || error.code === 'IMPORT_SUPERSEDED') throw error;
      console.error('Bank payment plans could not be saved:', providerId, safeError(error));
    }
  }

  return async function syncBankfeed(userId, options = {}) {
    const key = `${providerId}:${userId}`;
    if (activeUsers.has(key)) throw new Error(`${providerId} sync already in progress`);
    activeUsers.add(key);
    try {
      let connection = await connectionStore.getConnection(userId, providerId);
      if (!connection) throw new Error(`No ${providerId} provider connection`);

      async function refreshConnection() {
        const refreshed = await adapter.refreshTokens(connection);
        if (!await connectionStore.updateTokens(userId, providerId, refreshed, connection.id)) {
          throw new Error(`No ${providerId} provider connection`);
        }
        connection = {
          ...connection,
          access_token: refreshed.access_token,
          refresh_token: refreshed.refresh_token || connection.refresh_token,
        };
      }

      if (connection.token_expires_at && new Date(connection.token_expires_at).getTime() <= Date.now() + 60_000) {
        await refreshConnection();
      }

      const windowStart = transactionWindowStart(now(), adapter.historyDays);
      async function load() {
        const rawAccounts = await adapter.getAccounts(connection);
        const groups = [];
        for (const account of rawAccounts) {
          const accountId = account.account_id ?? account.accountId ?? account.id;
          if (accountId === undefined) continue;
          const [balance, transactions] = await Promise.all([
            adapter.getBalance(connection, accountId),
            adapter.getTransactions(connection, accountId, { from: windowStart }),
          ]);
          const mappedTransactions = transactions.map((row) => mapping.mapTransaction(row, accountId));
          groups.push({
            account: mapping.mapAccount(account, balance),
            transactions: mappedTransactions.filter(Boolean),
            // Any record that fails mapping makes this account's window incomplete,
            // so stale-row cleanup must not run for it.
            transactionsComplete: mappedTransactions.every(Boolean),
          });
        }
        // Read with the accounts, so what we say is shared matches what was read.
        banks = await adapter.listBanks?.(connection);
        return groups.filter((group) => group.account);
      }

      let banks;
      let groups;
      try {
        groups = await load();
      } catch (error) {
        if (error.status !== 401) throw error;
        await refreshConnection();
        groups = await load();
      }

      const accounts = groups.map((group) => group.account);
      const transactions = groups.flatMap((group) => group.transactions);
      const complete = groups.filter((group) => group.transactionsComplete
        && (!adapter.loadsHistoryInStages || stagedWindowStart(group.transactions)));
      const withFence = options.withFence || (async (mutation) => mutation());
      await withFence(() => store.replaceAccounts(userId, accounts, { connectionId: connection.id }));
      await options.onProgress?.('accounts', { imported: accounts.length });
      await withFence(() => store.upsertTransactions(userId, transactions, {
        connectionId: connection.id,
        windowStart,
        accountReferences: complete.map((group) => group.account.account_reference),
        ...(adapter.loadsHistoryInStages ? {
          accountWindowStarts: Object.fromEntries(complete.map((group) => [group.account.account_reference, stagedWindowStart(group.transactions)])),
        } : {}),
      }));
      await options.onProgress?.('transactions', { imported: transactions.length });
      await savePaymentPlans(userId, connection, accounts, withFence);
      return { accounts: accounts.length, transactions: transactions.length, ...(banks ? { banks } : {}) };
    } finally {
      activeUsers.delete(key);
    }
  };
}

module.exports = { transactionWindowStart, createBankfeedSync };
