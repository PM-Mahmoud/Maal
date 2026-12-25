'use strict';

// Bank feed A: hosted-consent session provider. Flow: server token (client
// credentials) -> end user -> auth session -> hosted consent -> redirect back.
// There is no authorization code; the end user id is the durable handle, and a
// member can hold several consents (one per bank) under it.
// All URLs come from env only.

const crypto = require('crypto');

const {
  MAX_PAGES, envString, envUrl, providerError, requestJson, buildUrl, extractList, pick,
} = require('../lib/bankfeed-shared');
const { safeError } = require('../lib/safe-log');

const PROVIDER = 'bankfeed-a';
const API_VERSION = 'v3';
// Server tokens last 15 minutes when the response gives no lifetime.
const TOKEN_TTL_SECONDS = 15 * 60;
const HISTORY_DAYS = 365;
// The first request for one account's transactions after new data arrives took
// up to 81 s in the sandbox (25 Dec 2026). Only the background import waits this long.
const SLOW_READ_TIMEOUT_MS = 120_000;
// New bank data is ready to import after these events.
const SYNC_EVENTS = new Set([
  'banking.transactions.recent.sync.completed',
  'banking.transactions.sync.completed',
  'banking.accounts.sync.completed',
  'banking.balances.sync.completed',
  'banking.directdebits.sync.completed',
  'banking.scheduledpayments.sync.completed',
  'consent.updated',
]);
const manifest = Object.freeze({
  id: PROVIDER, name: 'Bank feed A', region: 'AU',
  scopes: Object.freeze(['accounts:read', 'balances:read', 'transactions:read']),
  capabilities: Object.freeze(['accounts', 'balances', 'transactions']),
});

function config() {
  return {
    baseUrl: envUrl('BANKFEED_A_BASE_URL'),
    clientId: envString('BANKFEED_A_CLIENT_ID'),
    clientSecret: envString('BANKFEED_A_CLIENT_SECRET'),
  };
}

function isConfigured() {
  const { baseUrl, clientId, clientSecret } = config();
  return !!(baseUrl && clientId && clientSecret);
}

function requireConfig() {
  const value = config();
  if (!value.baseUrl || !value.clientId || !value.clientSecret) {
    throw providerError(PROVIDER, 'Bank feed A is not configured');
  }
  return value;
}

