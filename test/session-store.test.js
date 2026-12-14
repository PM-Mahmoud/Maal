'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const session = require('express-session');
const { sessionStore } = require('../db/auth');

// Initialize Express's real session factory without starting an HTTP server.
session({ secret: 'unused-test-fixture', store: sessionStore, resave: false, saveUninitialized: false });
const save = (sess) => new Promise((resolve, reject) => sess.save(err => err ? reject(err) : resolve()));

test('a loaded session is only updated and a missing row is reported', async (t) => {
  const query = t.mock.method(sessionStore, 'query', (_sql, _params, callback) => callback(null));
  const req = { sessionID: 'existing-id', sessionStore };
  const loaded = sessionStore.createSession(req, { cookie: {}, userId: 42 });

  await assert.rejects(save(loaded), /Session no longer exists/);
  assert.equal(query.mock.callCount(), 1);
  const [sql, params] = query.mock.calls[0].arguments;
  assert.match(sql, /^UPDATE "session" .* WHERE sid = \$3 RETURNING sid$/);
  assert.equal(params[2], req.sessionID);
});

test('new and regenerated session IDs can be saved, then only updated', async (t) => {
  const query = t.mock.method(sessionStore, 'query', (_sql, _params, callback) => callback(null, { sid: 'stored' }));
  const req = { sessionStore };
  sessionStore.generate(req);
  const firstId = req.sessionID;
  await save(req.session);
  await save(req.session);

  await new Promise((resolve, reject) => req.session.regenerate(err => err ? reject(err) : resolve()));
  assert.notEqual(req.sessionID, firstId);
  await save(req.session);
  await save(req.session);

  assert.deepEqual(query.mock.calls.map(({ arguments: [sql] }) => sql.split(' ')[0]),
    ['INSERT', 'UPDATE', 'DELETE', 'INSERT', 'UPDATE']);
});
