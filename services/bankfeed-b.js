'use strict';

// Bank feed B: TaleFin. There are no member tokens. We make up a reference, send
// the member to the provider's page with it, and hear back by webhook: first the
// bank login they shared (its number refreshes it later), then that its report
// is ready. How the pieces fit is in docs/architecture.md.
//
// Not run against the provider's sandbox yet: see the TODO(sandbox) notes.

const crypto = require('crypto');
const client = require('../lib/bankfeed-b-client');
const { envString, providerError, extractList, toSydneyDate } = require('../lib/bankfeed-shared');
const { reportAccounts, accountTransactions } = require('../lib/bankfeed-b-mapping');
const score = require('./bankfeed-b-score');

const { PROVIDER } = client;
const HISTORY_DAYS = 365;
// The plan with the score includes 15 refreshes a month per member, so one bank
// is refreshed every second day. More banks share the same 15.
const REFRESHES_PER_MONTH = 15;
const REPORT_TIMEOUT_MS = 60_000; // reports are several megabytes
const REFERENCE = /^([0-9a-f]{32})-[0-9a-f]{16}$/;

const manifest = Object.freeze({
  id: PROVIDER, name: 'Bank feed B', region: 'AU',
  scopes: Object.freeze(['accounts:read', 'balances:read', 'transactions:read']),
  capabilities: Object.freeze(['accounts', 'balances', 'transactions', 'score']),
});

const defaults = () => ({ store: require('../db/bankfeed-b'), connections: require('../db/provider-connections') });

