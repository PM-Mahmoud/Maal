'use strict';
// lib/shared-reads.js — let one request read each thing once (HEL-171).
//
// Home needs the profile, the account rows and the asset summary in several
// places. Inside withSharedReads(), the first call to a sharedRead() starts the
// read and later calls for the same member get the same answer. Nothing is kept
// after the request, and a call outside withSharedReads() always reads again.
//
// Use it around reads only: a read shared from before a write would be stale.
// Callers get the same object, so they must not change it.
const { AsyncLocalStorage } = require('node:async_hooks');

const { withReadLane } = require('../db/read-lane');

const reads = new AsyncLocalStorage();

/** Runs fn with its own set of shared reads, or joins the set already open. */
function withSharedReads(fn) {
  return reads.getStore() ? fn() : reads.run(new Map(), () => withReadLane(fn));
}

/** Wraps read(userId). A call with more arguments than that is never shared. */
function sharedRead(name, read) {
  return function shared(userId, ...rest) {
    const open = reads.getStore();
    if (!open || rest.length) return read(userId, ...rest);
    const key = `${name}:${userId}`;
    if (!open.has(key)) open.set(key, read(userId));
    return open.get(key);
  };
}

module.exports = { withSharedReads, sharedRead };
