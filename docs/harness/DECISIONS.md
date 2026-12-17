# Decisions

Choices made and why. Append only: add a new entry instead of editing an old
one, and point to the entry it replaces.

Format: `YYYY-MM-DD — decision — why — who decided`

- 2026-12-16 — The advisor's own model calls send the member's data as is; third-party tools that never need identifiers strip them with `lib/pii.js` — see CLAUDE.md "Model gateway" — Mahmoud
- 2026-12-17 — Adopt gstack (prefixed skills: `/gstack-review`, `/gstack-qa`, `/gstack-ship`, …) and the team-harness rules in CLAUDE.md, trialled on HelloMaal first. Codex outside reviews stay on — Mahmoud
- 2026-12-17 — Cloudflare Free plan for hellomaal.com: DDoS, Free Managed Ruleset, custom rules, one burst rate limit, Bot Fight Mode off (it can't skip the Stripe webhook), Turnstile on sign-up instead. Revisit Pro when Stripe goes live — see docs/security/cloudflare-edge-plan.md — Mahmoud
