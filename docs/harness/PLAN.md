# Plan

The current goal, the contract for each piece of work, and who owns what.
Every agent reads this file before it starts. Only the lead (the session that
splits the work) edits it.

## Goal

A working, secure, well-monitored HelloMaal app with a small attack surface,
Stripe out of sandbox, and an open-banking provider chosen for Smart Score
testing.

## Priorities (set by Mahmoud, 16 Dec 2026)

1. Migrate hosting from Render to DigitalOcean (see `docs/migration-digitalocean.md`).
2. Serve the app at app.hellomaal.com and create support.hellomaal.com.
3. Add more Cloudflare protection.
4. Read the TaleFin and Fiskil docs, connect sandbox data from both, and choose one.
5. Connect Stripe and leave sandbox after the tests pass.
6. Plan what comes next from the goals and the Linear backlog.

## Ownership

One writer per area. Everyone else reads, researches and reports.

| Area | Writer (branch or session) | Contract |
|------|----------------------------|----------|
| _example: `routes/billing.js`_ | _hel-123-stripe-live_ | _see HEL-123_ |

Remove a row when its PR merges.

## Contract template

Copy this for every piece of work handed to another agent:

```
TASK        what to find or build, one sentence
OUTPUT      the exact format the lead will merge
TOOLS       which tools and sources to use
BOUNDARY    what not to touch, what not to repeat
DONE WHEN   the check that ends the task
```
