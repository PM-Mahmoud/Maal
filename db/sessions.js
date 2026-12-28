// db/sessions.js
// Server-side session persistence and revocation over the connect-pg-simple `session` table.
// Rows only — the table's schema is never touched here.

const pool = require('./pool');

const PgSessionStore = require('connect-pg-simple')(require('express-session'));

class RevocableSessionStore extends PgSessionStore {
  // Keep persistence state on the in-memory Session, never in the saved JSON.
  // express-session calls createSession for a loaded SID, and generate (not
  // createSession) for a new SID, including after login regenerates it.
  #writes = new WeakMap();

  createSession(req, data) {
    const session = super.createSession(req, data);
    this.#writes.set(session, undefined);
    return session;
  }

  set(sid, session, callback = () => {}) {
    if (!this.#writes.has(session)) {
      const insert = new Promise((resolve, reject) => {
        super.set(sid, session, (error) => error ? reject(error) : resolve());
      });
      this.#writes.set(session, insert);
      const finish = (error) => {
        this.#writes.set(session, undefined);
        callback(error);
      };
      insert.then(() => finish(), finish);
      return;
    }

    // A second save of a new session must wait for its initial insert.
    // Every later save is update-only. A separate existence check followed
    // by an upsert would still race a DELETE from another request/process.
    const update = () => {
      const now = Math.ceil(Date.now() / 1000);
      const expire = session.cookie.expires
        ? Math.ceil(new Date(session.cookie.expires).valueOf() / 1000)
        : now + (this.ttl || 86400);
      return pool.query(
        `UPDATE session SET sess = $2, expire = to_timestamp($3)
          WHERE sid = $1 AND expire >= to_timestamp($4)`,
        [sid, session, expire, now]
      );
    };
    // A missing or expired row is a no-op: revocation wins over a late save.
    Promise.resolve(this.#writes.get(session)).then(update).then(() => callback(), callback);
  }
}

// Sign a user out everywhere (e.g. after a password reset), optionally keeping
// one session (the browser that made the change). Filters by the userId stored
// in the session JSON, so it can only ever delete that user's sessions. Rows are
// only deleted, the session table itself is never altered. Browsers part-way
// through a two-factor sign-in (password step done, code not yet entered) go too.
// Returns the number of sessions removed.
async function destroyUserSessions(userId, keepSid = null) {
  if (userId === undefined || userId === null || userId === '') return 0;
  const result = await pool.query(
    `DELETE FROM session
      WHERE (sess->>'userId' = $1::text OR sess->>'twoFactorPasswordUserId' = $1::text)
        AND ($2::text IS NULL OR sid <> $2::text)`,
    [String(userId), keepSid || null]
  );
  return result.rowCount || 0;
}

module.exports = { RevocableSessionStore, destroyUserSessions };
