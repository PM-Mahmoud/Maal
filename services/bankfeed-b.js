'use strict';

// Bank feed B: OAuth 2.0 authorization-code provider with an optional scoring
// product. No public API reference was available when this was written, so the
// request paths and payload shapes below are assumptions in one place.
// TODO(sandbox): confirm token request encoding, scopes, endpoint paths,
// pagination, and the score response against the sandbox before relying on it.
// All URLs come from env only.

const {
  MAX_PAGES, envString, envUrl, providerError, requestJson, buildUrl, extractList,
} = require('../lib/bankfeed-shared');
const { mapScore } = require('../lib/bankfeed-b-mapping');

const PROVIDER = 'bankfeed-b';
const manifest = Object.freeze({
  id: PROVIDER, name: 'Bank feed B', region: 'AU',
  scopes: Object.freeze(['accounts:read', 'balances:read', 'transactions:read']),
  capabilities: Object.freeze(['accounts', 'balances', 'transactions', 'score']),
});

// Isolated so the real paths are a one-place change.
const PATHS = Object.freeze({
  accounts: '/accounts',
  balance: (id) => `/accounts/${encodeURIComponent(id)}/balance`,
  transactions: (id) => `/accounts/${encodeURIComponent(id)}/transactions`,
  score: '/score',
});

function config() {
  return {
    baseUrl: envUrl('BANKFEED_B_BASE_URL'),
    authUrl: envUrl('BANKFEED_B_AUTH_URL'),
    tokenUrl: envUrl('BANKFEED_B_TOKEN_URL'),
    clientId: envString('BANKFEED_B_CLIENT_ID'),
    clientSecret: envString('BANKFEED_B_CLIENT_SECRET'),
    scope: envString('BANKFEED_B_SCOPE'),
  };
}

function isConfigured() {
  const c = config();
  return !!(c.baseUrl && c.authUrl && c.tokenUrl && c.clientId && c.clientSecret);
}

function requireConfig() {
  if (!isConfigured()) throw providerError(PROVIDER, 'Bank feed B is not configured');
  return config();
}

function getAuthorizationUrl({ redirectUri, state }) {
  const { authUrl, clientId, scope } = requireConfig();
  const url = new URL(authUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('scope', scope || manifest.scopes.join(' '));
  return url.toString();
}

async function tokenRequest(params, label) {
  const { tokenUrl, clientId, clientSecret } = requireConfig();
  const json = await requestJson({
    provider: PROVIDER, url: tokenUrl, method: 'POST', label,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, client_id: clientId, client_secret: clientSecret }).toString(),
  });
  if (!json || !json.access_token) throw providerError(PROVIDER, `bank feed B ${label} response had no access_token`);
  return json;
}

async function exchangeAuthorizationCode({ code, redirectUri }) {
  return tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }, 'token exchange');
}

async function refreshTokens(connectionOrToken) {
  const refreshToken = typeof connectionOrToken === 'string' ? connectionOrToken : connectionOrToken?.refresh_token;
  if (!refreshToken) throw providerError(PROVIDER, 'bank feed B connection needs reauthorization');
  return tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }, 'token refresh');
}

async function call(path, connection, query, label) {
  const { baseUrl } = requireConfig();
  if (!connection?.access_token) throw providerError(PROVIDER, 'bank feed B connection needs reauthorization');
  return requestJson({
    provider: PROVIDER, url: buildUrl(baseUrl, path, query), label,
    headers: { Authorization: `Bearer ${connection.access_token}` },
  });
}

// Follows a CDR-style links.next URL (same host only) or a numeric page counter.
function nextPage(json, baseUrl) {
  const next = json && json.links && json.links.next;
  if (!next || typeof next !== 'string') return null;
  try {
    const url = new URL(next, baseUrl);
    if (url.origin !== new URL(baseUrl).origin) return null;
    return `${url.pathname}${url.search}`;
  } catch (_) {
    return null;
  }
}

async function listAll(path, key, connection, query, label) {
  const { baseUrl } = requireConfig();
  const items = [];
  const seen = new Set();
  let target = { path, query };
  for (let page = 0; page < MAX_PAGES && target; page++) {
    const json = target.raw
      ? await requestJson({
        provider: PROVIDER, url: `${new URL(baseUrl).origin}${target.raw}`, label,
        headers: { Authorization: `Bearer ${connection.access_token}` },
      })
      : await call(target.path, connection, target.query, label);
    items.push(...extractList(PROVIDER, json, [key], label));
    const next = nextPage(json, baseUrl);
    target = next && !seen.has(next) ? { raw: next } : null;
    if (next) seen.add(next);
  }
  return items;
}

function getAccounts(connection) {
  return listAll(PATHS.accounts, 'accounts', connection, { 'page-size': 250 }, 'accounts');
}

function getTransactions(connection, accountId, options = {}) {
  return listAll(PATHS.transactions(accountId), 'transactions', connection, {
    'oldest-time': options.from, 'newest-time': options.to, 'page-size': 250,
  }, 'transactions');
}

async function getBalance(connection, accountId) {
  const json = await call(PATHS.balance(accountId), connection, undefined, 'balance');
  const data = json && json.data && typeof json.data === 'object' ? json.data : json;
  return data.balance && typeof data.balance === 'object' ? data.balance : data;
}

/** Scoring product (adapter-level only). */
async function getScore(connection) {
  return mapScore(await call(PATHS.score, connection, undefined, 'score'));
}

module.exports = {
  manifest,
  isConfigured,
  getAuthorizationUrl,
  exchangeAuthorizationCode,
  refreshTokens,
  getAccounts,
  getTransactions,
  getBalance,
  getScore,
};
