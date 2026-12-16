'use strict';
// Conversation analytics for advisor turns (HEL-225), sent through the
// analytics vendor's SDK.
//
// Always sent: a pseudonymous member id and conversation id (keyed one-way
// hashes; the key never leaves Maal, so the vendor can group turns but can't link
// them to an account), the agent name, success/failure, latency and a few
// fixed labels (route, kind, live, outcome, content).
//
// Advisor messages and everything that can inform replies (including Vault
// documents, history and memory) lack verified provenance. General consent
// does not cover unknown or CDR-derived text. Keep both SDK text fields empty.
//
// No ADVISOR_ANALYTICS_PROJECT_ID means every call here is a no-op.

const crypto = require('crypto');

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
 * @param {{userId: string|number, threadId?: string, route: string, kind: string}} opts
 */
function startTurn({ userId, threadId, route, kind }) {
  try {
    const sdk = ensureClient();
    if (!sdk || userId == null) return NOOP_TURN;
    const interaction = sdk.begin({
      userId: pseudonym('m_', userId),
      agentName: AGENT_NAME,
      input: '',
      conversationId: conversationIdFor(userId, threadId),
      properties: { route: String(route), kind: String(kind), content: 'none' },
    });
    if (!interaction) return NOOP_TURN;
    let done = false;
    return {
      end(success, { live, outcome } = {}) {
        if (done) return;
        done = true;
        try {
          const extra = {};
          if (typeof live === 'boolean') extra.live = live;
          if (typeof outcome === 'string') extra.outcome = outcome;
          interaction.end('', success === true, undefined, extra);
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

module.exports = { preload, startTurn, isEnabled, shutdown, conversationIdFor, pseudonym, AGENT_NAME, _reset };
