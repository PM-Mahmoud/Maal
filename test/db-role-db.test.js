'use strict';

// Opt-in PostgreSQL contract test for lib/db-role.js (HEL-283). It runs the
// real grants, so it needs a local *_test database; CI provides one. It makes
// one role and two tables with a fixed prefix and removes them afterwards.
// The app role is exercised with SET ROLE, so it needs no password.
const assert = require('assert');
const { Client, Pool } = require('pg');

const ROLE = 'maal_app_contract';

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('↷ Database role PostgreSQL contract skipped: set DATABASE_URL to a local *_test database');
    return;
  }
  let url;
  try { url = new URL(process.env.DATABASE_URL); } catch {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }
  if (!new Set(['localhost', '127.0.0.1', '::1']).has(url.hostname) || !url.pathname.endsWith('_test')) {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }

  const dbRole = require('../lib/db-role');
  const pool = new Pool({ connectionString: url.toString(), max: 1 }); // one connection, so SET ROLE sticks
  const asApp = async (sql) => {
    await pool.query(`SET ROLE "${ROLE}"`);
    try { return await pool.query(sql); } finally { await pool.query('RESET ROLE'); }
  };
  const denied = (sql) => assert.rejects(() => asApp(sql), /permission denied|must be owner/, sql);
  const cleanup = async () => {
    await pool.query('RESET ROLE');
    await pool.query('DROP TABLE IF EXISTS role_contract_before, role_contract_after');
    if ((await pool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [ROLE])).rows.length) {
      await pool.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM "${ROLE}"`);
      await pool.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM "${ROLE}"`);
      await pool.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM "${ROLE}"`);
      await pool.query(`DROP OWNED BY "${ROLE}"`);
      await pool.query(`DROP ROLE "${ROLE}"`);
    }
  };

  let createdErasureLog = false;
  try {
    await cleanup();
    await pool.query('CREATE TABLE IF NOT EXISTS _migrations (id SERIAL PRIMARY KEY, name VARCHAR(255) NOT NULL UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
    await pool.query(`CREATE ROLE "${ROLE}" NOLOGIN`);
    await pool.query('CREATE TABLE role_contract_before (id BIGSERIAL PRIMARY KEY, note TEXT)');
    // erasure_log as migration 1766600000000 makes it: written only through a
    // SECURITY DEFINER function. Created here only if the database lacks it.
    const hadErasureLog = (await pool.query("SELECT to_regclass('public.erasure_log') AS t")).rows[0].t !== null;
    if (!hadErasureLog) {
      await pool.query(`CREATE TABLE erasure_log (id BIGSERIAL PRIMARY KEY, txid BIGINT NOT NULL, target_user BIGINT)`);
      await pool.query(`CREATE OR REPLACE FUNCTION hellomaal_begin_erasure(target_user BIGINT) RETURNS VOID
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
        BEGIN INSERT INTO erasure_log (txid, target_user) VALUES (txid_current(), target_user); END; $$`);
    }
    createdErasureLog = !hadErasureLog;

    // The connecting (owner) role is reported as over-privileged.
    const owner = await dbRole.inspectRole(pool);
    assert.strictEqual(owner.leastPrivilege, false);
    assert.ok(owner.reasons.length > 0);

    // A role that does not exist is refused; then the real grants, twice.
    await assert.rejects(() => dbRole.applyGrants(pool, { env: { DB_APP_ROLE: 'maal_no_such_role' }, log() {} }), /does not exist/);
    await dbRole.applyGrants(pool, { env: { DB_APP_ROLE: ROLE }, log() {} });
    await dbRole.applyGrants(pool, { env: { DB_APP_ROLE: ROLE }, log() {} });

    // Each release runs the grants while the app is serving members, so the app
    // must keep its access at every step, and keep it if a step fails.
    // A Client, because a pool drops its connection (and the role) after an error.
    const appConn = new Client({ connectionString: url.toString() });
    await appConn.connect();
    try {
      await appConn.query(`SET ROLE "${ROLE}"`);
      const appStillWorks = async (when) => {
        await appConn.query('SELECT 1 FROM role_contract_before').catch((e) => assert.fail(`${when}: ${e.message}`));
        await assert.rejects(() => appConn.query('INSERT INTO erasure_log (txid, target_user) VALUES (txid_current(), NULL)'), /permission denied/, when);
      };
      const during = (failOn) => ({
        query: async (sql, params) => {
          if (failOn && failOn.test(sql)) throw new Error('step failed');
          const result = await pool.query(sql, params);
          await appStillWorks(`after "${sql.trim().slice(0, 60)}"`);
          return result;
        },
      });
      await dbRole.applyGrants(during(), { env: { DB_APP_ROLE: ROLE }, log() {} });
      await assert.rejects(() => dbRole.applyGrants(during(/^GRANT SELECT, INSERT/), { env: { DB_APP_ROLE: ROLE }, log() {} }), /step failed/);
      await appStillWorks('after a failed run');
    } finally { await appConn.end(); }

    // A table created by a later migration is covered by the default privileges.
    await pool.query('CREATE TABLE role_contract_after (id BIGSERIAL PRIMARY KEY, note TEXT)');

    // The app role reads and writes rows in both tables, including sequences.
    for (const table of ['role_contract_before', 'role_contract_after']) {
      await asApp(`INSERT INTO ${table} (note) VALUES ('a'), ('b')`);
      await asApp(`UPDATE ${table} SET note = 'c' WHERE note = 'a'`);
      await asApp(`DELETE FROM ${table} WHERE note = 'b'`);
      assert.strictEqual((await asApp(`SELECT note FROM ${table}`)).rows[0].note, 'c');
    }

    // It cannot change the schema, empty a table, touch the ledger or manage roles.
    await denied('CREATE TABLE role_contract_sneaky (id INT)');
    await denied('ALTER TABLE role_contract_before ADD COLUMN extra INT');
    await denied('DROP TABLE role_contract_before');
    await denied('TRUNCATE role_contract_before');
    await denied('CREATE INDEX role_contract_idx ON role_contract_before (note)');
    await denied("INSERT INTO _migrations (name) VALUES ('role_contract_fake')");
    await denied('DELETE FROM _migrations');
    await denied('CREATE ROLE role_contract_other');
    await denied('CREATE SCHEMA role_contract_schema');
    // The erasure switch can only be turned on through its function.
    await denied('INSERT INTO erasure_log (txid, target_user) VALUES (txid_current(), NULL)');
    await asApp('BEGIN');
    try {
      await asApp('SELECT hellomaal_begin_erasure(NULL)');
      assert.strictEqual(Number((await asApp('SELECT COUNT(*) AS n FROM erasure_log WHERE txid = txid_current()')).rows[0].n), 1);
    } finally { await pool.query('ROLLBACK'); }
    assert.ok((await asApp('SELECT COUNT(*) AS n FROM _migrations')).rows.length === 1, 'the ledger stays readable');

    // And the inspection agrees.
    await pool.query(`SET ROLE "${ROLE}"`);
    const app = await dbRole.inspectRole(pool);
    await pool.query('RESET ROLE');
    assert.deepStrictEqual(app, { leastPrivilege: true, reasons: [] });

    console.log('✓ Database role PostgreSQL contract passed');
  } finally {
    if (createdErasureLog) {
      await pool.query('DROP FUNCTION IF EXISTS hellomaal_begin_erasure(BIGINT); DROP TABLE IF EXISTS erasure_log').catch(() => {});
    }
    await cleanup().catch((e) => console.error('cleanup failed:', e.message));
    await pool.end();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
