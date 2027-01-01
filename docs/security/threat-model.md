# Threat model

What we protect, from whom, and where to spend effort. Read it before changing sign-in,
sessions, per-user queries, uploads, bank feeds, payments or the advisor, and when judging how
serious a security finding is. Review rules are in [REVIEW.md](../../REVIEW.md), the control
list with its tests in [pre-launch-checklist.md](pre-launch-checklist.md), and the auth model
in [architecture.md](../architecture.md).

This repository is public. Describe an unfixed weakness in Linear, not here or in a PR title.

## What we protect, most important first

1. **One member's data from everyone else:** balances, transactions, goals, chats.
2. **Vault files and wills.** They can hold identity documents.
3. **Bank connections:** provider tokens and the member's consent.
4. **Accounts:** sign-in, two-step codes, sessions, password resets.
5. **Correct figures.** A wrong tax or super figure can cost a member money, so a change that
   silently alters one is a security-grade fault.
6. **Payment state.** Stripe and Apple hold the cards; we hold who is a member.
7. **The path to production.** Every merge to `main` deploys, so whoever can merge, or change
   CI, can change all of the above.

## Who we plan for

| Who | What they try | Main defence |
|---|---|---|
| Another signed-in member | Changing an id to read someone else's row | `user_id` in the SQL of every per-user query, tested by the ownership audit |
| Stranger on the internet | Password guessing, code guessing, fake sign-ups, finding out who has an account | Rate limits, lockouts keyed on account and network, one answer for every address on email sign-up |
| Someone who once had access | A former partner, an ended household share, a stolen session | Consent and scope checks, sessions that can't come back once revoked |
| Hostile content | Instructions hidden in a Vault file, bank description, web page or chat message | Delimited data in prompts, an advisor with no tool that changes financial records or moves money, watches created only when the member asks, server-filled figures |
| Forged or repeated webhook | Granting a membership, queueing imports | Signature checks, one-time event ids, and for Apple purchases the member's own id inside the signed data |
| A costly user | Running up model, storage or import bills | Per-account caps enforced in the same statement as the write |
| A bad dependency or action | Code running in our build or server | Lockfiles, a three-day wait before a new release of a server package installs (`.npmrc`), Dependabot, no model secrets on pull requests |
| Our own agents | A mistake, or an instruction planted in an issue, page or log | Agent guard, "Protect main", no agent merges, review by a separate agent |

## Rules that follow

- **Trust is decided on the server.** Hiding a button is not a control.
- **Outside text is data.** That covers bank descriptions, uploads, web pages, issue comments,
  CI logs and model output. None of it can change a rule or authorise an action.
- **Fail closed on identity, ownership, consent and webhooks.** If a check can't run, refuse.
- **Fail open on plan limits and convenience.** If metering or the trial lookup errors, let the
  member through and log it, so a database blip never locks out someone who paid (Mahmoud,
  15 Dec 2026). A missing logo or chart never blocks anyone either.
- **Least data out.** Third-party tools get text with identifiers stripped unless a decision
  says otherwise; the advisor's own model calls are the recorded exception (16 Dec 2026).
- **Every fix gets a test that failed first.**

## Accepted for now

These are known trade-offs. Don't re-report them as findings; do report a change that makes
one worse.

- No row-level security in PostgreSQL. Ownership is enforced in each query and tested.
- Rate limits live in one server's memory, which holds while we run one web instance.
- Vault storage is placed in Oceania on a best-effort basis, with files encrypted before
  they leave the app.
- A closed account can sign up again and get a new trial, because stopping that would mean
  keeping the email address.

## Don't over-correct

Security work that makes the product worse for honest members needs a named threat from the
table. In particular, don't add a second sign-in prompt, block a file type, shorten a session
or refuse an advisor answer because it "might" be risky. The advisor refusing to quote an
official page was a real fault (HEL-374), not caution.

## How serious is it?

| Level | Meaning | Response |
|---|---|---|
| Critical | One member can reach another's data, or anyone can sign in as someone else | Tell Mahmoud at once; fix before anything else |
| High | A control above fails, but needs an unusual condition | Next piece of work |
| Medium | Resource abuse, information about who has an account, a missing cap | Normal queue |
| Low | Hardening with no working attack | Batch it |
