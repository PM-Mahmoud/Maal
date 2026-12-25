'use strict';
// lib/monitoring.js — error monitoring (Sentry) for the web server and the
// background worker. Host-agnostic: the same env vars work on Render, on
// DigitalOcean App Platform and locally.
//
// Off unless SENTRY_DSN is set. When it is off, or the SDK fails to load,
// every function here is a no-op, so monitoring can never stop the app from
// starting (a deploy once crashed on a module-format error; see CLAUDE.md).
//
// What leaves the app is decided in shared/sentry-scrub.mjs (its CommonJS
// copy): no request bodies, headers, cookies, query strings, user details or
// local variables, and amounts, emails and long numbers removed from text.
//
// Handled errors: routes catch their own errors, log them with safeError() and
// answer 500. safeError() calls noteError(), which keeps the last error of the
// current request; requestMiddleware() reports it when the response ends with
// a 5xx status. Errors that end in a 4xx are never reported.

const { AsyncLocalStorage } = require('async_hooks');
const scrub = require('../shared/sentry-scrub.cjs');

const requestStore = new AsyncLocalStorage();
const SKIPPED_INTEGRATIONS = new Set(['OnUncaughtException', 'OnUnhandledRejection', 'Console', 'Dedupe']);
let sentry = null;
let service = 'web';
let phase = 'startup';

/** The release name: the commit being run, from whichever host runs it. */
function releaseFromEnv(env = process.env) {
  return env.SENTRY_RELEASE
    || env.COMMIT_HASH // DigitalOcean App Platform: COMMIT_HASH=${_self.COMMIT_HASH} in the app spec
    || env.RENDER_GIT_COMMIT // Render sets this on every deploy
    || env.SOURCE_VERSION
    || env.GITHUB_SHA
    || undefined;
}

function environmentFromEnv(env = process.env) {
  return env.SENTRY_ENVIRONMENT || env.NODE_ENV || 'development';
}

/** The ingest origin for a DSN (for the browser's CSP connect-src), or null. */
function ingestOrigin(dsn) {
  if (typeof dsn !== 'string' || !dsn) return null;
  try {
    const url = new URL(dsn);
    if (url.protocol !== 'https:') return null;
    return `https://${url.host}`;
  } catch {
    return null;
  }
}

/** Settings the browser app needs, embedded in the app shell. Null when off. */
function browserConfig(env = process.env) {
  const dsn = env.SENTRY_BROWSER_DSN || env.SENTRY_DSN;
  if (!ingestOrigin(dsn)) return null;
  return { dsn, release: releaseFromEnv(env) || null, environment: environmentFromEnv(env) };
}

