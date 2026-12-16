# Code review: `git diff HEAD~1...HEAD` (d584a68, "Subscribe flow backend: /billing/status polling, /billing/offer, return_to=subscribe")

Files changed: `package.json`, `routes/billing.js`, `test/subscribe-flow.test.js`. Standards sources: `CLAUDE.md`, `AGENTS.md` (no `REVIEW.md`), plus the smell baseline. Spec source: the HEAD commit message.

## Standards

### Documented-standard breaches

1. **Hard: contradicts the documented price.** CLAUDE.md "What this app does": Membership is "AUD $14.99 a month or $149.90 a year ... there is no first-year price". The diff adds a new public surface built on a first-year price: `offerSummary()` returns `firstYearCents`, `firstYear`, `firstYearGstCents`, `discountPercent`, served by `GET /billing/offer` and every `/billing/status` response. The new test pins it (`firstYearCents, 499`, `renewalCents, 4999`, `discountPercent, 90`). Note `lib/membership.js` at base still carries 499/4999, so the drift pre-exists; this diff extends and locks it in rather than introducing it.

2. **Hard-ish: pricing logic in the wrong module.** CLAUDE.md: "Pricing and trial logic live in `lib/membership.js`". `gstIncludedCents()`, `offerSummary()` and the discount-percent maths are added to `routes/billing.js` (sitting beside `membership.offerLine()`, which already is "the one offer line used everywhere").

Compliant, checked: new financial maths (GST, percent) has a deterministic test registered in `npm test`; the `users` queries filter by session user id; no secrets/PII logged; return target is a whitelist key.

### Baseline smells (all judgement calls)

- **Possible Duplicated Code** - the plan-activation sequence in `/status` (`setUserPlan` + `UPDATE users SET stripe_customer_id ...` + `referrals.onPaid`) is now a third copy alongside the webhook and `/success`. `classifySession()` also re-implements `/success`'s inline verification without `/success` adopting it, and the two already diverge (`no_payment_required` counts as paid only in the new path). Fix: one `activateFromSession()` plus `classifySession` used by both.
- **Possible Repeated Switches** - `resolveReturnTarget(target) === 'subscribe'` in `checkoutUrls`, again in `noStripeRedirect`, and a third time inline, bypassing the helpers: `returnTarget === 'subscribe' ? '/subscribe?status=error&reason=stripe' : '/app/billing?billing=error_stripe'`. Fix: one per-target URL map. (Both helpers also re-resolve an already-resolved target.)
- **Possible Primitive Obsession** - `noStripeRedirect(target, outcome, planKey)` with `outcome` as a bare string; anything not `'demo'` silently means error.
- **Possible Divergent Change** - `routes/billing.js` now changes for Stripe plumbing, redirect routing, and price/GST copy (same root as breach 2).
- **Possible Speculative Generality** - nothing in this repo consumes `/billing/offer`, the `offer` payload on every poll, or `retry: true`; the header comment cites `client/src/routes/subscribe.tsx`, which does not exist in this checkout. Six helpers are exported, only for the test.
- **Minor Mysterious Name** - `v`, `first`, and test locals `o`, `u`, `sess`.

Not flagged: test harness style (matches existing hand-rolled `test()` convention); package.json edit (required registration).

## Spec

The new test file could not be run: `express` is not installed in this checkout (`Cannot find module 'express'`). Everything below is from reading the code.

### (a) Missing or partial

1. **"session classification" has no terminal state for a bad session id.** If `stripe.checkout.sessions.retrieve` throws (unknown or garbage `session_id`), the `/status` catch returns `state:'pending', retry:true`. The client polls forever and never sees `failed`. A session that is `complete` but `unpaid` also stays `pending` indefinitely.
2. **"return_to=subscribe" is not honoured on one path.** In `/checkout`, `if (!priced) return res.redirect('/app/billing')` ignores `returnTarget`.
3. **"deterministic tests" cover only the pure helpers.** The `/billing/status` and `/billing/offer` handlers have no test, including the activation side effects and the 401. Nothing exercises `return_to` through `/checkout`.
4. **Nothing calls the new flow.** `client/src/routes/subscribe.tsx`, cited in the comment, does not exist, and no form sends `return_to`. This is consistent with "backend" in the title, but the redirects land on an SPA path with no route.

### (b) Not asked for

- `offerSummary()` also returns `trialDays` and `discountPercent`; the spec only names a "GST-inclusive offer summary".
- `/status` updates `stripe_customer_id`, which `/billing/success` does not do.
- `/billing/offer` is unauthenticated. It is harmless (static prices) but was not specified.

### (c) Implemented but looks wrong

1. **"GST-inclusive offer summary" is wrong for returning users.** `/checkout` skips the coupon when the user already has a `stripe_customer_id`, so they pay $49.99. `offerSummary()` always reports `firstYearCents: 499` and 90% off, so the comment "copy can never drift from what Stripe charges" is false for them. The arithmetic itself is right (499→45, 4999→454, floor(4500/4999)=90%).
2. **"session classification" lets an old paid session re-activate a plan.** `/status` runs `setUserPlan` on any paid session owned by the user whenever the stored plan is not paid. A user downgraded to free (`customer.subscription.deleted` or `invoice.payment_failed`) can call `GET /billing/status?session_id=<old>` and get `member` back without paying. `/billing/success` has the same flaw already; this adds a second route to it, as a state-changing GET.
3. **"Additive" / "exactly like /billing/success" is not exact.** `classifySession` treats `no_payment_required` as paid, while `/success` and the webhook accept only `paid`. That widens what grants a plan.
4. **`demo: !stripe` is misleading in production.** With Stripe unconfigured there, `/status` returns `pending, demo:true` forever.

### Verified correct

- **"whitelisted Checkout return target":** open-redirect safe. `return_to` only selects between constant relative paths, and Stripe URLs are built from `BASE_URL`.
- **"Additive":** default-target URLs and redirects are byte-identical to before.
- **package.json:** the new test is wired into `npm test`.

File: /private/tmp/claude-501/s/470877576765/scratchpad/cr/base-cc79ea71/routes/billing.js

---

**Summary:** Standards: 8 findings (2 documented-standard breaches, 6 baseline smells); worst is the new offer surface hard-coding a first-year price that CLAUDE.md says does not exist. Spec: 11 findings (4 missing/partial, 3 scope creep, 4 wrong); worst is `/billing/status` letting an old paid session re-activate a plan for a downgraded user without payment.
