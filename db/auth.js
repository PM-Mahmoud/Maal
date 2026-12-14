// db/auth.js
// Postgres session store (connect-pg-simple, 30-day persistent sessions).
//
// Reuses the SINGLE shared pool from db/pool.js instead of opening a second
// one. Previously this file created its own `__authPool` (pg default max 10)
// alongside db/pool.js's `__maalPool` (max 8) — up to 18 concurrent Postgres
// connections, each costing memory here and compute on Neon. One capped pool
// is plenty for this workload and much easier on a small instance.

const pool = require('./pool');

// ─── Session store (Postgres-backed) ─────────────────────────────────────

const session = require('express-session');
const PgSessionStore = require('connect-pg-simple')(session);

class SessionStore extends PgSessionStore {
  #updateOnly = new WeakSet();

  createSession(req, data) {
    const loaded = super.createSession(req, data);
    this.#updateOnly.add(loaded);
    return loaded;
  }

  set(sid, sess, callback) {
    // Express generates a new ID on a store miss or regeneration. Only the
    // first save of a fresh session may insert; a loaded ID may have been
    // deleted by logout since this request began.
    if (!this.#updateOnly.has(sess)) {
      this.#updateOnly.add(sess);
      return super.set(sid, sess, callback);
    }

    const expires = sess.cookie.expires;
    const expireTime = Math.ceil(expires ? new Date(expires).valueOf() / 1000 : Date.now() / 1000 + (this.ttl || 86400));
    this.query(
      'UPDATE ' + this.quotedTable() + ' SET sess = $1, expire = to_timestamp($2) WHERE sid = $3 RETURNING sid',
      [sess, expireTime, sid],
      (err, row) => callback?.(err || (row ? null : new Error('Session no longer exists')))
    );
  }
}

const sessionStore = new SessionStore({
  pool,
  tableName: 'session',
  createTableIfMissing: true,
  // Prune expired sessions hourly instead of the default 15 min — the table is
  // tiny and this trims needless DELETE traffic to Neon.
  pruneSessionInterval: 60 * 60,
  // express-session otherwise UPDATEs the session row on EVERY request just to
  // slide its expiry. Sessions are not rolling (the cookie expires 30 days after
  // login regardless), so that write bought nothing and cost a DB round-trip.
  disableTouch: true,
});

module.exports = { pool, sessionStore };
