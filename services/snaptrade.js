'use strict';

// SnapTrade client: read-only access to a member's share trading accounts.
// Every request is signed with our consumer key. Members sign in to their
// broker on SnapTrade's page, so no broker login ever reaches HelloMaal.
//
// `connection` below is a provider_connections row: provider_user_id is the
// random id SnapTrade knows the member by, access_token the secret it gave us
// for them.

const crypto = require('crypto');
const { envString, providerError, DEFAULT_TIMEOUT_MS } = require('../lib/bankfeed-shared');

const PROVIDER = 'snaptrade';
const BASE_URL = 'https://api.snaptrade.com';
const BROKERAGES_TTL_MS = 60 * 60 * 1000;
const BROKERAGES_RETRY_MS = 60 * 1000;

const isConfigured = () => !!(envString('SNAPTRADE_CLIENT_ID') && envString('SNAPTRADE_CONSUMER_KEY'));

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
}

/** SnapTrade's request signature: HMAC-SHA256 over the body, path and exact query string. */
function sign({ path, query, body }, consumerKey) {
  const content = body && Object.keys(body).length ? body : null;
  return crypto.createHmac('sha256', encodeURI(consumerKey))
    .update(JSON.stringify(sortKeys({ content, path, query })))
    .digest('base64');
}

/**
 * One signed request. Errors never carry the response body, which can hold
 * account details. A 401 or 403 is worded so that the import job doesn't take
 * it for the member's sharing having ended: SnapTrade gives the same answer
 * when our own key is wrong, which would stop every member's updates for good.
 */
async function request(path, { method = 'GET', body, connection, label, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (!isConfigured()) throw providerError(PROVIDER, 'snaptrade is not configured');
  const query = new URLSearchParams({
    clientId: envString('SNAPTRADE_CLIENT_ID'),
    timestamp: String(Math.floor(Date.now() / 1000)),
    ...(connection ? { userId: connection.provider_user_id } : {}),
    ...(connection?.access_token ? { userSecret: connection.access_token } : {}),
  }).toString();
  const response = await globalThis.fetch(`${BASE_URL}${path}?${query}`, {
    method,
    headers: {
      Accept: 'application/json',
      Signature: sign({ path, query, body }, envString('SNAPTRADE_CONSUMER_KEY')),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (!response.ok) {
    if ([401, 403].includes(response.status)) throw providerError(PROVIDER, `snaptrade refused access on ${label}`);
    throw providerError(PROVIDER, `snaptrade ${response.status} on ${label}`, response.status);
  }
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw providerError(PROVIDER, `snaptrade returned malformed JSON on ${label}`);
  }
}

function listIn(value, label) {
  if (!Array.isArray(value)) throw providerError(PROVIDER, `snaptrade returned an unexpected shape on ${label}`);
  return value;
}

/** Makes the member known to SnapTrade under a random id. Returns the secret for their requests. */
async function registerUser(providerUserId) {
  const json = await request('/snapTrade/registerUser', { method: 'POST', body: { userId: providerUserId }, label: 'register' });
  if (typeof json.userSecret !== 'string' || !json.userSecret) throw providerError(PROVIDER, 'snaptrade returned no secret on register');
  return json.userSecret;
}

let brokerages = { list: null, until: 0 };
let asking = null;
/**
 * The brokers and exchanges our key can connect right now: [{ slug, name }].
 * One question at a time. When SnapTrade can't answer, the last list stands and
 * we ask again in a minute, so the Accounts page isn't held up on every visit.
 */
async function listBrokers(now = Date.now()) {
  if (brokerages.until <= now) {
    asking ??= askBrokers().then(
      (list) => { brokerages = { list, until: now + BROKERAGES_TTL_MS }; },
      (error) => { brokerages = { list: brokerages.list, until: now + BROKERAGES_RETRY_MS, error }; },
    ).finally(() => { asking = null; });
    await asking;
  }
  if (!brokerages.list) throw brokerages.error;
  return brokerages.list;
}

async function askBrokers() {
  const rows = listIn(await request('/brokerages', { label: 'brokerages', timeoutMs: 8000 }), 'brokerages');
  return rows.filter((row) => row && /^[\w-]{1,60}$/.test(row.slug || '') && row.enabled !== false && row.maintenance_mode !== true)
    .map((row) => ({ slug: row.slug, name: String(row.display_name || row.name || row.slug).trim().slice(0, 60) }));
}

/** The page where the member signs in to one broker. It works for five minutes. */
async function startConnection(connection, { slug, returnUrl, reconnect }) {
  const json = await request('/snapTrade/login', {
    method: 'POST', connection, label: 'login',
    body: { broker: slug, customRedirect: returnUrl, immediateRedirect: true, connectionType: 'read', ...(reconnect ? { reconnect } : {}) },
  });
  let url = null;
  try { url = new URL(json.redirectURI); } catch { /* checked below */ }
  if (!url || url.protocol !== 'https:' || !/(^|\.)snaptrade\.com$/.test(url.hostname)) {
    throw providerError(PROVIDER, 'snaptrade returned an unexpected address on login');
  }
  return url.toString();
}

const id = encodeURIComponent;
const listConnections = async (connection) => listIn(await request('/authorizations', { connection, label: 'connections' }), 'connections');
const listAccounts = async (connection) => listIn((await request('/accounts/all', { connection, label: 'accounts' })).results, 'accounts');
const listPositions = async (connection, accountId) => listIn((await request(`/accounts/${id(accountId)}/positions/all`, { connection, label: 'positions' })).results, 'positions');
const listCash = async (connection, accountId) => listIn((await request(`/accounts/${id(accountId)}/balances/v2`, { connection, label: 'balances' })).cash, 'balances');

/**
 * Deletes everything SnapTrade holds for the member: their connections, the
 * broker login it stored and the accounts it read. Someone it no longer knows
 * is already gone. Named for services/bankfeed-consents.js, which calls it
 * before an account is reset or deleted. Returns 1.
 */
async function revokeConsent({ provider_user_id: providerUserId }) {
  try {
    // Needs only the member's id, so it also works for someone who never finished connecting.
    await request('/snapTrade/deleteUser', { method: 'DELETE', connection: { provider_user_id: providerUserId }, label: 'delete user' });
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  return 1;
}

module.exports = {
  isConfigured, sign, registerUser, listBrokers, startConnection,
  listConnections, listAccounts, listPositions, listCash, revokeConsent, revokeDeletesMember: true,
};
