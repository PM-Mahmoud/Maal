# Decisions

Choices made and why. Append only: add a new entry instead of editing an old
one, and point to the entry it replaces.

Format: `YYYY-MM-DD — decision — why — who decided`

- 2026-12-16 — The advisor's own model calls send the member's data as is; third-party tools that never need identifiers strip them with `lib/pii.js` — see CLAUDE.md "Model gateway" — Mahmoud
- 2026-12-17 — Adopt gstack (prefixed skills: `/gstack-review`, `/gstack-qa`, `/gstack-ship`, …) and the team-harness rules in CLAUDE.md, trialled on HelloMaal first. Codex outside reviews stay on — Mahmoud
- 2026-12-17 — Static media (bundle, fonts, images, about 5 MB) stays on the app with immutable cache headers behind the Cloudflare proxy, not in R2: a second deploy target buys nothing at this size. Vault files are encrypted in the app before they reach object storage (HEL-311) — Claude, pending Mahmoud's review
- 2026-12-17 — Vault files stay in Cloudflare R2 with the Oceania (oc) location hint rather than moving to DigitalOcean Spaces Sydney; R2 offers no Australian jurisdiction, so placement is best effort — Mahmoud
- 2026-12-17 — Cloudflare Free plan for hellomaal.com: DDoS, Free Managed Ruleset, custom rules, one burst rate limit, Bot Fight Mode off (it can't skip the Stripe webhook), Turnstile on sign-up instead. Revisit Pro when Stripe goes live — see docs/security/cloudflare-edge-plan.md — Mahmoud
- 2026-12-17 — The help centre at help.hellomaal.com is a static site in `help-site/` of the Maal repo, built by a dependency-free Node script from Markdown and served by Cloudflare Pages (free); no help desk tool or docs framework until about 20 tickets a week (HEL-214, closes the HEL-260 tool question) — Mahmoud chose static + Pages; folder and builder chosen by Claude
- 2026-12-18 — Refund policy: yearly payments (renewals included) refunded in full if asked within 14 days, membership ends on refund; no change-of-mind refunds on monthly payments or part months; mistaken charges refunded; Australian Consumer Law rights always apply. Published in the help centre (PR 375) and the Terms of Service `refunds` clause — Mahmoud
- 2026-12-18 — Agents no longer merge PRs: `gh pr merge` and the destructive git commands (`reset --hard`, `clean`, `restore`, `checkout --`, `stash drop`) are deny rules in `.claude/settings.json`, because every merge deploys and those commands cannot be undone. `bash scripts/check.sh` is the one definition of "passes" for agents, people and CI, and a Stop hook runs it before a turn that changed code can end — replaces the CLAUDE.md line that had agents merge once authorised — Mahmoud approved the plan, 18 Dec
- 2026-12-18 — CLAUDE.md holds rules with their reasons; subsystem descriptions moved to `docs/subsystems.md`, and AGENTS.md (out of date since June) is now a pointer to CLAUDE.md — from the Claude Code best-practices audit — Mahmoud approved the plan, 18 Dec
- 2026-12-19 — `git restore` moves from a deny rule to the agent guard, refining the first 2026-12-18 entry: the guard blocks forms that overwrite working files and allows `git restore --staged` — a deny rule cannot carry an exception, and unstaging is harmless — Mahmoud
- 2026-12-19 — `main` is protected by the "Protect main" ruleset: pull request required, both CI jobs required, no force pushes or deletion, no bypass. CI now starts on every PR and skips its work on docs-only changes, because a required check that never starts blocks the merge. Up-to-date branches are not required, to avoid re-merging every open PR — possible at no cost now the repo is public — Mahmoud
