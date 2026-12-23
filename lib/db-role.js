'use strict';
// Least-privilege database role (HEL-283).
//
// Two roles, two connection strings:
//   MIGRATION_DATABASE_URL  the owner role. Used only by `npm run migrate`.
//   DATABASE_URL            the app role. Used by the web app, worker and jobs.
//
// The app role can read and write rows and nothing else: no CREATE, ALTER,
// DROP or TRUNCATE, and no role management. So a SQL injection or a leaked
// app connection string cannot change or drop the schema.
//
// Roles are created by a person in the database console (they carry a
// password). This module only grants privileges and inspects them.

const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

function assertRoleName(name) {
  if (typeof name !== 'string' || !ROLE_NAME.test(name)) {
    throw new Error('DB_APP_ROLE must be a plain lower-case role name (letters, digits, underscore).');
  }
  return name;
}

// The owner connection string for migrations; falls back to the single URL.
function migrationUrl(env = process.env) {
  return env.MIGRATION_DATABASE_URL || env.DATABASE_URL;
}

// Statements run by the owner after every migration. All are idempotent.
// The role name is validated above and quoted; nothing else is interpolated.
function grantStatements(appRole) {
  const role = `"${assertRoleName(appRole)}"`;
  return [
    // PostgreSQL before 15 lets every role create objects in `public`.
    'REVOKE CREATE ON SCHEMA public FROM PUBLIC',
    `REVOKE CREATE ON SCHEMA public FROM ${role}`,
    `GRANT USAGE ON SCHEMA public TO ${role}`,
    `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${role}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`,
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}`,
    `GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${role}`,
    // The app never writes the migration ledger.
    `REVOKE INSERT, UPDATE, DELETE ON TABLE _migrations FROM ${role}`,
    // Tables, sequences and functions that later migrations create.
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role}`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${role}`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO ${role}`,
  ];
}

// Run by migrate.js as the owner. Does nothing unless DB_APP_ROLE is set.
// Tables the app may read but never write directly. erasure_log is filled
// only by hellomaal_begin_erasure() (SECURITY DEFINER, runs as the owner), so
// with the app on its own role the erasure switch becomes a real privilege
// boundary: the app cannot forge an erasure entry with a plain INSERT.
const OWNER_WRITE_ONLY_TABLES = ['erasure_log'];

function ownerWriteOnlyStatements(appRole, tables) {
  const role = `"${assertRoleName(appRole)}"`;
  return tables
    .filter((table) => OWNER_WRITE_ONLY_TABLES.includes(table))
    .map((table) => `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE ${table} FROM ${role}`);
}

// `client` must be a single connection, not a pool, so BEGIN and COMMIT match.
async function applyGrants(client, { env = process.env, log = console.log } = {}) {
  const appRole = env.DB_APP_ROLE;
  if (!appRole) return { applied: false, reason: 'DB_APP_ROLE is not set' };
  assertRoleName(appRole);
  const { rows } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [appRole]);
  if (!rows.length) {
    throw new Error('DB_APP_ROLE names a role that does not exist. Create it in the database console first (see DEPLOY.md).');
  }
  // One transaction: the grants start by revoking everything, and the previous
  // release is still serving members while this runs. Without it, a request
  // landing between the REVOKE and the GRANT fails with "permission denied",
  // and a run that stops halfway leaves the live app locked out.
  await client.query('BEGIN');
  try {
    for (const statement of grantStatements(appRole)) await client.query(statement);
    // Only tables that exist yet (a fresh database may predate them).
    const existing = await client.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1::text[])",
      [OWNER_WRITE_ONLY_TABLES],
    );
    const present = existing.rows.map((r) => r.tablename);
    for (const statement of ownerWriteOnlyStatements(appRole, present)) await client.query(statement);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {}); // keep the first error
    throw err;
  }
  log('App role privileges applied.');
  return { applied: true };
}

const INSPECT_SQL = `
  SELECT r.rolsuper AS superuser,
         r.rolcreatedb AS create_db,
         r.rolcreaterole AS create_role,
         r.rolbypassrls AS bypass_rls,
         has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create,
         has_database_privilege(current_user, current_database(), 'CREATE') AS database_create,
         EXISTS (SELECT 1 FROM pg_tables t WHERE t.schemaname = 'public' AND t.tableowner = current_user) AS owns_tables,
         EXISTS (
           SELECT 1 FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid
            WHERE m.member = r.oid AND (g.rolsuper OR g.rolcreaterole OR g.rolname IN ('neon_superuser', 'rds_superuser', 'cloudsqlsuperuser', 'pg_database_owner'))
         ) AS member_of_admin
    FROM pg_roles r
   WHERE r.rolname = current_user`;

const REASONS = {
  superuser: 'is a superuser',
  create_db: 'can create databases',
  create_role: 'can create or change roles',
  bypass_rls: 'bypasses row-level security',
  schema_create: 'can create tables in the public schema',
  database_create: 'can create schemas in this database',
  owns_tables: 'owns tables, so it can alter or drop them',
  member_of_admin: 'is a member of an administrator role',
};

// What the role on this connection can do beyond reading and writing rows.
async function inspectRole(db) {
  const { rows } = await db.query(INSPECT_SQL);
  const row = rows[0];
  if (!row) return { leastPrivilege: false, reasons: ['the current role could not be inspected'] };
  const reasons = Object.keys(REASONS).filter((key) => row[key] === true).map((key) => REASONS[key]);
  return { leastPrivilege: reasons.length === 0, reasons };
}

module.exports = { assertRoleName, migrationUrl, grantStatements, ownerWriteOnlyStatements, OWNER_WRITE_ONLY_TABLES, applyGrants, inspectRole, INSPECT_SQL };
