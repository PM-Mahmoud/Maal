'use strict';
// Least-privilege database role (HEL-283): lib/db-role.js.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const dbRole = require('../lib/db-role');

test('migrations use the owner URL when one is set, else the single URL', () => {
  assert.equal(dbRole.migrationUrl({ DATABASE_URL: 'app', MIGRATION_DATABASE_URL: 'owner' }), 'owner');
  assert.equal(dbRole.migrationUrl({ DATABASE_URL: 'app' }), 'app');
  assert.equal(dbRole.migrationUrl({ DATABASE_URL: 'app', MIGRATION_DATABASE_URL: '' }), 'app');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'migrate.js'), 'utf8'), /connectionString: dbRole\.migrationUrl\(\)/);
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
  assert.deepEqual(ran.slice(1), dbRole.grantStatements('maal_app'));
  await assert.rejects(() => dbRole.applyGrants(client(true), { env: { DB_APP_ROLE: 'bad name' }, log() {} }), /plain lower-case/);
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
