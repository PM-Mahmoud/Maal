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
- Claude Code set-up from the best-practices audit: deny rules, `scripts/check.sh`, Stop hook, verify skill, CODEOWNERS, leaner CLAUDE.md (draft PR, awaiting Mahmoud). Still his to do: branch rules on `main` (needs a paid GitHub plan) and `/doctor prompt-audit`
- HEL-312: How to cancel guide on Recurring (`shared/cancel-guide.json`, 68 merchants checked 20 Dec 2026). PR awaiting Mahmoud; re-check entries quarterly
- HEL-195: logos. Server half (logo.dev proxy, shared cache, `/api/v1/logos`) in a loop PR awaiting Mahmoud; screen half in a child issue
- HEL-319: SSH and DigitalOcean account hardening checklist in the migration runbook (loop PR, awaiting Mahmoud)

- HEL-283: app on a least-privilege database role. Code was already in main; follow-up PR closes the erasure_log write gap and rewrites the DEPLOY.md runbook. Waiting on Mahmoud to create the `maal_app` role in Neon and set the host variables (before or at the DigitalOcean move)
- HEL-350: refined liquid glass look across the signed-in app (`client/src/glass.css`, floating header, notices top right). PR awaiting Mahmoud
- HEL-345: three findings from the 22 Dec security test (proxy trust, admin 404, cookie check). PR awaiting Mahmoud
- Vault and Estate planning faults from the 23 December test: created version kept apart from edits, backup for a partner's share, relatives rechecked, English letters asked for, yearly review email. PR awaiting Mahmoud; its migration needs his review
- Final homepage wording across the site, app, help centre and legal pages, with a moving card per product and a new film. Live 22 Dec 2026 (#446)
- HEL-352: unsubscribe link for waitlist emails, and the confirm, score and invite emails on the shared template. Live 22 Dec 2026 (#447)
- HEL-356: admin page to preview, test and send the update, reminder and opening emails to the whole waitlist. PR awaiting Mahmoud; its migration needs his review

- New HelloMaal Score: one formula everywhere, missing details left out, points only for real changes (docs/score-method.md). PR awaiting Mahmoud
- HEL-75: bank feed connect screen, balances in net worth, imports in the web service and renewal emails, off by default. PR awaiting Mahmoud; not yet tried against the real sandbox. Fiskil is the provider for now; TaleFin's code is removed
- HEL-357: homepage sample figures and film corrected, and the homepage redesigned to match the app. PR awaiting Mahmoud

- Financial profile moved into Financial health, with one guided flow (`health/details/`). Live 22 Dec 2026 (#454, #455)
- Financial health decluttered: every score part lists the figures behind it and each one opens to edit. PR awaiting Mahmoud
- HECS-HELP typed in Financial health now counts in net worth on Home, the daily history, the shared summary and Forecast, once (`shared/debt-kind.mjs`). PR awaiting Mahmoud
- HEL-375: HelloMaal AI and its fact-check go by what the member says over the saved profile and memory; seven eval cases. PR awaiting Mahmoud
- HEL-377: 13 advisor facts from the 23 Dec benchmark (super on overtime, wash sales, Division 296, NSW pets and wills, student and newborn payments). PR awaiting Mahmoud
- HEL-359: HECS-HELP repayments count in the score's debt part, and the free score asks about HECS-HELP. PR awaiting Mahmoud, after HEL-358
- HEL-361: 15 faults from the 23 Dec Zakat and services test fixed (drafts per member, super counted once, no result with a price missing, reminders, replace check, credit score waitlist on the server). PR awaiting Mahmoud
- Website faults found while matching the iPhone app: Vault file names, signed-will dates, goals and split purchases, forecast dependants, chart dates, unit prices, super names, currencies, watch limit. PR awaiting Mahmoud
- Home and Accounts faults from the 23 Dec test: one reader for typed amounts (`shared/typed-money.mjs`), one place that builds hand-added accounts (`shared/manual-account.mjs`), weekly recap and phone fixes. Live 24 Dec 2026 (#472)
- HEL-372: the score, cash runway, daily summary email and HelloMaal AI leave out accounts with "Include in spending" off, like Spending does. PR awaiting Mahmoud
- HEL-363: 13 faults from the 23 Dec Settings and notifications test fixed (log-in code limit, security emails, email opt-outs, inbox, reset, unsaved changes, daily summary email). PR awaiting Mahmoud
- HEL-75: Fiskil sandbox connection (consent check, webhooks, daily refresh, consent withdrawal), switched off. Disconnecting confirmed in the sandbox; Mahmoud reviewed the provider_end_users migration on 24 Dec. PR 479 ready to merge
- Forecast and Goals: 26 faults from the 23 Dec end-to-end test (amount fields, debt paydown, home sales, unsaved changes, shared and removed accounts). PR awaiting Mahmoud
- Spending test round: 28 faults in transactions, import, rules, budget, recurring, reports and the Home spending cards. PR awaiting Mahmoud
- 10 faults from the 23 December sign up and membership test: one membership per member, cancellations made on Stripe's page, monthly/yearly switch, two-step log-in with Google, unfinished sign-ups, members without a password. PR awaiting Mahmoud
- HEL-367: faults from the 23 Dec Investments, Market watch and Equity test fixed (menu freeze, grant dates, typed prices, Accounts and Holdings agree, crypto pages, growth without added holdings, company rename and delete). PR awaiting Mahmoud
- HEL-365: Zakat asks for the member's share of each joint account and leaves out a partner's. PR awaiting Mahmoud
- Financial health and score faults from the 23 Dec test: one net worth on every page, removed partner's income, super cap and HECS-HELP steps, free score answers and smaller ones. PR awaiting Mahmoud
- HEL-370: faults from the 23 Dec HelloMaal AI test fixed (Stop, lost questions, figures given to the AI, net worth chart, monthly limit, phone question box, tables and links). PR awaiting Mahmoud
- HEL-373: forecast events dated 2026 keep working after 1 January 2027. PR awaiting Mahmoud, best merged before New Year
- Four faults from the 24 Dec signed-in check of the live site: HelloMaal AI mentioning a tool error, "$0" on Accounts while loading, the score notice, and "On track" on goals with nothing saved. PR awaiting Mahmoud
- HEL-374: the advisor no longer refuses an answer that quotes official pages, reviewed figures or the member's own data. PR awaiting Mahmoud
- HEL-379: Add to Dashboard in the AI chat shows the widget on an open Home at once and links to it. PR awaiting Mahmoud
- HEL-380: in the will builder, a new person gets the remaining share automatically. PR awaiting Mahmoud
- HEL-382: 18 advisor facts from the 25 Dec benchmark (inherited shares, clearance certificates, granny flats, sunset clauses, OS-HELP, write-offs, disaster payments and more). PR awaiting Mahmoud
- Welcome questions: two new steps that save to the Financial profile, answers counted in admin, and a message when an answer doesn't save. PR awaiting Mahmoud
- HEL-75: scheduled payments and direct debits from the bank on Spending › Recurring (PR 495, new table `bank_payment_plans`). Scheduled payments checked against sandbox rows; direct debits not, because the sandbox has none
- HEL-75: a bank's accounts and balances are saved before its transactions, which are now read in one request for all accounts, because the sandbox can take over a minute to answer the first request for one account. PR awaiting Mahmoud
- HEL-75: four faults seen with the live sandbox bank. Money paid onto a connected loan or card no longer counts as income, the recurring summary totals the income to come, names lose bank reference numbers, and income icons show in dark mode. PR 506, merged 25 Dec
- HEL-75: faults seen in the live test account: account names in Transactions, income filed under shops, missing shops, scheduled payments beside January's total, history for connected accounts and before the first balance, logo lookups that sent descriptions, and transfers to other people missing from spending. PR awaiting Mahmoud
- Paywalled pages are locked from the first paint and load none of their data (they used to show, then lock). PR awaiting Mahmoud
- HEL-381: `/signup` points people without an invite to the waitlist before the form. PR awaiting Mahmoud
- HEL-376: 13 advisor facts from the 24 Dec benchmark, and the stamp duty calculator knows a new first home (nil in QLD and SA). PR awaiting Mahmoud
- When another member signs in on the same browser, older tabs hide at once and go to the log-in page, and the server refuses their loads and saves. PR awaiting Mahmoud

## Blocked

_none_

## Done (last 2 weeks)

_add entries as PRs merge; prune older ones_
