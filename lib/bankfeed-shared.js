'use strict';

// Provider-neutral helpers shared by the sandbox bank-feed adapters.
// Nothing in here names a vendor; each adapter owns its own endpoints.

const crypto = require('crypto');

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_PAGES = 50;

function envString(name) {
  return (process.env[name] || '').trim();
}

/** Returns a normalised base URL (no trailing slash) or '' when unset or not a valid http(s) URL. */
function envUrl(name) {
  const raw = envString(name);
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol)) return '';
    return raw.replace(/\/+$/, '');
  } catch (_) {
    return '';
  }
}

function providerError(provider, message, status) {
  const error = new Error(message);
  error.provider = provider;
  if (status) error.status = status;
  return error;
}

/** The provider's machine-readable error name, or null. Free text is never returned. */
function errorName(text) {
  try {
    const name = JSON.parse(text)?.name;
    return typeof name === 'string' && /^[a-z0-9_]{1,64}$/.test(name) ? name : null;
  } catch (_) {
    return null;
  }
}

/**
 * JSON request with a hard timeout. Error messages deliberately omit the
 * response body, which can contain account data.
 */
async function requestJson({ provider, url, method = 'GET', headers = {}, body, label, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const response = await globalThis.fetch(url, {
    method,
    headers: { Accept: 'application/json', ...headers },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (!response.ok) {
    const error = providerError(provider, `${provider} ${response.status} on ${label}`, response.status);
    const code = errorName(text);
    if (code) error.code = code;
    throw error;
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch (_) {
    throw providerError(provider, `${provider} returned malformed JSON on ${label}`);
  }
}

function buildUrl(baseUrl, path, query) {
  const url = new URL(`${baseUrl}${path}`);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  return url.toString();
}

/** Reads a list out of a response envelope, throwing when the shape is wrong. */
function extractList(provider, json, keys, label) {
  if (Array.isArray(json)) return json;
  for (const holder of [json, json && json.data]) {
    if (!holder || typeof holder !== 'object') continue;
    for (const key of keys) {
      if (Array.isArray(holder[key])) return holder[key];
    }
  }
  throw providerError(provider, `${provider} returned an unexpected shape on ${label}`);
}

function stateMatches(expected, received) {
  if (typeof expected !== 'string' || !expected || typeof received !== 'string' || !received) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(received);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function pick(object, keys) {
  if (!object || typeof object !== 'object') return undefined;
  for (const key of keys) {
    if (object[key] !== undefined && object[key] !== null && object[key] !== '') return object[key];
  }
  return undefined;
}

/** Dollars as a Number with two decimals; never NaN. */
function toMoney(value) {
  if (value && typeof value === 'object') value = pick(value, ['amount', 'value']);
  const number = Number(String(value ?? '').replace(/[,$\s]/g, ''));
  if (!Number.isFinite(number)) return 0;
  // Exponent shift avoids binary float errors such as 12.345 * 100 = 1234.4999...
  const cents = Number(`${Math.round(Number(`${Math.abs(number)}e2`))}e-2`);
  if (!Number.isFinite(cents)) return Math.round(number * 100) / 100;
  return number < 0 ? -cents : cents;
}

/** YYYY-MM-DD in Australia/Sydney for timestamps; date-only strings pass through. */
function toSydneyDate(value) {
  if (!value) return null;
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function toIsoTimestamp(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function textOf(value) {
  if (value && typeof value === 'object') value = pick(value, ['name', 'display_name', 'code', 'label']);
  return value === undefined || value === null ? '' : String(value).trim();
}

// Consumer Data Right product categories (Consumer Data Standards,
// BankingProductCategory). They say what the account is, so they beat words in
// its name: a "Mortgage Offset" account is savings, not a debt.
const CDR_PRODUCT_TYPES = Object.freeze({
  TRANS_AND_SAVINGS_ACCOUNTS: 'cash',
  TERM_DEPOSITS: 'cash',
  TRAVEL_CARDS: 'cash',
  REGULATED_TRUST_ACCOUNTS: 'cash',
  RESIDENTIAL_MORTGAGES: 'liability',
  CRED_AND_CHRG_CARDS: 'liability',
  PERS_LOANS: 'liability',
  MARGIN_LOANS: 'liability',
  LEASES: 'liability',
  TRADE_FINANCE: 'liability',
  OVERDRAFTS: 'liability',
  BUSINESS_LOANS: 'liability',
  BUY_NOW_PAY_LATER: 'liability',
});

function classifyAccount(account, balanceAmount = 0) {
  const known = CDR_PRODUCT_TYPES[account?.product_category || account?.productCategory];
  if (known) return known; // an overdrawn everyday account is still cash, below zero
  const value = `${account?.type || ''} ${account?.category || ''} ${account?.product_category || ''} ${account?.productCategory || ''} ${account?.name || ''} ${account?.display_name || ''} ${account?.displayName || ''}`.toLowerCase();
  if (/super|pension|retirement/.test(value)) return 'super';
  if (/broker|investment|trading|securities|portfolio/.test(value)) return 'brokerage';
  if (/cred|chrg|charge|loan|mortgage|lend|margin|liabilit/.test(value) || balanceAmount < 0) return 'liability';
  if (/cash|saving|trans|check|current|deposit|offset|bank/.test(value)) return 'cash';
  return null;
}

// Debt kinds as in shared/debt-kind.mjs.
const CDR_DEBT_KINDS = Object.freeze({
  RESIDENTIAL_MORTGAGES: 'mortgage',
  CRED_AND_CHRG_CARDS: 'credit_card',
  PERS_LOANS: 'personal',
});

/** The kind within a type: which debt, or which sort of bank account. Null for super and shares. */
function accountKind(account, type) {
  const category = account?.product_category || account?.productCategory;
  const name = ['type', 'category', 'name', 'display_name', 'displayName', 'nickname', 'product_name', 'productName']
    .map((key) => account?.[key] || '').join(' ').toLowerCase();
  if (type === 'liability') {
    if (CDR_PRODUCT_TYPES[category]) return CDR_DEBT_KINDS[category] || 'other';
    if (/mortgage|home loan/.test(name)) return 'mortgage';
    if (/credit|card/.test(name)) return 'credit_card';
    if (/\bcar\b|vehicle/.test(name)) return 'car';
    return /personal/.test(name) ? 'personal' : 'other';
  }
  if (type === 'super' || type === 'brokerage') return null;
  if (category === 'TERM_DEPOSITS' || /term deposit/.test(name)) return 'term_deposit';
  if (/offset/.test(name)) return 'offset';
  return /\bsav|saver\b/.test(name) ? 'savings' : 'transaction';
}

module.exports = {
  DEFAULT_TIMEOUT_MS, MAX_PAGES,
  envString, envUrl, providerError, requestJson, buildUrl, extractList,
  stateMatches, pick, toMoney, toSydneyDate, toIsoTimestamp, textOf, classifyAccount, accountKind,
};
