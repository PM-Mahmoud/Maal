#!/usr/bin/env bash
# CI: decide whether a pull request changes anything the tests cover.
#
# Reads changed file paths on stdin, one per line, and prints `true` or `false`.
# A change is docs-only when every path is Markdown, a .docx or under docs/;
# anything under content/ counts as code, because the app serves it.
# Unsure means `true`: an empty list or a blank path runs the full checks.
set -euo pipefail

seen=0
while IFS= read -r path || [ -n "$path" ]; do
  seen=1
  case "$path" in
    '') echo true; exit 0 ;;
    content/*) echo true; exit 0 ;;
    docs/*|*.md|*.docx) ;;
    *) echo true; exit 0 ;;
  esac
done

if [ "$seen" -eq 0 ]; then echo true; else echo false; fi
