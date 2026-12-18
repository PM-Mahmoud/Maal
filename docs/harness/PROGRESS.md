# Progress

What is done, in progress and blocked. Update it when work changes state, with
a link to the PR or Linear issue. Linear stays the source of truth for issues;
this file is the short view agents read before they start.

## In progress

- HEL-214: help.hellomaal.com static help centre in `help-site/` (draft PR, awaiting Mahmoud's wording review and the Cloudflare Pages project)
- HEL-311: encrypt Vault files before they reach R2; stays on R2 with the Oceania hint (Mahmoud, 17 Dec); check the current bucket was created with it
- Cloudflare edge protection plan (docs/security/cloudflare-edge-plan.md), applied after the nameserver move; Free plan chosen 17 Dec
- Team-harness rules and these files (this PR)
- HEL-309: stream advisor answers while the fact-check runs (draft PR, awaiting Mahmoud)
- Sentry error monitoring for server, worker and browser, with PII and financial data scrubbing (draft PR, awaiting Mahmoud's Sentry account and DSN)

- HEL-283: app on a least-privilege database role. Code was already in main; follow-up PR closes the erasure_log write gap and rewrites the DEPLOY.md runbook. Waiting on Mahmoud to create the `maal_app` role in Neon and set the host variables (before or at the DigitalOcean move)

## Blocked

_none_

## Done (last 2 weeks)

_add entries as PRs merge; prune older ones_
