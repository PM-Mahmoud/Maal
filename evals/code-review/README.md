# Code review test set

This test set checks whether `/code-review` would have caught bugs that later needed a fix in HelloMaal. It holds 22 past bugs from 16 commits. The sources are the security fixes in HEL-230 to HEL-235, the manual audit fixes in HEL-177 to HEL-185, and the CodeRabbit findings in HEL-290 and HEL-291.

## How a case works

1. Start from the pull request that fixed the bug. Trace back with `git blame` to the commit that introduced it.
2. `build-case.sh <sha> <new-empty-dir> [REVIEW.md]` builds a small repository with two commits: the parent, then the introducing commit. The fix is not in it, so the reviewer cannot see the answer. The script removes `public/app/` and adds the current `CLAUDE.md` and `AGENTS.md`.
3. A fresh agent gets `reviewer-prompt.md` and runs the `/code-review` skill on `HEAD~1`, with the commit message as the spec.
4. A person reads the report and marks the case caught only if the report names the known bug.

`cases.json` lists each bug, its source, the introducing commit and the graded outcome of each arm. `results/<date>/<arm>-<commit>.md` holds the reports from each run. Some introducing commits are not on `main`: fetch one with `git fetch origin <sha>` first. The script refuses a destination that is not empty or sits inside the checkout, and deletes nothing outside the new directory.

## Results, 16 December 2026

Two arms, one run per commit. "Rules" adds the root `REVIEW.md`, and reran only the nine commits that had a miss.

| Case | Source | Baseline | With REVIEW.md |
|---|---|---|---|
| 2fa-passwordless-bypass | HEL-230 | caught | |
| tax-export-overshare | HEL-231 | caught | |
| otp-stored-plaintext | HEL-232 | caught | |
| webhooks-uncapped | HEL-234 | missed | caught |
| otp-lockout-locks-owner-out | HEL-235 | caught | |
| generic-table-unfiltered-writes | HEL-177 | caught | |
| household-add-without-consent | HEL-184 | caught | |
| checkout-session-replay | HEL-185 | caught | |
| downgrade-on-first-failed-payment | HEL-178 | caught | |
| oauth-state-not-enforced | PR #301 | caught | |
| admin-basic-auth-unlimited | PR #289 | caught | |
| referral-cap-race | PR #306 | caught | |
| recipient-cap-gmail-aliases | PR #288 | missed | caught |
| pending-grant-identity | PR #286 | missed | caught |
| otp-redeem-not-atomic | PR #305 | missed | caught |
| automation-rules-unbounded | PR #253 | missed | caught |
| recurring-date-rollforward | PR #265 | missed | caught |
| relationship-scan-quadratic | PR #262 | missed | caught |
| collab-email-regex | PR #248 | missed | caught (as a missing length cap) |
| extract-whitespace-regex | PR #258 | missed | caught |
| csv-import-non-string | PR #246 | missed | caught |
| revoked-session-restored | PR #261 | missed | caught |

- Baseline: 11 of 22 caught (50%, 95% interval about 31% to 69%).
- By source: 8 of 9 bugs found by Aikido or the manual audit were caught, but only 3 of 13 found by CodeRabbit.
- With `REVIEW.md`: all 11 misses were caught.

## Limits

- The rules were written from these same misses, so the second arm shows the rules can work, not how well they work on new bugs. Treat 22 of 22 as an upper bound.
- Each commit was reviewed once. Reviews vary between runs, so repeat runs are needed before trusting a single case.
- There are no clean commits in the set, so it does not measure false alarms. Each report also held about 20 to 30 other findings, many about style, and they were not checked.
- The current `CLAUDE.md` was applied to old commits, and the commit message stood in for the issue text.
- `d5653747` is very large, so the reviewer was pointed at the auth files only.
- HEL-233 (dependency upgrades) is not a case. No diff introduces an out-of-date dependency, so a diff reviewer cannot see it.

## Rerun

```bash
evals/code-review/build-case.sh 552b2d65 /tmp/cr/rules-552b2d65 REVIEW.md
```

Then give a fresh agent `reviewer-prompt.md` with `REPO`, `OUT` and `SCOPE` filled in, and grade the report against `cases.json`.
