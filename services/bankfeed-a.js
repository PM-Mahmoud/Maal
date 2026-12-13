'use strict';

// Bank feed A: hosted-consent session provider. Flow: server token (client
// credentials) -> end user -> auth session -> hosted consent -> redirect back.
// There is no authorization code; the end user id is the durable handle.
// All URLs come from env only.

const {
  MAX_PAGES, envString, envUrl, providerError, requestJson, buildUrl, extractList, pick,
} = require('../lib/bankfeed-shared');

const PROVIDER = 'bankfeed-a';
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

async function call(path, { method = 'GET', token, body, query, label } = {}) {
  const { baseUrl } = requireConfig();
  return requestJson({
    provider: PROVIDER,
    url: buildUrl(baseUrl, path, query),
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    label: label || path.split('?')[0],
  });
}

async function fetchServerToken() {
  const { clientId, clientSecret } = requireConfig();
  const json = await call('/v1/token', { method: 'POST', body: { client_id: clientId, client_secret: clientSecret }, label: 'token' });
  const token = pick(json, ['token', 'access_token']);
  if (!token) throw providerError(PROVIDER, 'bank feed A token response had no token');
  return String(token);
}

function withState(redirectUri, state) {
  const url = new URL(redirectUri);
  url.searchParams.set('state', state);
  return url.toString();
}

/** Creates (or reuses) the end user, opens an auth session and returns the hosted consent URL. */
async function startConsent({ redirectUri, cancelUri, email, name, state, endUserId }) {
  const token = await fetchServerToken();
  let userId = endUserId;
  if (!userId) {
    const created = await call('/v1/end-users', { method: 'POST', token, body: { email, ...(name ? { name } : {}) }, label: 'end-users' });
    userId = pick(created, ['end_user_id', 'id']);
    if (!userId) throw providerError(PROVIDER, 'bank feed A end user response had no id');
  }
  const session = await call('/v1/auth/session', {
    method: 'POST', token, label: 'auth/session',
    body: { end_user_id: userId, redirect_uri: withState(redirectUri, state), cancel_uri: cancelUri || withState(redirectUri, state) },
  });
  const url = pick(session, ['auth_url', 'url']);
  if (!url) throw providerError(PROVIDER, 'bank feed A auth session had no auth_url');
  return { url: String(url), endUserId: String(userId), sessionId: pick(session, ['session_id', 'id']) || null };
}

async function getAuthorizationUrl(args) {
  return (await startConsent(args)).url;
}

// No code step: the redirect carries no verifiable code, so the connection is
// the end user id plus a server token. TODO(sandbox): verify consent exists
// (list consents for the end user) before declaring the connection live.
async function exchangeAuthorizationCode({ endUserId }) {
  if (!endUserId) throw providerError(PROVIDER, 'bank feed A callback is missing the end user');
  const access_token = await fetchServerToken();
  return { access_token, provider_user_id: String(endUserId), scope: manifest.scopes.join(' ') };
}

async function refreshTokens(connection) {
  const endUserId = connection && typeof connection === 'object' ? connection.provider_user_id : null;
  const access_token = await fetchServerToken();
  return { access_token, ...(endUserId ? { provider_user_id: String(endUserId) } : {}) };
}

// TODO(sandbox): confirm the pagination links shape; both a next URL/cursor and
// an "after" cursor are handled.
function nextCursor(json) {
  const links = json && json.links;
  if (!links || typeof links !== 'object') return null;
  let next = links.next ?? links.after ?? links.next_cursor ?? null;
  if (next && typeof next === 'object') next = next.href || next.cursor || null;
  if (!next) return null;
  if (/^https?:\/\//.test(String(next))) {
    try { return new URL(next).searchParams.get('page[after]'); } catch (_) { return null; }
  }
  return String(next);
}

async function listAll(path, key, connection, query, label) {
  if (!connection?.access_token || !connection?.provider_user_id) {
    throw providerError(PROVIDER, 'bank feed A connection needs reauthorization');
  }
  const items = [];
  const seen = new Set();
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const json = await call(path, {
      token: connection.access_token, label,
      query: { end_user_id: connection.provider_user_id, 'page[size]': 500, ...query, ...(cursor ? { 'page[after]': cursor } : {}) },
    });
    items.push(...extractList(PROVIDER, json, [key], label));
    cursor = nextCursor(json);
    if (!cursor || seen.has(cursor)) break;
    seen.add(cursor);
  }
  return items;
}

function getAccounts(connection) {
  return listAll('/v1/banking/accounts', 'accounts', connection, {}, 'accounts');
}

function getTransactions(connection, accountId, options = {}) {
  const toRfc3339 = (value, endOfDay) => (value && /^\d{4}-\d{2}-\d{2}$/.test(String(value))
    ? `${value}T${endOfDay ? '23:59:59' : '00:00:00'}Z` : value);
  return listAll('/v1/banking/transactions', 'transactions', connection, {
    account_id: accountId,
    from: toRfc3339(options.from, false),
    to: toRfc3339(options.to, true),
  }, 'transactions');
}

async function getBalance(connection, accountId) {
  const balances = await listAll('/v1/banking/balances', 'balances', connection, { account_id: accountId }, 'balances');
  return balances.find((row) => [row.account_id, row.accountId].includes(accountId)) || balances[0] || {};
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
  isConfigured,
  startConsent,
  getAuthorizationUrl,
  exchangeAuthorizationCode,
  refreshTokens,
  getAccounts,
  getTransactions,
  getBalance,
  getDataFreshness,
};
