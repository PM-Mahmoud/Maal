# Review rules

Rules for reviewing a change to HelloMaal, for people and for review agents.
They add to the Engineering rules in [CLAUDE.md](CLAUDE.md). Each rule comes
from a bug that shipped and was found later by a scanner; the eval in
[evals/code-review/](evals/code-review/README.md) replays those bugs.

Report a breach of any rule below as Important, with the file and line and a
concrete way it fails. These are not style points. Check every rule against
every changed route, query and parser, including code the diff only moves.
When a breach is one instance of a pattern, say where else the pattern occurs.

Skip lockfiles, the generated bundle in `public/app/`, and anything CI already
checks (tests, types, the secret scan, the migration guard): a red check says
it better.

Style and naming are a Nit. Report five of those at most.

## 1. Cap what one account can create or trigger

Anything a user can create (webhooks, rules, tokens, invites, uploads) needs a
per-account cap, and anything one event fans out to needs a bound on count and
payload size. Enforce the cap in the same SQL statement or lock as the insert,
so parallel requests cannot pass it. A new table or endpoint with no cap is a
finding.

## 2. Bound the work one request can cause

Look at every loop, regex and parser that runs on user-supplied data:

- A loop that steps until it reaches a user-supplied date or number (rolling a
  date forward one period at a time) needs direct arithmetic or an iteration
  cap.
- Nested loops or repeated scans over a user-sized list are quadratic. Ask
  what happens with 10,000 rows of the same value.
- A regex with nested or adjacent quantifiers over user text (`\s+$`,
  `[ \t]+\n`, `(a+)+`, an email pattern) can backtrack badly. Cap the input
  length first or use a linear scan.
- Cap length before hashing, parsing or storing.

## 3. Check-then-act must be one step

Redeeming a one-time code or token, spending a quota, taking the last place
under a cap, granting a reward: if the check and the write are separate
statements, two requests can both pass. Require one `UPDATE`/`DELETE …
RETURNING`, or a lock held across both. Apply this to every sign-up path that
shares the cap (email and Google).

## 4. Validate the type of every input field

`req.body` and `req.query` fields can be arrays, objects, numbers or missing.
A field must be checked as a string (or the expected type) and length-capped
before `.trim()`, `.toLowerCase()`, hashing, regex or parsing. The failure
must be a 400, never a 500.

## 5. Every door to the same secret gets the same guard

- A rate limit or lockout on one way of checking a credential must cover every
  other way (form, JSON API, Basic auth, OAuth callback, emailed code).
  A limiter that is imported but not applied counts as missing.
- Every sign-in path must demand the same factors as the strictest one
  (password before a 2FA account's emailed code, verified email, lockout).
- Throttle and lockout keys must be canonical: lower-case the email and fold
  aliases (Gmail dots, `+tags`, googlemail.com) so one inbox is one key.
- A lockout keyed only on the account lets a stranger lock the owner out.
  Key it on account and network, with a higher account-wide ceiling.
- OAuth `state` must be a non-empty string equal to the stored value, and
  must be cleared before the code is exchanged.

## 6. Do not reveal people to each other before they agree

A pending invite, grant or membership must not return the other person's user
id, name or email, and must not show whether an address has an account. Adding
someone to anything shared needs their acceptance first.

## 7. Scoped access is an allow-list

An export or shared view for a limited scope (tax export, documents only)
must name the tables and columns it returns. Starting from the full export
and removing things is a finding, and so is a scope check that falls through
to a broader branch.

## 8. Revoked means revoked

After a session, token or grant is revoked or expires, no later write may
bring it back. Session stores that upsert on save will recreate a destroyed
session from a request that was already in flight; saves after creation must
be update-only.

## 9. Billing state comes from Stripe's current state

Do not grant or restore a plan from an old Checkout session id. Do not
downgrade on the first failed payment. Do not acknowledge a webhook with 200
when the secret is missing or the event was not applied.
