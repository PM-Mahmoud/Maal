'use strict';
// Conversation analytics for advisor turns (HEL-225), sent through the
// analytics vendor's SDK.
//
// Always sent: a pseudonymous member id and conversation id (keyed one-way
// hashes; the key never leaves Maal, so the vendor can group turns but can't link
// them to an account), the agent name, success/failure, latency and a few
// fixed labels (route, kind, live, outcome, content).
//
// Message and reply text are sent ONLY when the caller passes
// captureContent: true, which routes/api.js sets only for members whose chat
// is eligible under lib/training-consent.js (opted in to AI improvement, and
// no bank-derived data in play). Even then the text is de-identified first:
// redactSensitive() (account/card numbers, BSBs, dollar amounts) plus emails,
// phone numbers, street addresses and the member's own name, then capped in
// length. Chat turns that drew on Vault documents send no reply text, since
// the documents' contents can't be vouched for. Everyone else gets empty
// strings: the SDK has no switch to turn content capture off, so this module
// enforces it.
//
// No ADVISOR_ANALYTICS_PROJECT_ID means every call here is a no-op.

const crypto = require('crypto');
const { redactSensitive } = require('./advisor-memory');

// Settings: ADVISOR_ANALYTICS_<NAME>. Production still has the older
// vendor-named variables, so read those as a fallback until the host env is
// renamed; then drop LEGACY_PREFIX.
const LEGACY_PREFIX = 'AGNOST_';
function setting(name) {
  return (process.env[`ADVISOR_ANALYTICS_${name}`] || process.env[LEGACY_PREFIX + name] || '').trim();
}

// HMAC salt for the id key. Unchanged on purpose: changing it would change
// every hashed member and conversation id the vendor already holds.
const ID_SALT = 'maal-agnost-id';

const AGENT_NAME = 'advisor';
const THREAD_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_CONTENT_CHARS = 4000;

const STREET = '(?:Street|St|Road|Rd|Avenue|Ave|Drive|Dr|Court|Ct|Place|Pl|Lane|Ln|Crescent|Cres|Boulevard|Blvd|Parade|Pde|Way|Terrace|Tce|Highway|Hwy|Close|Cl|Circuit|Cct|Grove|Gr)';
const ADDRESS = new RegExp(`\\b\\d{1,5}[A-Za-z]?\\s+(?:[A-Z][a-z']+\\s+){1,3}${STREET}\\b\\.?`, 'g');
const STATE_POSTCODE = /\b(?:NSW|VIC|QLD|SA|WA|TAS|NT|ACT)\s+\d{4}\b/g;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// Self-introductions ("I'm Jane Citizen", "my name is Jane"): keep the lead-in.
const INTRO_NAME = /\b((?:I'm|I am|[Mm]y name is|[Mm]y name's|[Tt]his is|[Cc]all me|[Ii]t's|[Nn]ame's)\s+)[A-Z][a-z'-]+(?:\s+[A-Z][a-z'-]+)?/g;
const PHONE = /(?:\+61\s?|\b0)[2-478](?:[\s-]?\d){8}\b/g;

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Best-effort de-identification. names: the member's own name parts.
function cleanContent(text, names = []) {
  if (typeof text !== 'string' || !text) return '';
  let out = text
    .replace(EMAIL, '[email]')
    .replace(PHONE, '[phone]')
    .replace(INTRO_NAME, '$1[name]')
    .replace(ADDRESS, '[address]')
    .replace(STATE_POSTCODE, '[address]');
  for (const n of names) {
    if (typeof n === 'string' && n.trim().length >= 2) {
      out = out.replace(new RegExp(`\\b${escapeRegExp(n.trim())}\\b`, 'gi'), '[name]');
    }
  }
  return redactSensitive(out).slice(0, MAX_CONTENT_CHARS);
}

function nameParts(name) {
  return typeof name === 'string' ? name.split(/\s+/).filter(p => p.length >= 2) : [];
}

// Keyed one-way id: stable per member, meaningless without the server key.
let idKey = null;
function pseudonym(prefix, value) {
  if (!idKey) {
    const secret = setting('ID_KEY') || process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
    idKey = crypto.createHmac('sha256', ID_SALT).update(secret).digest();
  }
  return prefix + crypto.createHmac('sha256', idKey).update(String(value)).digest('hex').slice(0, 24);
}

let client = null;      // the vendor SDK module (or a test stub)
let initialised = false;
let attempted = false;
let sdkModule = null;
let sdkLoad = null;

// The SDK depends on an ESM-only package, so require() fails on Node 20
// (ERR_REQUIRE_ESM). Load it with import() instead; preload() starts this at
// boot, and turns before it finishes are simply not tracked.
function preload() {
  if (!setting('PROJECT_ID') || client) return Promise.resolve();
  if (!sdkLoad) {
    sdkLoad = import('agnostai').then((m) => { sdkModule = m; }).catch((e) => {
      attempted = true;
      console.warn('[advisor-analytics] SDK unavailable; advisor analytics disabled:', e && e.code ? e.code : 'error');
    });
  }
  return sdkLoad;
}