function escapeAttr(text) {
  return String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The app shell with the browser monitoring settings in a meta tag. */
function withMonitoringMeta(html, config) {
  if (!config || typeof html !== 'string' || !html.includes('</head>')) return html;
  const tag = `<meta name="hm-monitoring" content="${escapeAttr(JSON.stringify(config))}" />`;
  return html.replace('</head>', `  ${tag}\n  </head>`);
}

function sdkOptions(dsn, env) {
  return {
    dsn,
    release: releaseFromEnv(env),
    environment: environmentFromEnv(env),
    dataCollection: scrub.SENTRY_DATA_COLLECTION,
    // Errors only: no performance tracing, profiling, logs or session replay.
    maxBreadcrumbs: 30,
    // phase is stamped here, at send time, so a report always says whether
    // the app had finished starting (scope tags set at init would win).
    beforeSend: (event) => {
      const out = scrub.scrubEvent(event);
      out.tags = { ...(out.tags || {}), service, phase };
      return out;
    },
    beforeBreadcrumb: (crumb) => scrub.scrubBreadcrumb(crumb),
  };
}

/**
 * Start monitoring. Call first thing in an entry point, before other requires,
 * so a crash while the app loads is reported too. Returns true when on.
 */
function init({ service: name = 'web', env = process.env, sdk } = {}) {
  service = name;
  if (sentry) return true;
  const dsn = env.SENTRY_DSN;
  if (!dsn) return false;
  try {
    const Sentry = sdk || require('@sentry/node');
    const options = sdkOptions(dsn, env);
    // No tracing integrations: errors only, which keeps the free plan's
    // quota for errors and sends no request timing or database spans.
    // Crashes and unhandled rejections are reported by installProcessHandlers()
    // (logged through safeError); the SDK's own handlers would log the raw
    // error text and report first under the wrong phase. Console breadcrumbs
    // are dropped by the scrubber anyway. Dedupe drops an error identical to
    // the one before it, for as long as the process runs, so a job that failed
    // three times showed as one and a fixed error could return unseen.
    if (typeof Sentry.getDefaultIntegrationsWithoutPerformance === 'function') {
      options.defaultIntegrations = Sentry.getDefaultIntegrationsWithoutPerformance()
        .filter((i) => !SKIPPED_INTEGRATIONS.has(i.name));
    }
    Sentry.init(options);
    sentry = Sentry;
    return true;
  } catch (e) {
    // Never block start-up on monitoring. Name only: the message could echo config.
    console.warn(`[monitoring] Sentry did not start (${(e && e.name) || 'Error'}); continuing without it.`);
    sentry = null;
    return false;
  }
}

function enabled() {
  return !!sentry;
}

/** The app is up: later errors are tagged phase=running instead of startup. */
function markReady() {
  phase = 'running';
}

function captureException(error, context = {}) {
  if (!sentry) return;
  try {
    sentry.withScope((scope) => {
      if (context.route) scope.setTransactionName(context.route);
      if (context.tags) for (const [k, v] of Object.entries(context.tags)) scope.setTag(k, v);
      if (context.level) scope.setLevel(context.level);
      sentry.captureException(error);
    });
  } catch {
    // Reporting must never throw into the caller.
  }
}

/** Wait (up to timeoutMs) for queued reports to be sent, e.g. before exit. */
async function flush(timeoutMs = 2000) {
  if (!sentry) return true;
  try {
    return await sentry.flush(timeoutMs);
  } catch {
    return false;
  }
}

/** Remember an error caught while handling the current request. */
function noteError(error) {
  const store = requestStore.getStore();
  if (store && error && typeof error === 'object') store.error = error;
}

// "/api/v1/goals/:id" for a matched route; "unmatched" when nothing matched,
// so ids in the raw path never become the issue's name.
function routePattern(req) {
  const route = req.route && typeof req.route.path === 'string' ? req.route.path : null;
  if (!route) return `${req.method} unmatched`;
  return `${req.method} ${req.baseUrl || ''}${route}`;
}

/**
 * Express middleware: one store per request, and a report when the response
 * ends with a 5xx after a caught error. Cheap when monitoring is off.
 */
function requestMiddleware(req, res, next) {
  if (!sentry) return next();
  const store = { error: null };
  res.on('finish', () => {
    if (res.statusCode < 500 || !store.error || store.reported) return;
    store.reported = true;
    captureException(store.error, {
      route: routePattern(req),
      tags: { status: String(res.statusCode), handled: 'yes' },
    });
  });
  requestStore.run(store, next);
}

/**
 * For the global Express error handler: report once per request. A 4xx error
 * (bad JSON, a body over the limit) is the client's, and its message can quote
 * the request body, so it is never reported.
 */
function captureRequestError(error, req) {
  const store = requestStore.getStore();
  if (store) store.reported = true; // also keeps the 5xx check from sending it
  const status = error && (error.status || error.statusCode);
  if (status >= 400 && status < 500) return;
  captureException(error, { route: req ? routePattern(req) : undefined, tags: { handled: 'no' } });
}

/**
 * Process-level handlers for an entry point: log (safely), report, and on an
 * uncaught exception give the report up to 2 seconds to leave, then exit 1.
 * A crash while the app loads is tagged phase=startup (a bad deploy).
 */
function installProcessHandlers() {
  const { safeError } = require('./safe-log');
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled rejection:', safeError(reason));
    captureException(reason, { tags: { handled: 'no', kind: 'unhandledRejection' } });
  });
  process.on('uncaughtException', (err) => {
    console.error('Uncaught exception:', safeError(err));
    captureException(err, { level: 'fatal', tags: { handled: 'no', kind: 'uncaughtException' } });
    flush(2000).finally(() => process.exit(1));
  });
}

function _resetForTests() {
  sentry = null;
  phase = 'startup';
  service = 'web';
}

module.exports = {
  init,
  enabled,
  markReady,
  captureException,
  captureRequestError,
  flush,
  installProcessHandlers,
  noteError,
  requestMiddleware,
  browserConfig,
  withMonitoringMeta,
  ingestOrigin,
  releaseFromEnv,
  environmentFromEnv,
  routePattern,
  _resetForTests,
};