async function call(path, { method = 'GET', token, body, query, label, timeoutMs } = {}) {
  const { baseUrl } = requireConfig();
  return requestJson({
    provider: PROVIDER,
    url: buildUrl(baseUrl, path, query),
    method,
    headers: {
      'X-Fiskil-Version': API_VERSION,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    label: label || path.split('?')[0],
    timeoutMs,
  });
}

async function fetchToken() {
  const { clientId, clientSecret } = requireConfig();
  let json;
  try {
    json = await call('/v1/token', { method: 'POST', body: { client_id: clientId, client_secret: clientSecret }, label: 'token' });
  } catch (error) {
    // Our own keys were refused. Drop the 401, which would read as the member
    // having to reconnect.
    if (error.status === 401) throw providerError(PROVIDER, 'bank feed A refused our client credentials');
    throw error;
  }
  const token = pick(json, ['token', 'access_token']);
  if (!token) throw providerError(PROVIDER, 'bank feed A token response had no token');
  const lifetime = Number(json.expires_in);
  return { token: String(token), expiresIn: lifetime > 0 ? lifetime : TOKEN_TTL_SECONDS };
}

async function fetchServerToken() {
  return (await fetchToken()).token;
}

function withState(redirectUri, state) {
  const url = new URL(redirectUri);
  url.searchParams.set('state', state);
  return url.toString();
}

async function createEndUser(token, { email, name }) {
  const created = await call('/v1/end-users', { method: 'POST', token, body: { email, ...(name ? { name } : {}) }, label: 'end-users' });
  const id = pick(created, ['end_user_id', 'id']);
  if (!id) throw providerError(PROVIDER, 'bank feed A end user response had no id');
  return String(id);
}

// The provider keys end users by email, so a member who disconnected and comes
// back already has one. An email can also have belonged to another member
// before, so the end user is only taken over when no other member is connected
// to it, and consents left on it are withdrawn first.
async function reuseEndUser(token, { email, isLinkedToAnotherMember }) {
  const json = await call('/v1/end-users', { token, query: { email }, label: 'end-users' });
  const wanted = String(email).toLowerCase();
  const found = extractList(PROVIDER, json, ['end_users'], 'end-users')
    .find((row) => String(row.email || '').toLowerCase() === wanted);
  const id = pick(found, ['end_user_id', 'id']);
  if (!id) throw providerError(PROVIDER, 'bank feed A could not find the existing end user');
  if (!isLinkedToAnotherMember || await isLinkedToAnotherMember(String(id))) {
    throw providerError(PROVIDER, 'bank feed A end user is linked to another member');
  }
  await revokeActiveConsents(token, id);
  return String(id);
}

/**
 * Creates (or reuses) the end user, opens an auth session and returns the hosted
 * consent URL. `renewBank` is the name of a bank already being shared: its
 * permission is extended. Without the arrangement id the provider would open a
 * second, unrelated one, and the bank's accounts could come through twice.
 */
async function startConsent({ redirectUri, cancelUri, email, name, state, endUserId, isLinkedToAnotherMember, renewBank }) {
  const token = await fetchServerToken();
  let userId = endUserId;
  // Adding a bank: remember what is already shared, so the callback can tell
  // the new consent from the old ones.
  const active = userId ? await listActiveConsents(token, userId) : [];
  const knownConsents = active.map(consentKey);
  const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const renewing = renewBank
    ? active.filter((consent) => consent.arrangement_id && sameName(consent.institution_name, renewBank))
      .sort((a, b) => String(a.expires_at || '').localeCompare(String(b.expires_at || '')))[0]
    : null;
  if (!userId) {
    try {
      userId = await createEndUser(token, { email, name });
    } catch (error) {
      if (error.code !== 'end_user_already_exists') throw error;
      userId = await reuseEndUser(token, { email, isLinkedToAnotherMember });
    }
  }
  const session = await call('/v1/auth/session', {
    method: 'POST', token, label: 'auth/session',
    body: {
      end_user_id: userId, redirect_uri: withState(redirectUri, state), cancel_uri: cancelUri || withState(redirectUri, state),
      ...(renewing ? { arrangement_id: renewing.arrangement_id } : {}),
      ...(renewing?.institution_id ? { institution_id: String(renewing.institution_id) } : {}),
    },
  });
  const url = pick(session, ['auth_url', 'url']);
  if (!url) throw providerError(PROVIDER, 'bank feed A auth session had no auth_url');
  return { url: String(url), endUserId: String(userId), sessionId: pick(session, ['session_id', 'id']) || null, knownConsents };
}

async function getAuthorizationUrl(args) {
  return (await startConsent(args)).url;
}

// Changes when the member consents again, also under the same arrangement.
function consentKey(consent) {
  return `${consent.arrangement_id}:${consent.last_consent || ''}:${consent.expires_at || ''}`;
}

async function listActiveConsents(token, endUserId) {
  let consents;
  try {
    consents = await listPages('/v1/consent', 'consents', { token, query: { end_user_id: endUserId, active: true }, label: 'consent' });
  } catch (error) {
    if (error.status === 404) return []; // the provider no longer knows this end user
    throw error;
  }
  // Check again here: a filter the provider ignored must not make an ended consent look live.
  return consents.filter((consent) => consent && consent.active === true
    && String(consent.end_user_id) === String(endUserId));
}

async function revokeActiveConsents(token, endUserId) {
  const consents = await listActiveConsents(token, endUserId);
  for (const consent of consents) {
    if (!consent.arrangement_id) throw providerError(PROVIDER, 'bank feed A consent has no arrangement id');
    try {
      await call(`/v1/consent/${encodeURIComponent(consent.arrangement_id)}`, { method: 'DELETE', token, label: 'consent' });
    } catch (error) {
      if (error.status !== 404) throw error; // already gone
    }
  }
  return consents.length;
}

/** Withdraws every active consent for the connection at the provider. Returns how many. */
async function revokeConsent(connection) {
  if (!connection?.provider_user_id) return 0;
  return revokeActiveConsents(await fetchServerToken(), connection.provider_user_id);
}

/** Deletes the provider's record of the member, which holds their email and name. */
async function deleteEndUser(connection) {
  const token = await fetchServerToken();
  try {
    await call(`/v1/end-users/${encodeURIComponent(connection.provider_user_id)}`, { method: 'DELETE', token, label: 'end-users' });
  } catch (error) {
    if (error.status !== 404) throw error; // already gone
  }
}

/** Each bank the member is sharing and when that permission ends, one entry per consent. */
async function listBanks(connection) {
  return (await listActiveConsents(connection.access_token, connection.provider_user_id))
    .map((consent) => ({ name: consent.institution_name, expires_at: consent.expires_at || null }));
}

async function hasActiveConsent(connection) {
  if (!connection?.provider_user_id) return false;
  return (await listActiveConsents(await fetchServerToken(), connection.provider_user_id)).length > 0;
}

// No code step: the redirect carries nothing we can verify, so ask the provider
// for an active consent before calling the bank connected. It can lag the
// redirect by a moment, hence the short retries.
async function exchangeAuthorizationCode({ endUserId, knownConsents = [], retryDelaysMs = [1000, 2000] }) {
  if (!endUserId) throw providerError(PROVIDER, 'bank feed A callback is missing the end user');
  const { token, expiresIn } = await fetchToken();
  for (const delay of [...retryDelaysMs, null]) {
    if ((await listActiveConsents(token, endUserId)).some((consent) => !knownConsents.includes(consentKey(consent)))) {
      return { access_token: token, expires_in: expiresIn, provider_user_id: String(endUserId), scope: manifest.scopes.join(' ') };
    }
    if (delay !== null) await new Promise((resolve) => setTimeout(resolve, delay));
  }
  const error = providerError(PROVIDER, 'bank feed A has no new active consent');
  error.code = 'no_active_consent';
  throw error;
}

async function refreshTokens(connection) {
  const endUserId = connection && typeof connection === 'object' ? connection.provider_user_id : null;
  const { token, expiresIn } = await fetchToken();
  return { access_token: token, expires_in: expiresIn, ...(endUserId ? { provider_user_id: String(endUserId) } : {}) };
}

// The provider's docs show `links.next` as a path ("/v1/consent?...&page[after]=x").
// A full URL and a bare cursor are handled too.
function nextCursor(json) {
  const links = json && json.links;
  if (!links || typeof links !== 'object') return null;
  let next = links.next ?? links.after ?? links.next_cursor ?? null;
  if (next && typeof next === 'object') next = next.href || next.cursor || null;
  if (!next) return null;
  if (/^(https?:\/\/|\/|\?)/.test(String(next))) {
    try { return new URL(next, 'https://provider.invalid').searchParams.get('page[after]'); } catch (_) { return null; }
  }
  return String(next);
}

async function listPages(path, key, { token, query, label, timeoutMs }) {
  const items = [];
  const seen = new Set();
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const json = await call(path, {
      token, label, timeoutMs,
      query: { 'page[size]': 500, ...query, ...(cursor ? { 'page[after]': cursor } : {}) },
    });
    items.push(...extractList(PROVIDER, json, [key], label));
    cursor = nextCursor(json);
    if (!cursor || seen.has(cursor)) return items;
    seen.add(cursor);
  }
  // A cut-off list would look like deleted transactions to the import.
  throw providerError(PROVIDER, `bank feed A returned too many pages on ${label}`);
}

