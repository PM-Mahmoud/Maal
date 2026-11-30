'use strict';
// services/will-provider.js — adapter for the licensed will provider we partner with.
//
// The partner is never named in this repo (it is public). Configuration is env only:
//   WILL_PROVIDER_BASE_URL        e.g. https://api.example-provider.com.au/v1
//   WILL_PROVIDER_API_KEY         bearer token for submissions and status reads
//   WILL_PROVIDER_WEBHOOK_SECRET  HMAC secret for POST /api/v1/estate-planning/provider-webhook
//
// Unconfigured → SANDBOX mode: submissions are recorded by the caller with an opaque
// `sbx_` reference and statuses are simulated from the submission time
// (lib/estate-submission.js sandboxStatusFor), so preview and tests run the whole flow.
// Like the other integrations it degrades with one log line, never an error.
//
// The payload is PII (names, DOB, contact details, wishes). It is never logged.

const crypto = require('crypto');
const { safeError } = require('../lib/safe-log');
const sub = require('../lib/estate-submission');

let doFetch = (...args) => fetch(...args);
function _setFetchForTests(fn) { doFetch = fn || ((...args) => fetch(...args)); }

function cfg() {
  return {
    baseUrl: (process.env.WILL_PROVIDER_BASE_URL || '').trim().replace(/\/+$/, ''),
    apiKey: (process.env.WILL_PROVIDER_API_KEY || '').trim(),
    webhookSecret: (process.env.WILL_PROVIDER_WEBHOOK_SECRET || '').trim(),
  };
}

function isConfigured() {
  const c = cfg();
  return !!(c.baseUrl && c.apiKey);
}

let warned = false;
function sandboxNotice() {
  if (warned) return;
  warned = true;
  console.log('[will-provider] WILL_PROVIDER_BASE_URL / WILL_PROVIDER_API_KEY not set — sandbox mode (submissions recorded, statuses simulated).');
}

const TIMEOUT_MS = 15000;

async function call(method, path, body) {
  const c = cfg();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await doFetch(`${c.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${c.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`will provider ${res.status}`); // status only: body may echo PII
    return await res.json().catch(() => ({}));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sends a draft for review. `payload` comes from buildProviderPayload (lib/estate-will-draft.js)
 * and carries only what the draft needs. Returns { referenceId, status, sandbox }.
 */
async function submitDraft(userId, payload) {
  if (!isConfigured()) {
    sandboxNotice();
    return { referenceId: `sbx_${crypto.randomUUID()}`, status: 'submitted', sandbox: true };
  }
  try {
    const json = await call('POST', '/submissions', payload);
    const status = sub.mapProviderStatus(json.status) || 'submitted';
    if (!json.id && !json.referenceId) throw new Error('will provider returned no reference');
    return { referenceId: String(json.id || json.referenceId), status, sandbox: false };
  } catch (e) {
    console.error('[will-provider] submit failed:', safeError(e));
    throw new Error('We could not reach our will provider. Your draft is saved. Please try again shortly.');
  }
}

/**
 * Current status for a reference. Sandbox references are simulated from `submittedAt`.
 * Returns { status, note } or null when the provider cannot be reached (caller keeps its status).
 */
async function getStatus(referenceId, { submittedAt } = {}) {
  if (String(referenceId).startsWith('sbx_')) {
    return { status: sub.sandboxStatusFor(submittedAt), note: null };
  }
  if (!isConfigured()) return null;
  try {
    const json = await call('GET', `/submissions/${encodeURIComponent(referenceId)}`);
    const status = sub.mapProviderStatus(json.status);
    return status ? { status, note: typeof json.note === 'string' ? json.note.slice(0, 2000) : null } : null;
  } catch (e) {
    console.error('[will-provider] status check failed:', safeError(e));
    return null;
  }
}

/**
 * Verifies and parses a webhook. Returns { ok, reason, event } where event is
 * { referenceId, status, note }. Unknown statuses give ok with event null (acknowledge, ignore).
 */
function handleWebhook(rawBody, signatureHeader) {
  const check = sub.verifySignature(rawBody, signatureHeader, cfg().webhookSecret);
  if (!check.ok) return { ok: false, reason: check.reason, event: null };
  let body;
  try { body = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody)); }
  catch { return { ok: false, reason: 'bad_json', event: null }; }
  const referenceId = body && (body.id || body.referenceId);
  const status = sub.mapProviderStatus(body && body.status);
  if (!referenceId || !status) return { ok: true, reason: null, event: null };
  return { ok: true, reason: null, event: { referenceId: String(referenceId), status, note: typeof body.note === 'string' ? body.note.slice(0, 2000) : null } };
}

module.exports = { isConfigured, submitDraft, getStatus, handleWebhook, _setFetchForTests };
