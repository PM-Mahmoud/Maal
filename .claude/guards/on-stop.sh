#!/usr/bin/env bash
# Maal Stop hook: an agent cannot end a turn that changed code until
# scripts/check.sh passes. Wired up in .claude/settings.json.
#
# Exit codes Claude Code understands for a Stop hook:
#   0  the turn may end
#   2  the turn may not end; stderr is shown to the agent, which keeps working
# Anything else reads as a broken hook, so every path here ends in 0 or 2.
#
# It lives in .claude/guards/, not .claude/hooks/: scripts/install-hooks.js
# copies everything in .claude/hooks/ into .git/hooks/.
#
# The hook is skipped when there is nothing to check:
#   - no code has changed against origin/main (a question, or docs only), or
#   - the checks already passed on exactly this state of the checkout.
# After three failed tries in a row it lets the turn end with a visible
# message, so a check that cannot pass here does not trap the session. CI runs
# the same script, so failing code still cannot merge quietly.

cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}" 2>/dev/null || exit 0
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 0
[ -f scripts/check.sh ] || exit 0

# State is kept in this checkout's own git directory: every worktree has its
# own, it is never committed, and parallel sessions do not share it.
state_dir="$(git rev-parse --absolute-git-dir 2>/dev/null)" || exit 0
passed_file="$state_dir/maal-check.passed"
tries_file="$state_dir/maal-check.tries"
log_file="$state_dir/maal-check.log"

# Files changed in this checkout: uncommitted work plus commits not on main.
base="$(git merge-base HEAD origin/main 2>/dev/null || git rev-parse HEAD 2>/dev/null)"
changed="$(
  {
    git diff --name-only "$base" HEAD 2>/dev/null
    git status --porcelain 2>/dev/null | sed 's/^...//; s/^.* -> //'
  } | sort -u
)"

# Markdown and docs/ cannot break a check, so they do not trigger one.
code_changed="$(printf '%s\n' "$changed" | grep -v -E '^$|\.md$|^docs/' || true)"
if [ -z "$code_changed" ]; then
  rm -f "$tries_file"
  exit 0
fi

# One line that changes whenever the checkout's content changes.
fingerprint="$(
  {
    git rev-parse HEAD
    git status --porcelain
    git diff HEAD
    # New files are not in `git diff HEAD`, so hash their content as well.
    git ls-files --others --exclude-standard -z | xargs -0 cksum
  } 2>/dev/null | cksum
)"
if [ -f "$passed_file" ] && [ "$(cat "$passed_file")" = "$fingerprint" ]; then
  exit 0
fi

if bash scripts/check.sh > "$log_file" 2>&1 < /dev/null; then
  printf '%s\n' "$fingerprint" > "$passed_file"
  rm -f "$tries_file"
  exit 0
fi

# Still failing after three tries: let the turn end, and say so.
echo try >> "$tries_file"
if [ "$(wc -l < "$tries_file")" -ge 3 ]; then
  rm -f "$tries_file"
  echo '{"systemMessage": "scripts/check.sh is still failing after three tries. The work is NOT verified: run bash scripts/check.sh before trusting it."}'
  exit 0
fi

# Show the agent what failed, and send it back.
{
  echo "scripts/check.sh failed. Its last lines:"
  tail -n 80 "$log_file" | tail -c 8000
  echo
  echo "Fix the cause and finish again. If a check is wrong, or needs something you cannot reach, do not work around it: say what is blocking you."
} >&2
echo "Checks failed"
exit 2
