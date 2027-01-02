'use strict';
// db/read-lane.js — one database connection for everything a request reads.
//
// Each pool.query() takes a connection of its own, so 30 reads side by side
// queue for the pool's 10 and make 30 round trips. Inside withReadLane() they
// go out together on one connection (the driver's pipeline mode), and the
// answers come back together: a page costs as many round trips as it has reads
// that need an earlier answer first.
//
// The connection goes back to the pool whenever nothing is on its way, so a
// request never holds one while it waits for something else. pool.connect(),
// which writes use for a database transaction, is not affected.

const { AsyncLocalStorage } = require('node:async_hooks');
const { createHash } = require('node:crypto');

const lanes = new AsyncLocalStorage();

/** Runs fn with a lane of its own, or in the lane already open. */
function withReadLane(fn) {
  return lanes.getStore() ? fn() : lanes.run({ open: null }, fn);
}

// A named statement is planned once per connection, not on every read: for most
// of ours planning takes longer than running. So a lane's SQL text must be fixed,
// with every value in its parameters, or each new text would stay on the server.
const names = new Map();
function nameFor(text, { renew = false } = {}) {
  const { version } = names.get(text) || { version: 0 };
  if (renew || !version) {
    names.set(text, { version: version + 1, name: `r${createHash('sha256').update(text).digest('hex').slice(0, 24)}_${version + 1}` });
  }
  return names.get(text).name;
}

async function run(client, text, values) {
  try {
    return await client.query({ name: nameFor(text), text, values });
  } catch (error) {
    // A migration changed the columns of a SELECT * since it was planned.
    if (error.code !== '0A000') throw error;
    return client.query({ name: nameFor(text, { renew: true }), text, values });
  }
}

// A lost connection already fails its statements. Without a listener the same
// event would also end the process.
const onLost = () => {};
const take = async (pool) => (await pool.connect()).on('error', onLost);
const giveBack = (client, error) => client.off('error', onLost).release(error);

async function laneQuery(pool, lane, text, values) {
  // A broken connection leaves the lane while slower reads are still on it, so
  // each connection counts its own.
  const open = lane.open ??= { client: take(pool), waiting: 0, broken: undefined };
  open.waiting += 1;
  try {
    return await run(await open.client, text, values);
  } catch (error) {
    // The database's answer to a statement ("division by zero") says nothing about
    // the connection. Anything else does, and so do its own goodbyes (57P, 08).
    if (!/^(?!57P|08)[0-9A-Z]{5}$/.test(error.code || '')) {
      open.broken = error;
      if (lane.open === open) lane.open = null;
    }
    throw error;
  } finally {
    open.waiting -= 1;
    if (!open.waiting) {
      if (lane.open === open) lane.open = null;
      open.client.then((client) => giveBack(client, open.broken), () => {});
    }
  }
}

/** A Pool whose query() uses the open lane, when there is one. */
function laneQueries(Pool) {
  return class LanePool extends Pool {
    query(text, values, callback) {
      const lane = lanes.getStore();
      if (!lane || typeof text !== 'string' || typeof values === 'function' || callback) return super.query(text, values, callback);
      return laneQuery(this, lane, text, values);
    }
  };
}

module.exports = { withReadLane, laneQueries };
