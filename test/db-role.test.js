'use strict';
// Least-privilege database role (HEL-283): lib/db-role.js.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');
const { Client } = require('pg');
const dbRole = require('../lib/db-role');
const { migrationPoolOptions } = require('../db/ssl');

test('migrations use the owner URL when one is set, else the single URL', () => {
  assert.equal(dbRole.migrationUrl({ DATABASE_URL: 'app', MIGRATION_DATABASE_URL: 'owner' }), 'owner');
  assert.equal(dbRole.migrationUrl({ DATABASE_URL: 'app' }), 'app');
  assert.equal(dbRole.migrationUrl({ DATABASE_URL: 'app', MIGRATION_DATABASE_URL: '' }), 'app');
});

test('remote migration options require verified TLS on the effective pg target', () => {
  const env = {
    DATABASE_SSL: 'disable', DATABASE_SSL_INSECURE: 'true', NODE_ENV: 'development',
    DATABASE_CA_CERT: 'test CA',
  };
  const url = 'postgres://owner@localhost/maal?host=db.example.test&application_name=migrate';
  const options = migrationPoolOptions(url, env);
  const client = new Client(options);
  assert.equal(client.host, 'db.example.test');
  assert.equal(client.user, 'owner');
  assert.equal(client.database, 'maal');
  assert.equal(client.connectionParameters.application_name, 'migrate');
  assert.deepEqual(client.ssl, { rejectUnauthorized: true, ca: 'test CA' });
  assert.deepEqual(new Client(migrationPoolOptions(undefined, { PGHOST: 'db.example.test' })).ssl,
    { rejectUnauthorized: true });
  assert.deepEqual(new Client(migrationPoolOptions(url + '&sslmode=verify-full', {})).ssl,
    { rejectUnauthorized: true });
  for (const params of [
    'sslmode=disable', 'sslmode=no-verify', 'ssl=0', 'ssl=no-verify',
    'uselibpqcompat=true&sslmode=require', 'uselibpqcompat=true&sslmode=prefer',
  ]) {
    // Insecure URL settings are ignored, never honoured and never fatal.
    const warnings = [];
    const forced = new Client(migrationPoolOptions(url + '&' + params, env, (m) => warnings.push(m)));
    assert.deepEqual(forced.ssl, { rejectUnauthorized: true, ca: 'test CA' }, params);
    assert.equal(forced.host, 'db.example.test');
    assert.equal(warnings.length, 1, params);
    assert.match(warnings[0], /verified TLS/);
  }
});

test('loopback and opted-in local Compose migrations still allow plaintext', () => {
  const env = { NODE_ENV: 'development', DATABASE_SSL: 'disable' };
  for (const host of ['127.0.0.1', '[::1]', 'db']) {
    const url = `postgres://owner@${host}/maal?sslmode=disable`;
    assert.equal(new Client(migrationPoolOptions(url, env)).ssl, false);
  }
  // Outside the opted-in local setup the same URL gets verified TLS.
  for (const other of [{ ...env, NODE_ENV: 'production' }, { NODE_ENV: 'development' }]) {
    assert.deepEqual(new Client(migrationPoolOptions('postgres://owner@db/maal?sslmode=disable', other, () => {})).ssl,
      { rejectUnauthorized: true });
  }
});

test('migration CLI ignores insecure settings on the selected owner or fallback URL', () => {
  const insecure = new URL('postgres://owner@db.example.test/maal?sslmode=disable');
  insecure.password = 'local-fixture';
  const local = 'postgres://app@localhost/maal';
  for (const urls of [
    { MIGRATION_DATABASE_URL: insecure.href, DATABASE_URL: local },
    { MIGRATION_DATABASE_URL: '', DATABASE_URL: insecure.href },
  ]) {
    const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'migrate.js')], {
      env: { PATH: process.env.PATH, ...urls },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.ifError(result.error);
    // The host does not exist, so the run still fails, but at the connection
    // and not because of the URL's TLS setting.
    assert.equal(result.status, 1);
    assert.match(result.stderr, /connecting with verified TLS/);
    assert.doesNotMatch(result.stderr, /Remote migrations require/);
    assert.doesNotMatch(result.stderr, /local-fixture/);
  }
});

test('role names are validated before they reach SQL', () => {
  assert.equal(dbRole.assertRoleName('maal_app'), 'maal_app');
  for (const bad of ['', 'Maal_App', 'maal-app', 'maal app', 'x"; DROP TABLE users; --', '1app', undefined, null, 'a'.repeat(64)]) {
    assert.throws(() => dbRole.assertRoleName(bad), /plain lower-case role name/, String(bad));
    assert.throws(() => dbRole.grantStatements(bad), /plain lower-case role name/);
  }
});

