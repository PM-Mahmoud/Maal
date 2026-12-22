#!/usr/bin/env bash
# Builds dist/maal-guard.zip, the claude.ai plugin that carries the agent guard
# into cloud threads. See tools/maal-guard-plugin/README.md.
set -euo pipefail
cd "$(dirname "$0")/.."

work="$(mktemp -d)"
trap 'rm -r "$work"' EXIT
cp -R tools/maal-guard-plugin "$work/maal-guard"
cp .claude/guards/agent-guard.js "$work/maal-guard/scripts/agent-guard.js"

mkdir -p dist
rm -f dist/maal-guard.zip
(cd "$work" && zip -qr maal-guard.zip maal-guard)
mv "$work/maal-guard.zip" dist/maal-guard.zip
echo "Built dist/maal-guard.zip"
