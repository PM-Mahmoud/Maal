#!/bin/sh
# Container entry point for local Docker (Stage 0): run migrations the same
# way Render's build does, seed the sample member, then start the server.
set -e
npm run migrate
node scripts/seed-local.js
exec npm start
