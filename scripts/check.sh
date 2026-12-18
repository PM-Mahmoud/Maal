#!/usr/bin/env bash
# scripts/check.sh: the one definition of "the checks pass".
#
# Run by people (`bash scripts/check.sh`), by CI (.github/workflows/ci.yml) and
# by the agent Stop hook (.claude/guards/on-stop.sh), so all three agree.
# It needs no database and no secrets, and takes about a minute. Slower checks
# (PostgreSQL contract tests, route smoke) stay in CI.
#
# Every check runs even if an earlier one fails. The last lines list what
# failed, and the exit code is 1 if anything did.

set -u
cd "$(dirname "$0")/.." || exit 1

failed=()

run() {
  local name="$1"
  shift
  echo "== $name"
  if ! "$@"; then
    failed+=("$name")
  fi
}

# A fresh clone or worktree has no dependencies yet.
if [ ! -d node_modules ]; then
  run "install root dependencies" npm ci --ignore-scripts --no-audit --no-fund
fi
if [ ! -d client/node_modules ]; then
  run "install client dependencies" npm --prefix client ci --ignore-scripts --no-audit --no-fund
fi

run "every test file is in the npm test chain" node scripts/check-test-chain.js
run "deterministic tests (npm test)" npm test
run "EJS views render (scripts/render-test.js)" node scripts/render-test.js
run "client types (tsc --noEmit)" npm --prefix client run typecheck

echo
if [ "${#failed[@]}" -eq 0 ]; then
  echo "check.sh: all checks passed."
  exit 0
fi

echo "check.sh: ${#failed[@]} check(s) failed:"
for name in "${failed[@]}"; do
  echo "  - $name"
done
exit 1