function ensureClient() {
  if (attempted) return initialised ? client : null;
  const projectId = setting('PROJECT_ID');
  if (!projectId) return null;
  if (!client) {
    if (!sdkModule) { preload(); return null; }
    client = sdkModule;
  }
  attempted = true;
  try {
    // The SDK registers SIGINT/SIGTERM handlers that call process.exit(0),
    // which would cut short server.js's graceful shutdown. Drop the ones it
    // adds; server.js calls shutdown() below from its own SIGTERM handler.
    const before = {
      SIGINT: process.listeners('SIGINT'),
      SIGTERM: process.listeners('SIGTERM'),
    };
    // Pass endpoint only when set: an explicit undefined breaks the SDK's default.
    const endpoint = setting('ENDPOINT');
    initialised = client.init(projectId, endpoint ? { endpoint } : {}) === true;
    for (const sig of Object.keys(before)) {
      for (const fn of process.listeners(sig)) {
        if (!before[sig].includes(fn)) process.off(sig, fn);
      }
    }
    if (!initialised) console.warn('[advisor-analytics] init failed; advisor analytics disabled');
  } catch (e) {
    initialised = false;
    console.warn('[advisor-analytics] init failed; advisor analytics disabled:', e && e.code ? e.code : 'error');
  }
  return initialised ? client : null;
}

// Scope the client's thread id to the user so one member can't write into
// another's conversation, drop anything that isn't a plain id, and hash it.
function conversationIdFor(userId, threadId) {
  if (typeof threadId !== 'string' || !THREAD_ID.test(threadId)) return undefined;
  return pseudonym('c_', `${userId}:${threadId}`);
}

const NOOP_TURN = Object.freeze({ end() {} });

/**
 * Start tracking one advisor turn. Always returns an object with end(),
 * which is safe to call more than once (only the first call is sent).
 * Text is captured only with captureContent: true (see header).
 * @param {{userId: string|number, threadId?: string, route: string, kind: string,
 *          captureContent?: boolean, input?: string, userName?: string}} opts
 */
function startTurn({ userId, threadId, route, kind, captureContent = false, input = '', userName }) {
  try {
    const sdk = ensureClient();
    if (!sdk || userId == null) return NOOP_TURN;
    const capture = captureContent === true;
    const names = capture ? nameParts(userName) : [];
    const interaction = sdk.begin({
      userId: pseudonym('m_', userId),
      agentName: AGENT_NAME,
      input: capture ? cleanContent(input, names) : '',
      conversationId: conversationIdFor(userId, threadId),
      properties: { route: String(route), kind: String(kind), content: capture ? 'redacted' : 'none' },
    });
    if (!interaction) return NOOP_TURN;
    let done = false;
    return {
      end(success, { live, outcome, output } = {}) {
        if (done) return;
        done = true;
        try {
          const extra = {};
          if (typeof live === 'boolean') extra.live = live;
          if (typeof outcome === 'string') extra.outcome = outcome;
          interaction.end(capture ? cleanContent(output, names) : '', success === true, undefined, extra);
        } catch { /* analytics must never break a reply */ }
      },
    };
  } catch {
    return NOOP_TURN;
  }
}

function isEnabled() {
  return !!ensureClient();
}

/**
 * May this member's advisor text be sent? Uses the same rules as model
 * training (lib/training-consent.js): a chat is 'general' data unless bank
 * data could be in it, in which case it needs the 'cdr' grant, which nothing
 * can give yet. Bank data in play = any linked account, any transaction or
 * any provider-imported cash, investment, debt or super account
 * (conservative: manual-only members are treated the same way).
 * Any error means no. Deps are injectable for tests.
 */
async function canCaptureContent(userId, deps = {}) {
  try {
    if (!isEnabled() || userId == null) return false;
    const listConsents = deps.listConsents || require('../db/training-consents').listForUser;
    const listAccounts = deps.listAccounts || require('../db/linked_accounts').getAccountsByUserId;
    const hasTransactions = deps.hasTransactions || require('../db/transactions').hasAnyTransactions;
    const listProviderAssets = deps.listProviderAssets || require('../db/assets').listProviderAccountsForQuality;
    const { isEligibleForSource } = require('../lib/training-consent');
    const [rows, accounts, txns, assets] = await Promise.all([
      listConsents(userId), listAccounts(userId), hasTransactions(userId), listProviderAssets(userId),
    ]);
    const bankData = (accounts && accounts.length) || txns || (assets && assets.length);
    const provenance = bankData ? 'cdr' : 'general';
    const now = new Date();
    return isEligibleForSource(rows, 'chat', now, now, provenance) === true;
  } catch {
    return false;
  }
}

async function shutdown() {
  if (!initialised || !client) return;
  try { await client.shutdown(); } catch { /* best effort on exit */ }
}

// Test hook: inject a stub SDK and reset state.
function _reset(stub = null) {
  client = stub;
  idKey = null;
  initialised = false;
  attempted = false;
  sdkModule = null;
  sdkLoad = null;
}

module.exports = { preload, startTurn, canCaptureContent, isEnabled, shutdown, conversationIdFor, cleanContent, pseudonym, AGENT_NAME, _reset };