function createAdapter(dependencies = {}) {
  const store = () => dependencies.store || defaults().store;
  const connections = () => dependencies.connections || defaults().connections;
  const scoreReport = dependencies.scoreReport || score.scoreReport;
  // What the provider calls each account, for the import that read it.
  const accountsRead = new WeakMap();

  const newReference = (memberKey) => `${memberKey}-${crypto.randomBytes(8).toString('hex')}`;

  async function userOf(connection) {
    if (connection?.user_id) return Number(connection.user_id);
    const id = connection?.provider_user_id;
    return id ? connections().findUserIdByProviderUser(PROVIDER, id) : null;
  }

  async function liveConsents(connection) {
    const userId = await userOf(connection);
    return userId ? store().listLiveConsents(userId) : [];
  }

  /**
   * The member's page at the provider. `endUserId` is our own random key for
   * them, the first half of every reference. The member types their name and
   * email there, so neither goes in the address.
   */
  async function startConsent({ redirectUri, state, endUserId }) {
    const { baseUrl, vendorLabel } = client.requireConfig();
    const memberKey = endUserId || crypto.randomBytes(16).toString('hex');
    const knownConsents = endUserId ? (await liveConsents({ provider_user_id: endUserId })).map((row) => row.seed_id) : [];
    const back = new URL(redirectUri);
    back.searchParams.set('state', state);
    const url = new URL(`${baseUrl}/i/${vendorLabel}/${newReference(memberKey)}`);
    url.searchParams.set('collect', 'analysis');
    // Without this the member may be asked for their bank username and password.
    url.searchParams.set('use_cdr', 'true');
    // TODO(sandbox): confirm the page returns here, and that the reference can be this long.
    url.searchParams.set('success_url', back.toString());
    return { url: url.toString(), endUserId: memberKey, knownConsents };
  }

  async function getAuthorizationUrl(args) {
    return (await startConsent(args)).url;
  }

  // The redirect proves nothing. The bank counts as connected once the webhook
  // has told us about a login, which can lag the redirect by a moment.
  async function exchangeAuthorizationCode({ endUserId, knownConsents = [], retryDelaysMs = [1000, 2000, 3000] }) {
    if (!endUserId) throw providerError(PROVIDER, 'bank feed B callback is missing the member');
    for (const delay of [...retryDelaysMs, null]) {
      const live = await liveConsents({ provider_user_id: endUserId });
      if (live.some((row) => !knownConsents.includes(row.seed_id))) {
        return { ...tokens(), provider_user_id: String(endUserId), scope: manifest.scopes.join(' ') };
      }
      if (delay !== null) await new Promise((resolve) => setTimeout(resolve, delay));
    }
    const error = providerError(PROVIDER, 'bank feed B has no new bank login');
    error.code = 'no_active_consent';
    throw error;
  }

  // Requests are signed with our own key, so there is nothing to refresh. The
  // connection table needs a value.
  const tokens = () => ({ access_token: 'signed-requests' });

  /** Every account in the newest report of each bank. A bank linked twice counts once, from the newer login. */
  async function getAccounts(connection) {
    const userId = await userOf(connection);
    const memberKey = connection?.provider_user_id;
    if (!userId || !memberKey || !(await store().listLiveConsents(userId)).length) {
      throw providerError(PROVIDER, 'bank feed B sharing has ended and needs reauthorization');
    }
    const found = new Map();
    for (const ready of await store().listReadyReports(userId)) {
      const report = await client.call(`/api/v1/applications/${encodeURIComponent(ready.application_id)}/report`, {
        label: 'report', timeoutMs: REPORT_TIMEOUT_MS,
      });
      // The number came by webhook. Only read a report made for this member.
      if (report?.vendor_specific_id !== ready.reference) throw providerError(PROVIDER, 'bank feed B report is not the one we asked for');
      const accounts = reportAccounts(report, { memberKey, bankName: ready.bank_name });
      // The import removes stored accounts it isn't given, so one empty report would delete that bank's.
      if (!accounts.length) throw providerError(PROVIDER, 'bank feed B accounts are not ready yet');
      for (const account of accounts) {
        if (!found.has(account.account_id)) found.set(account.account_id, account);
      }
    }
    if (!found.size) throw providerError(PROVIDER, 'bank feed B accounts are not ready yet');
    accountsRead.set(connection, found);
    return [...found.values()];
  }

  function accountRead(connection, accountId) {
    const account = accountsRead.get(connection)?.get(accountId);
    if (!account) throw providerError(PROVIDER, 'bank feed B account was not read first');
    return account;
  }

  async function getBalance(connection, accountId) {
    return accountRead(connection, accountId).balance;
  }

  async function getTransactions(connection, accountId, { from, to } = {}) {
    const { provider_account_id: id } = accountRead(connection, accountId);
    const json = await client.call(`/api/v1/accounts/${encodeURIComponent(id)}/transactioninfos`, {
      label: 'transactions', timeoutMs: REPORT_TIMEOUT_MS,
      query: { transactionFromDate: from, transactionToDate: to || toSydneyDate(new Date().toISOString()) },
    });
    // No paging is documented. A cut-off list would look like deleted transactions.
    if (json?.next || json?.links?.next) throw providerError(PROVIDER, 'bank feed B returned more than one page of transactions');
    const items = extractList(PROVIDER, json, ['results', 'transactioninfos', 'transactions', 'data'], 'transactions');
    return accountTransactions(items, { memberKey: connection.provider_user_id, accountId });
  }

  async function listBanks(connection) {
    return (await liveConsents(connection)).map((row) => ({
      name: row.bank_name, expires_at: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    }));
  }

  async function hasActiveConsent(connection) {
    return (await liveConsents(connection)).length > 0;
  }

  /**
   * Stops us reading and refreshing the member's banks and drops their scores.
   * It does NOT withdraw the permission at the provider, whose docs give no way
   * to do that (see withdrawsAtProvider).
   */
  async function revokeConsent(connection) {
    const userId = await userOf(connection);
    if (!userId) return 0;
    const ended = await store().endConsents(userId);
    await store().deleteScores(userId);
    return ended;
  }

  /** Asks for new data for each bank that is due. It arrives later by webhook. */
  async function requestRefresh(connection) {
    const { vendorLabel } = client.requireConfig();
    const userId = await userOf(connection);
    const banks = await liveConsents(connection);
    // Eight hours short of the even share, because the sweep asks about every 21
    // hours: 42 has to count as two days. The monthly number still caps it.
    const gapHours = Math.ceil((30 * 24 * banks.length) / REFRESHES_PER_MONTH) - 8;
    let asked = 0;
    let failure = null;
    for (const bank of banks) {
      const reference = newReference(connection.provider_user_id);
      if (!await store().reserveRefresh(userId, { seedId: bank.seed_id, reference, limit: REFRESHES_PER_MONTH, gapHours })) continue;
      try {
        await client.call(`/api/v1/${vendorLabel}/${reference}/openbanking/refresh`, {
          method: 'POST', label: 'refresh',
          body: { consent_id: Number(bank.seed_id), transactions: true, analysis: true, analyse_now: true },
        });
        asked += 1;
      } catch (error) {
        // Refused, so it wasn't used. After a timeout or a server error it may have been.
        if (error.refused) await store().cancelRefresh(userId, reference);
        failure = error;
      }
    }
    if (failure && !asked) throw failure;
    return asked > 0;
  }

  function webhookKey() {
    return envString('BANKFEED_B_WEBHOOK_KEY');
  }

  function webhookConfigured() {
    return webhookKey().length >= 32;
  }

  /**
   * The provider documents no signature, so the address we register carries a
   * secret `key`. It matters: a forged login number would make us fetch someone
   * else's bank data.
   */
  function verifyWebhook(rawBody, _signature, key) {
    if (!webhookConfigured() || !Buffer.isBuffer(rawBody) || typeof key !== 'string' || key.length > 500) return false;
    const digest = (value) => crypto.createHash('sha256').update(value).digest();
    return crypto.timingSafeEqual(digest(key), digest(webhookKey()));
  }

  /** The two events we use. recordWebhook says if there is something to import. Null is malformed. */
  function parseWebhook(rawBody) {
    let body;
    try { body = JSON.parse(rawBody.toString('utf8')); } catch (_) { return null; }
    if (!body || typeof body.event !== 'string') return null;
    if (!['crawler.seed_created', 'application.report_ready'].includes(body.event)) return { action: 'ignore' };
    const { payload } = body;
    const reference = payload?.vendor_specific_id;
    const number = String(payload?.id ?? '');
    const memberKey = typeof reference === 'string' ? REFERENCE.exec(reference)?.[1] : null;
    if (!memberKey) return { action: 'ignore' }; // not one of ours
    if (body.event === 'application.report_ready') {
      if (!/^\d{1,15}$/.test(number)) return null;
      return { id: `report:${number}`, endUserId: memberKey, action: 'sync', reference, applicationId: number };
    }
    if (payload.connection !== 'cdr') {
      // The member got the username and password route, which we never use. Its report is never read.
      console.warn('[bank-feeds] bankfeed-b: ignored a bank login that was not open banking');
      return { action: 'ignore' };
    }
    if (!/^\d{1,15}$/.test(number)) return null;
    const expires = new Date(payload.seed_expiry || NaN);
    if (Number.isNaN(expires.getTime())) return null;
    return {
      id: `login:${number}`, endUserId: memberKey, action: 'sync', reference,
      seedId: number, bankName: String(payload.bank_name || 'Bank').slice(0, 200), expiresAt: expires.toISOString(),
    };
  }

  /**
   * Saves what an event said. True once this reference has both its login and
   * its report, whichever came last, and is the newest one: time to import.
   */
  async function recordWebhook(event, userId) {
    if (event.seedId) await store().saveConsent(userId, event);
    else await store().saveReport(userId, event);
    // Not awaited: it can take several seconds and the provider is waiting.
    scoreReport(userId, event.reference);
    return (await store().listReadyReports(userId)).some((row) => row.reference === event.reference);
  }

  return {
    manifest,
    callbackRequiresCode: false,
    historyDays: HISTORY_DAYS,
    // Nothing says how far back a refresh goes, so never delete rows older than it returned.
    loadsHistoryInStages: true,
    // Members aren't offered this provider while it is false (routes/bank-feeds.js).
    withdrawsAtProvider: false,
    webhookSignatureHeader: 'x-unused', // the route reads one; the key is in the address
    isConfigured: client.isConfigured,
    startConsent, getAuthorizationUrl, exchangeAuthorizationCode,
    refreshTokens: async () => tokens(),
    getAccounts, getTransactions, getBalance,
    listBanks, hasActiveConsent, revokeConsent, requestRefresh,
    webhookConfigured, verifyWebhook, parseWebhook, recordWebhook,
  };
}

module.exports = createAdapter();
module.exports.createAdapter = createAdapter;
