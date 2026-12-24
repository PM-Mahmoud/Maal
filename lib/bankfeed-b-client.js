'use strict';

// Signed requests to bank feed B (TaleFin). Every call carries an HMAC-SHA256
// signature over five lines: method, Content-MD5, content type, date and path
// (with its query string). The recipe is TaleFin's "HMAC Authentication" page.

const crypto = require('crypto');
const { envString, envUrl, providerError, requestJson } = require('./bankfeed-shared');

const PROVIDER = 'bankfeed-b';
const CONTENT_TYPE = 'application/json';

// The provider's own pages print a wrong staging address once, so signed
// requests and members only ever go to a talefin.com host over https.
function baseUrl() {
  const raw = envUrl('BANKFEED_B_BASE_URL');
  if (!raw) return '';
  const url = new URL(raw);
  return url.protocol === 'https:' && /^[a-z0-9-]+\.talefin\.com$/.test(url.hostname) ? url.origin : '';
}

function config() {
  const label = envString('BANKFEED_B_VENDOR_LABEL');
  return {
    baseUrl: baseUrl(),
    vendorLabel: /^[A-Za-z0-9_-]{2,20}$/.test(label) ? label : '',
    tokenId: envString('BANKFEED_B_TOKEN_ID'),
    tokenSecret: envString('BANKFEED_B_TOKEN_SECRET'),
  };
}

function isConfigured() {
  return Object.values(config()).every(Boolean);
}

function requireConfig() {
  if (!isConfigured()) throw providerError(PROVIDER, 'Bank feed B is not configured');
  return config();
}

function signedHeaders({ method, path, body = '', tokenId, tokenSecret, date = new Date() }) {
  const md5 = crypto.createHash('md5').update(body, 'utf8').digest('base64');
  const when = date.toUTCString();
  const text = [method, md5, CONTENT_TYPE, when, path].join('\n');
  const signature = crypto.createHmac('sha256', Buffer.from(tokenSecret, 'latin1'))
    .update(Buffer.from(text, 'latin1')).digest('base64');
  return { Date: when, 'Content-MD5': md5, 'Content-Type': CONTENT_TYPE, Authorization: `HMAC ${tokenId}:${signature}` };
}

async function call(path, { method = 'GET', query, body, label, timeoutMs } = {}) {
  const { baseUrl: base, tokenId, tokenSecret } = requireConfig();
  const url = new URL(`${base}${path}`);
  for (const [key, value] of Object.entries(query || {})) if (value) url.searchParams.set(key, String(value));
  const payload = body ? JSON.stringify(body) : '';
  try {
    return await requestJson({
      provider: PROVIDER, url: url.toString(), method, label, timeoutMs,
      headers: signedHeaders({ method, path: `${url.pathname}${url.search}`, body: payload, tokenId, tokenSecret }),
      body: payload || undefined,
    });
  } catch (error) {
    // Our own key was refused. Drop the 401, which would read as the member
    // having to reconnect.
    const failure = error.status === 401 ? providerError(PROVIDER, `bank feed B refused our key on ${label}`) : error;
    failure.refused = error.status >= 400 && error.status < 500;
    throw failure;
  }
}

module.exports = { PROVIDER, isConfigured, requireConfig, signedHeaders, call };
