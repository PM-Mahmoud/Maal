// Shared pg Pool singleton
const { Client, Pool } = require('pg');
const queryMetrics = require('./query-metrics');
const { laneQueries } = require('./read-lane');
const { databaseSsl } = require('./ssl');
const { safeError } = require('../lib/safe-log');

if (!global.__maalPool) {
  global.__maalPool = new (laneQueries(queryMetrics.instrumentPool(Pool)))({
    Client: queryMetrics.instrumentClient(Client),
    // Statements sent side by side on one connection don't wait for each other.
    pipeline: true,
    connectionString: process.env.DATABASE_URL,
    ssl: databaseSsl(process.env.DATABASE_URL),
    // Single shared pool for the whole app (db/auth.js reuses this too).
    // A dashboard load fires ~20 API calls at once, each needing a session read
    // plus its own queries; at max 5 they queued for 20s+ (measured 2026-09-29).
    // 10 keeps memory modest.
    max: 10,
    // A new connection costs about 6 round trips to the database (TCP, TLS,
    // sign-in), so keep idle ones for 5 minutes (HEL-172). Probes start after
    // 30s; without a delay here Linux would wait 2 hours to send the first.
    idleTimeoutMillis: 5 * 60 * 1000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 30 * 1000,
    // Idle connections must not hold a finished script or test open.
    allowExitOnIdle: true,
    connectionTimeoutMillis: 5000,
  });
  // The database can close an idle connection first (a restart, or Neon
  // suspending). The pool drops it and opens a new one on demand, but with no
  // listener here that event is an uncaught exception and ends the process.
  global.__maalPool.on('error', (error) => {
    console.warn('Idle database connection lost:', safeError(error));
  });
}
module.exports = global.__maalPool;