test('grants give row access only, and cover tables created later', () => {
  const sql = dbRole.grantStatements('maal_app');
  const all = sql.join('\n');
  assert.ok(sql.includes('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "maal_app"'));
  assert.ok(sql.includes('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "maal_app"'));
  assert.ok(sql.includes('REVOKE CREATE ON SCHEMA public FROM PUBLIC'));
  assert.ok(sql.includes('REVOKE INSERT, UPDATE, DELETE ON TABLE _migrations FROM "maal_app"'));
  const granted = sql.filter((s) => /GRANT/.test(s) && !/^REVOKE/.test(s)).join('\n');
  assert.doesNotMatch(granted, /\b(ALL PRIVILEGES|TRUNCATE|REFERENCES|TRIGGER|CREATE|SUPERUSER|OWNER)\b/);
  assert.doesNotMatch(all, /\$\{|undefined|null/);
});

test('applyGrants does nothing without DB_APP_ROLE and refuses a missing role', async () => {
  const ran = [];
  const client = (exists) => ({ query: async (sql, params) => { ran.push(sql); return { rows: params && exists ? [{}] : [] }; } });
  assert.deepEqual(await dbRole.applyGrants(client(true), { env: {}, log() {} }), { applied: false, reason: 'DB_APP_ROLE is not set' });
  assert.deepEqual(ran, []);

  await assert.rejects(() => dbRole.applyGrants(client(false), { env: { DB_APP_ROLE: 'maal_app' }, log() {} }), /does not exist/);
  assert.equal(ran.length, 1, 'only the existence check ran');

  ran.length = 0;
  assert.deepEqual(await dbRole.applyGrants(client(true), { env: { DB_APP_ROLE: 'maal_app' }, log() {} }), { applied: true });
  const grants = dbRole.grantStatements('maal_app');
  assert.deepEqual(ran.slice(1, 2 + grants.length), ['BEGIN', ...grants]);
  assert.equal(ran[ran.length - 1], 'COMMIT');
  await assert.rejects(() => dbRole.applyGrants(client(true), { env: { DB_APP_ROLE: 'bad name' }, log() {} }), /plain lower-case/);
});

test('applyGrants rolls back and reports the first error when a grant fails', async () => {
  const ran = [];
  const client = {
    query: async (sql) => {
      ran.push(sql);
      if (/^GRANT USAGE ON SCHEMA/.test(sql)) throw new Error('grant failed');
      if (sql === 'ROLLBACK') throw new Error('connection lost');
      return { rows: [{}] };
    },
  };
  await assert.rejects(() => dbRole.applyGrants(client, { env: { DB_APP_ROLE: 'maal_app' }, log() {} }), /grant failed/);
  assert.equal(ran[ran.length - 1], 'ROLLBACK');
  assert.ok(!ran.includes('COMMIT'));
});

test('applyGrants takes direct writes on erasure_log away from the app role when the table exists', async () => {
  const run = async (present) => {
    const ran = [];
    const client = {
      query: async (sql, params) => {
        ran.push(sql);
        if (/FROM pg_roles/.test(sql)) return { rows: [{}] };
        if (/FROM pg_tables/.test(sql)) return { rows: present.map((tablename) => ({ tablename })) };
        return { rows: [] };
      },
    };
    await dbRole.applyGrants(client, { env: { DB_APP_ROLE: 'maal_app' }, log() {} });
    return ran;
  };
  const withLog = await run(['erasure_log']);
  const revoke = 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE erasure_log FROM "maal_app"';
  assert.deepEqual(withLog.slice(-2), [revoke, 'COMMIT'], 'the revoke runs last, before the commit');
  assert.ok(withLog.indexOf(revoke) > withLog.findIndex((sql) => /GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES/.test(sql)));
  assert.ok(!(await run([])).some((sql) => /erasure_log/.test(sql)), 'a database without the table is left alone');
  assert.deepEqual(dbRole.ownerWriteOnlyStatements('maal_app', ['erasure_log', 'users']), [revoke], 'only listed tables');
});

test('inspectRole reports every extra power in plain words', async () => {
  const clean = { superuser: false, create_db: false, create_role: false, bypass_rls: false, schema_create: false, database_create: false, owns_tables: false, member_of_admin: false };
  const db = (row) => ({ query: async () => ({ rows: row ? [row] : [] }) });
  assert.deepEqual(await dbRole.inspectRole(db(clean)), { leastPrivilege: true, reasons: [] });
  const owner = await dbRole.inspectRole(db({ ...clean, schema_create: true, owns_tables: true, member_of_admin: true }));
  assert.equal(owner.leastPrivilege, false);
  assert.deepEqual(owner.reasons, ['can create tables in the public schema', 'owns tables, so it can alter or drop them', 'is a member of an administrator role']);
  assert.equal((await dbRole.inspectRole(db(null))).leastPrivilege, false);
  assert.match(dbRole.INSPECT_SQL.trim(), /^SELECT\b/, 'the inspection is one read-only statement');
  assert.doesNotMatch(dbRole.INSPECT_SQL, /;|\b(INSERT INTO|UPDATE \w+ SET|DELETE FROM|ALTER|DROP|GRANT)\b/);
});
