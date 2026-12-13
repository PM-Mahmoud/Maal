#!/usr/bin/env node
'use strict';
// Reports whether the role behind DATABASE_URL is least-privilege (HEL-283).
// Read-only. Exit 0 when it is, 1 when it can do more than read and write
// rows, 2 when the check could not run. Prints no connection details.
const { Pool } = require('pg');
const { databaseSsl } = require('../db/ssl');
const { inspectRole } = require('../lib/db-role');
const { safeError } = require('../lib/safe-log');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is not set.');
    return 2;
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: databaseSsl(process.env.DATABASE_URL), max: 1 });
  try {
    const result = await inspectRole(pool);
    if (result.leastPrivilege) {
      console.log('OK: the app database role can read and write rows only.');
      return 0;
    }
    console.log('NOT least-privilege. The app database role:');
    for (const reason of result.reasons) console.log(`  - ${reason}`);
    console.log('See "Database roles" in DEPLOY.md.');
    return 1;
  } catch (error) {
    console.error('Could not inspect the database role:', safeError(error));
    return 2;
  } finally {
    await pool.end().catch(() => {});
  }
}

main().then((code) => process.exit(code));
