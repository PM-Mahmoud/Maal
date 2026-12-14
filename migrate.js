/**
 * Database Migration Runner
 *
 * Runs on every deploy via `npm run build`.
 *
 * How it works:
 * 1. Creates core tables (users, _migrations) - always runs, idempotent
 * 2. Reads migrations from migrations/ folder
 * 3. Runs new migrations in order (tracked in _migrations table)
 *
 * To create a new migration:
 *   Create a file in migrations/ with format: {timestamp}_{name}.js
 *   Example: migrations/1704067200000_add_products_table.js
 *
 * Migration file format:
 *   module.exports = {
 *     name: 'add_products_table',
 *     up: async (client) => {
 *       await client.query(`CREATE TABLE products (...)`);
 *     }
 *   };
 */
const { Pool } = require('pg');
const { safeError } = require('./lib/safe-log');
const fs = require('fs');
const path = require('path');

const dbRole = require('./lib/db-role');

// Migrations need the owner role. When the app runs on a narrower role
// (HEL-283), the owner's connection string is MIGRATION_DATABASE_URL.
const pool = new Pool({
  connectionString: dbRole.migrationUrl()
});

async function migrate() {
  console.log('Running migrations...');

  const client = await pool.connect();
  // Acquire advisory lock — only one deploy slot runs migrations at a time.
  // Lock ID 5432 is arbitrary; must be consistent across all instances.
  await client.query('SELECT pg_advisory_lock(5432)');
  try {
    // 1. Create migration tracking table (always first)
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL UNIQUE,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // 2. Core tables (idempotent - safe to run every time)
    await runCoreMigrations(client);

    // 3. Run migrations from migrations/ folder
    await runFolderMigrations(client);

    // 4. Keep the app role's privileges in step with the schema (no-op
    //    unless DB_APP_ROLE is set).
    await dbRole.applyGrants(client);

    console.log('Migrations complete.');
  } finally {
    try { await client.query('SELECT pg_advisory_unlock(5432)'); } catch (_) {}
    client.release();
    await pool.end();
  }
}

/**
 * Core tables that every app needs.
 * These use CREATE IF NOT EXISTS so they're safe to run repeatedly.
 */
async function runCoreMigrations(client) {
  // Users table with subscription support
  // Used by Polsia for syncing end-user subscription status
  await client.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email VARCHAR(255) NOT NULL,
      name VARCHAR(255),
      password_hash VARCHAR(255),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      -- Subscription fields (synced by Polsia when customer subscribes)
      stripe_subscription_id VARCHAR(255),
      subscription_status VARCHAR(50),
      subscription_plan VARCHAR(255),
      subscription_expires_at TIMESTAMPTZ,
      subscription_updated_at TIMESTAMPTZ
    )
  `);

  // Unique constraint on email (required for UPSERT)
  await client.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique_idx ON users (LOWER(email))
  `);

  // Index for subscription lookups
  await client.query(`
    CREATE INDEX IF NOT EXISTS users_stripe_subscription_id_idx ON users (stripe_subscription_id)
  `);
}

/**
 * Run migrations from migrations/ folder.
 * Each migration runs once and is tracked in _migrations table.
 */
async function runFolderMigrations(client) {
  const migrationsDir = path.join(__dirname, 'migrations');

  // Skip if no migrations folder
  if (!fs.existsSync(migrationsDir)) {
    return;
  }

  // Get all migration files, sorted by name (timestamp prefix ensures order)
  const files = fs.readdirSync(migrationsDir)
    .filter(f => f.endsWith('.js'))
    .sort();

  if (files.length === 0) {
    return;
  }

  // Get already-applied migrations
  const applied = await client.query('SELECT name FROM _migrations');
  const appliedNames = new Set(applied.rows.map(r => r.name));

  // Two files with the same migration name (often a stray "copy 2.js" left
  // by Finder or a sync tool) would run the same change twice. Stop before
  // running anything and name both files.
  const loaded = files.map(file => {
    const migration = require(path.join(migrationsDir, file));
    return { file, migration, name: migration.name || file.replace('.js', '') };
  });
  const seen = new Map();
  for (const { file, name } of loaded) {
    if (seen.has(name)) {
      const msg = `Two migration files use the name "${name}": ${seen.get(name)} and ${file}. Remove the copy that is not in git.`;
      throw Object.assign(new Error(msg), { safeMessage: msg });
    }
    seen.set(name, file);
  }

  // Run pending migrations
  for (const { migration, name } of loaded) {

    if (appliedNames.has(name)) {
      continue; // Already applied
    }

    console.log(`Running migration: ${name}`);

    try {
      await client.query('BEGIN');
      await migration.up(client);
      await client.query('INSERT INTO _migrations (name) VALUES ($1)', [name]);
      await client.query('COMMIT');
      console.log(`Migration complete: ${name}`);
    } catch (err) {
      await client.query('ROLLBACK');
      // Only the migration name and error code are safe to print: database
      // messages can carry query values.
      throw Object.assign(new Error(`Migration failed (${name}): ${err.message}`), {
        code: err.code,
        safeMessage: `migration ${name} failed`,
      });
    }
  }
}

migrate().catch(err => {
  console.error('Migration failed:', (err && err.safeMessage) || '', safeError(err));
  process.exit(1);
});
