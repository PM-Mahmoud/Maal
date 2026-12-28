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

  /** Raw transactions by account id, in one request where the provider allows it. */
  async function readTransactions(connection, shared, from) {
    if (!adapter.getAllTransactions) {
      const lists = new Map();
      for (const { accountId } of shared) lists.set(accountId, await adapter.getTransactions(connection, accountId, { from }));
      return lists;
    }
    return Map.groupBy(await adapter.getAllTransactions(connection, { from }), (row) => row?.account_id || undefined);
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

      // A token can end early. Get a new one and ask again, once.
      let renewed = false;
      async function read(request) {
        try {
          return await request();
        } catch (error) {
          if (error.status !== 401 || renewed) throw error;
          renewed = true;
          await refreshConnection();
          return request();
        }
      }
      const withFence = options.withFence || (async (mutation) => mutation());

      // Accounts and balances answer quickly, so save them before asking for
      // transactions, which can take minutes on a new connection.
      const { shared, banks } = await read(async () => {
        const rows = [];
        for (const account of await adapter.getAccounts(connection)) {
          const accountId = account.account_id ?? account.accountId ?? account.id;
          if (accountId === undefined) continue;
          const mapped = mapping.mapAccount(account, await adapter.getBalance(connection, accountId));
          if (mapped) rows.push({ accountId, account: mapped });
        }
        // Read with the accounts, so what we say is shared matches what was read.
        return { shared: rows, banks: await adapter.listBanks?.(connection) };
      });
      const accounts = shared.map((row) => row.account);
      await withFence(() => store.replaceAccounts(userId, accounts, { connectionId: connection.id }));
      await options.onProgress?.('accounts', { imported: accounts.length });

      const windowStart = transactionWindowStart(now(), adapter.historyDays);
      const rowsByAccount = await read(() => readTransactions(connection, shared, windowStart));
      const groups = shared.map(({ accountId, account }) => {
        const mapped = (rowsByAccount.get(accountId) || []).map((row) => mapping.mapTransaction(row, accountId));
        return {
          account,
          transactions: mapped.filter(Boolean),
          // Any record that fails mapping makes this account's window incomplete, and
          // one with no account makes them all so. Then stale rows must not be cleaned up.
          transactionsComplete: mapped.every(Boolean) && !rowsByAccount.has(undefined),
        };
      });
      const transactions = groups.flatMap((group) => group.transactions);
      const complete = groups.filter((group) => group.transactionsComplete
        && (!adapter.loadsHistoryInStages || stagedWindowStart(group.transactions)));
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