function listAll(path, key, connection, query, label, timeoutMs) {
  if (!connection?.access_token || !connection?.provider_user_id) {
    return Promise.reject(providerError(PROVIDER, 'bank feed A connection needs reauthorization'));
  }
  return listPages(path, key, {
    token: connection.access_token, label, timeoutMs,
    query: { end_user_id: connection.provider_user_id, ...query },
  });
}

/**
 * Accounts the member is sharing now, each with its bank's name. Accounts only
 * carry an institution id: the name is on the consent. An account outside every
 * active consent is dropped, because the member no longer shares it, and so is
 * a closed one, which has no balance to read.
 */
async function getAccounts(connection) {
  const accounts = await listAll('/v1/banking/accounts', 'accounts', connection, {}, 'accounts');
  const consents = await listActiveConsents(connection.access_token, connection.provider_user_id);
  if (!consents.length) throw providerError(PROVIDER, 'bank feed A consent has ended and needs reauthorization');
  const shared = accounts.flatMap((account) => {
    const consent = consents.find((row) => (row.account_ids || []).includes(account.account_id));
    return consent ? [{ ...account, institution_name: consent.institution_name }] : [];
  });
  // A live consent always covers an account. An empty list means the provider is
  // still loading, and importing it would remove the member's stored accounts.
  if (!shared.length) throw providerError(PROVIDER, 'bank feed A accounts are not ready yet');
  return shared.filter((account) => account.open_status !== 'CLOSED');
}

function getTransactions(connection, accountId, options = {}) {
  return readTransactions(connection, options, { account_id: accountId });
}

/** Every shared account's transactions at once. In the sandbox this answered
 * quickly when asking account by account was slow. */
function getAllTransactions(connection, options = {}) {
  return readTransactions(connection, options);
}

