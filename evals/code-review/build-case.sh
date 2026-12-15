#!/bin/bash
# build-case.sh <sha> <outdir> [review.md]  -> two-commit repo: base (parent) and head (introducing commit)
set -e
[ -n "$1" ] && [ -n "$2" ] || { echo "usage: build-case.sh <sha> <new-empty-dir> [REVIEW.md]"; exit 2; }
sha=$1; out=$2; extra=$3; src=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
rm -rf "$out"; mkdir -p "$out"; cd "$out"; git init -q -b main
lay(){ find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +; git -C $src archive $1 | tar -x; rm -rf public/app node_modules
  git -C $src show origin/main:CLAUDE.md > CLAUDE.md; git -C $src show origin/main:AGENTS.md > AGENTS.md; [ -n "$extra" ] && cp "$extra" REVIEW.md; git add -A; }
lay $sha^; git -c user.name=eval -c user.email=eval@example.invalid commit -q -m "base"
lay $sha;  git -c user.name=eval -c user.email=eval@example.invalid commit -q -m "$(git -C $src log -1 --format=%B $sha)"
echo "$(basename $out): $(git diff --shortstat HEAD~1 HEAD)"
