#!/bin/bash
# build-case.sh <sha> <outdir> [review.md]  -> two-commit repo: base (parent) and head (introducing commit)
set -euo pipefail
[ -n "${1:-}" ] && [ -n "${2:-}" ] || { echo "usage: build-case.sh <sha> <new-empty-dir> [REVIEW.md]"; exit 2; }
sha=$1; out=$2; extra=${3:-}
src=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
for c in "$sha" "$sha^"; do git -C "$src" rev-parse --verify -q "$c^{commit}" >/dev/null || { echo "build-case: unknown commit $c (fetch it first)"; exit 2; }; done
# Resolve the rules file now: the script changes directory below.
if [ -n "$extra" ]; then
  [ -f "$extra" ] || { echo "build-case: no such file $extra"; exit 2; }
  extra=$(cd "$(dirname "$extra")" && pwd)/$(basename "$extra")
fi
# Never delete anything: the destination must be new or empty, and outside this checkout.
if [ -e "$out" ] && [ -n "$(ls -A "$out" 2>/dev/null)" ]; then echo "build-case: $out is not empty"; exit 2; fi
mkdir -p "$out"; out=$(cd "$out" && pwd)
case "$out/" in "$src/"*) echo "build-case: $out is inside $src"; rmdir "$out" 2>/dev/null || true; exit 2;; esac
cd "$out"; git init -q -b main
lay(){ find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +; git -C "$src" archive "$1" | tar -x; rm -rf public/app node_modules
  git -C "$src" show origin/main:CLAUDE.md > CLAUDE.md; git -C "$src" show origin/main:AGENTS.md > AGENTS.md
  if [ -n "$extra" ]; then cp "$extra" REVIEW.md; fi; git add -A; }
lay "$sha^"; git -c user.name=eval -c user.email=eval@example.invalid commit -q -m "base"
lay "$sha";  git -c user.name=eval -c user.email=eval@example.invalid commit -q -m "$(git -C "$src" log -1 --format=%B "$sha")"
echo "$(basename "$out"): $(git diff --shortstat HEAD~1 HEAD)"
