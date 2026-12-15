'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { promisify } = require('node:util');
const { Pool } = require('pg');
const { Cookie, Session } = require('express-session');

test('only new session IDs can create rows in the session store', {
  skip: !process.env.DATABASE_URL && 'Set DATABASE_URL to a local *_test database',
}, async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.pathname.endsWith('_test'),
    'DATABASE_URL must target a local *_test database');

  const schema = 'session_contract_' + randomUUID().replaceAll('-', '');
  const admin = new Pool({ connectionString: url.toString() });
  const pool = new Pool({ connectionString: url.toString(), options: `-c search_path=${schema}` });
  global.__maalPool = pool;
  const { sessionStore: store } = require('../db/auth');
  const { destroyUserSessions } = require('../db/sessions');
  const get = promisify(store.get).bind(store);
  const save = (session) => promisify(session.save).call(session);
  const create = (userId) => new Session({ sessionID: randomUUID(), sessionStore: store }, {
    userId, cookie: new Cookie({ maxAge: 60_000 }),
  });
  const load = async (id) => store.createSession({ sessionID: id, sessionStore: store }, await get(id));

  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    const revoked = create(7);
    const kept = create(7);
    const other = create(8);
    const anonymous = create(undefined);
    // The first write also creates the table in this isolated schema.
    await save(revoked);
    await Promise.all([save(kept), save(other), save(anonymous)]);
    const cached = await load(revoked.id);
    const retained = await load(kept.id);
    const unrelated = await load(other.id);
    const pending = await load(anonymous.id);
    retained.name = 'Updated';
    unrelated.name = 'Other user';
    pending.pendingEmail = 'fixture@example.invalid';

    assert.equal(await destroyUserSessions(7, kept.id), 1);
    await Promise.all([save(cached), save(revoked), save(retained), save(unrelated), save(pending)]);

    assert.equal(await get(revoked.id), undefined);
    assert.equal((await get(kept.id)).name, 'Updated');
    assert.equal((await get(other.id)).name, 'Other user');
    assert.equal((await get(anonymous.id)).pendingEmail, 'fixture@example.invalid');

    // An expired row must not regain a valid expiry through a delayed save.
    await pool.query("UPDATE session SET expire = NOW() - INTERVAL '1 minute' WHERE sid = $1", [other.id]);
    await save(unrelated);
    assert.equal(await get(other.id), undefined);

    const fresh = create(7);
    await Promise.all([save(fresh), save(fresh)]);
    assert.equal((await get(fresh.id)).userId, 7);
  } finally {
    await store.close();
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
});
