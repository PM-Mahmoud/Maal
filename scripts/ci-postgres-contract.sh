#!/usr/bin/env bash
# CI: run the migrations twice and the database contract tests against one
# disposable PostgreSQL database. The contract tests reset `public`, so never
# point this at a real database.
#
# Env: DATABASE_URL, PGPASSWORD, EXPECT_PGVECTOR (true|false).
set -euo pipefail

case "$DATABASE_URL" in
  *@127.0.0.1:*|*@localhost:*) ;;
  *) echo "ci-postgres-contract: DATABASE_URL must be a local CI database." >&2; exit 1 ;;
esac

node migrate.js
node migrate.js
node scripts/ci-verify-knowledge-schema.js

# admin-metrics-db, goals-db, bank-balances-db and weekly-recap-db use the migrated schema, so they run before the suites that reset it.
for suite in admin-metrics-db goals-db bank-balances-db weekly-recap-db integrity-db collaboration-db stripe-events-db security-events-db \
             account-security-db db-role-db session-store-db app-sign-in-db; do
  echo "::group::npm run test:$suite"
  npm run --silent "test:$suite"
  echo "::endgroup::"
done