function readTransactions(connection, options, filter) {
  // Dates are Sydney days and the provider filters on UTC times. Start at the
  // earliest Sydney midnight (UTC+11): starting at midnight UTC would miss that
  // morning's transactions, and the import would then delete them as stale.
  const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
  const from = isDay(options.from) ? new Date(`${options.from}T00:00:00+11:00`).toISOString() : options.from;
  const to = isDay(options.to) ? `${options.to}T23:59:59Z` : options.to;
  return listAll('/v1/banking/transactions', 'transactions', connection, {
    ...filter,
    from,
    to,
  }, 'transactions', SLOW_READ_TIMEOUT_MS);
}

async function getBalance(connection, accountId) {
  const balances = await listAll('/v1/banking/balances', 'balances', connection, { account_id: accountId }, 'balances');
  const balance = balances.find((row) => row.account_id === accountId);
  // Without this the account would be saved with a balance of $0.
  if (!balance) throw providerError(PROVIDER, 'bank feed A balance is not ready yet');
  return balance;
}

/**
 * What is set up to leave the member's accounts: { scheduled, direct_debit },
 * each a list, or null when it couldn't be read this time. A member may not have
 * agreed to share these, which reads as an empty list.
 */
async function getPaymentPlans(connection) {
  const read = async (path, key, label) => {
    try {
      return await listAll(path, key, connection, {}, label);
    } catch (error) {
      if (error.status === 403) return [];
      console.error('Bank payment plans could not be read:', label, safeError(error));
      return null;
    }
  };
  const [scheduled, directDebit] = await Promise.all([
    read('/v1/banking/payments/scheduled', 'scheduled_payments', 'payments/scheduled'),
    read('/v1/banking/accounts/direct-debits', 'direct_debits', 'accounts/direct-debits'),
  ]);
  return { scheduled, direct_debit: directDebit };
}

/**
 * Asks the provider to fetch new transactions from the member's banks. The
 * result arrives later as a webhook. False when the provider's refresh limit
 * (one a day per member by default) is already used.
 */
async function requestRefresh(connection) {
  const token = await fetchServerToken();
  try {
    await call('/v1/banking/transactions/refresh', { method: 'POST', token, body: { end_user_id: connection.provider_user_id }, label: 'transactions/refresh' });
    return true;
  } catch (error) {
    if (error.status === 429) return false;
    throw error;
  }
}

function webhookSecret() {
  return Buffer.from(envString('BANKFEED_A_WEBHOOK_SECRET'), 'base64');
}

function webhookConfigured() {
  return webhookSecret().length >= 16;
}

/** HMAC-SHA256 over the raw body, compared in constant time. */
function verifyWebhook(rawBody, signature) {
  if (!webhookConfigured() || !Buffer.isBuffer(rawBody) || typeof signature !== 'string') return false;
  const expected = crypto.createHmac('sha256', webhookSecret()).update(rawBody).digest();
  const received = Buffer.from(signature, 'base64');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

/** A verified webhook body as { id, endUserId, action: 'sync' | 'consent_ended' | 'ignore' }, or null when malformed. */
function parseWebhook(rawBody) {
  let body;
  try { body = JSON.parse(rawBody.toString('utf8')); } catch (_) { return null; }
  const id = body?.message_id;
  const event = body?.data?.event;
  const endUserId = body?.data?.end_user_id;
  if (typeof id !== 'string' || !id || id.length > 200 || typeof event !== 'string') return null;
  const action = event === 'consent.revoked' ? 'consent_ended' : (SYNC_EVENTS.has(event) ? 'sync' : 'ignore');
  if (action !== 'ignore' && (typeof endUserId !== 'string' || !endUserId || endUserId.length > 200)) return null;
  return { id, endUserId, action };
}

// TODO(sandbox): confirm the freshness entry fields.
async function getDataFreshness(connection, accountId) {
  const json = await call('/v1/data-freshness', {
    token: connection.access_token, label: 'data-freshness',
    query: { end_user_id: connection.provider_user_id, account_id: accountId },
  });
  return extractList(PROVIDER, json, ['data'], 'data-freshness');
}

module.exports = {
  manifest,
  callbackRequiresCode: false,
  historyDays: HISTORY_DAYS,
  // The first pull after consent held 6 months; the rest came minutes later.
  loadsHistoryInStages: true,
  webhookSignatureHeader: 'x-fiskil-signature',
  isConfigured,
  startConsent,
  getAuthorizationUrl,
  exchangeAuthorizationCode,
  refreshTokens,
  getAccounts,
  getTransactions,
  getAllTransactions,
  getBalance,
  getPaymentPlans,
  getDataFreshness,
  revokeConsent,
  deleteEndUser,
  listBanks,
  hasActiveConsent,
  requestRefresh,
  webhookConfigured,
  verifyWebhook,
  parseWebhook,
};
