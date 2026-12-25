# Progress

Only what GitHub and Linear can't show: work spread over several PRs, steps waiting on a
person outside the code, and checks that come round again. Read it before you start.

- **PRs in progress or waiting:** `gh pr list`. Don't add a line here for a PR.
- **What shipped:** the merged PRs, and `git log`.
- **Issues:** Linear is the source of truth.

Remove a line when it is finished. The `upkeep` skill's `docs` job checks this weekly.

## Work spread over several PRs

- HEL-75: bank connections through Fiskil. The connection, connect screen, balances,
  scheduled payments and background imports are merged and switched off by default. Tried
  against the sandbox; direct debits couldn't be, because the sandbox has none.
- HEL-59: move the app to an Australian host (`docs/migration-digitalocean.md`).
- HEL-383: the advisor still brings up saved profile details, and the eval judge marks some
  right answers wrong, so the advisor evals have failed on `main` since 24 Dec 2026.

## Waiting on a person

- Will builder clause wording needs a lawyer's check (decision of 24 Dec 2026).
- Decisions marked "pending review" in [DECISIONS.md](DECISIONS.md) are in use but not yet
  confirmed by Mahmoud.

## Comes round again

- Cancel guide (`shared/cancel-guide.json`): re-check the entries each quarter. Last checked
  20 Dec 2026.
- Tax and super constants: reviewed against the ATO each July; `test/au-constants.test.js`
  fails until it is done.
- Moving any store or database: check the current R2 bucket keeps its Oceania location hint
  (HEL-311).
