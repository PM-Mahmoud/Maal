'use strict';

// Caps how many copies of a heavy request run at once, per user and for the
// whole process. Rate limiters count requests over time; they do not stop one
// account running all of its allowance in parallel and holding every
// connection in the shared ten-connection pool.
//
// Put it after the rate limiter. The slot is freed when the handler settles,
// not when the client disconnects, because the work carries on until then.

function inFlightGate(handler, { perUser = 1, total = 2, message }) {
  const users = new Map();
  let active = 0;
  return async function gatedHandler(req, res, next) {
    const userId = req.session && req.session.userId;
    if (!userId) return handler(req, res, next); // the handler answers 401
    const key = String(userId);
    const mine = users.get(key) || 0;
    if (mine >= perUser || active >= total) {
      return res.status(mine >= perUser ? 429 : 503).json({ error: message });
    }
    users.set(key, mine + 1);
    active++;
    try {
      return await handler(req, res, next);
    } finally {
      active--;
      if (users.get(key) > 1) users.set(key, users.get(key) - 1);
      else users.delete(key);
    }
  };
}

module.exports = { inFlightGate };
