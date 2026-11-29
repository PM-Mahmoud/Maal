# Estate planning (redesign session 4, part E)

Linear: HEL-160 (pilot) to HEL-168.

**Product decision (Mahmoud, 2026-11-30):** Maal builds a **draft legal will** in the app from
the user's answers, and, with the user's explicit consent, sends it from our backend to a
licensed will provider we partner with. The provider reviews it and prepares the final will;
the user signs it with two witnesses and uploads the signed copy. Everything happens inside
Maal. The partner is never named anywhere (public repo).

Label used everywhere the draft appears: **"Draft will — not valid until reviewed by our will
provider and signed with two witnesses"**. Legal line beside the mandatory Maal disclaimer:
"Maal does not provide legal advice; your will is prepared and reviewed by our licensed partner."

## Routes

| Route | What |
|---|---|
| `/app/services/estate-planning` | No plan: photo hero + three plan cards. With a plan: header tabs Overview / Summary / Community / Documents (`?tab=`). |
| `/app/services/estate-planning/plan?step=…` | Full-screen wizard (fixed overlay over the app shell): Back, Maal logo, Save and close, Support. |

## Screens

**Landing (HEL-160)**: hero "*Protect* your family with an estate plan", "Find your plan"
scrolls to three glass cards: Simple will, Will with guardians, Will with a testamentary trust.
Prices come only from `PLAN_PRICES` in `lib/estate-plan.js` (placeholders, filled in by the
coordinator); null shows "Price confirmed before you send".

**Overview tab**: submission status card (timeline Draft → Submitted → In review → Ready to sign
→ Signed, with "Changes requested" as a detour, and what happens next at each step). Draft:
"Send to our will provider" (consent step). Ready to sign: signing instructions (two adult
witnesses who are not beneficiaries or their partners, all present together, state note kept
general) + Upload signed copy. FAQ carousel.

**Summary tab (HEL-166)**: Your plan (Change plan), Assets (estimated value of selected assets,
stacked bar Cash / Investments / Property / Other in category colours, rows with
`InstitutionLogo`, Edit, Add asset → `/app/assets`), super note, then Basic info, Executors and
guardians, Distributions, Instructions, each with Edit (→ wizard step).

**Community tab (HEL-167)**: person cards (you, executors, backups, guardians, beneficiaries)
with role line and contact line; "Add contact info" dialog (email, +61 phone, relationship)
with inline validation. Contact details are never logged.

**Documents tab (HEL-160, HEL-168)**: status strip; pending-changes banner with Update
documents; generating state; "Signed will" row (Not signed / Signed pill, Upload signed copy
dialog: file, date signed, confirm two witnesses); Draft will PDF (labelled), Signing and
witnessing guide PDF; Download all.

**Wizard (HEL-161 to HEL-165)**:
1. `choose` — "You chose …" with what's included, Confirm choice; other plans with Choose.
2. `basic` (legal name, preferred name, +61 phone, DOB DD/MM/YYYY, 18+) → `relationship`
   (single / married / de facto) → `state` (8 states and territories) → `basic-review`.
3. `hub` — step list (Basic info, Executors, Assets, Distributions, Special instructions)
   with the next step highlighted and Start.
4. `executors` (chip input) → `backup` → `guardians` (optional, guardian and trust plans) →
   `executors-review` (Edit).
5. `assets` (checklist from the user's accounts and net worth, Select all, selected total;
   super rows locked with a BDBN note) → `assets-review`.
6. `beneficiaries` (empty state, Add beneficiary dialog, allocation bar) → `split` (Equally or
   custom percentages that must total 100%) → `distributions-review`.
7. `instructions-ask` (Yes / No) → `instructions` (funeral and burial; other wishes; trust age
   on the trust plan; optional "Tidy wording" via the gateway cheap role, a suggestion the user
   accepts or ignores, 402 handled with `UsageLimitPrompt`) → `instructions-review`.
8. `reviewing` loader (generates the PDFs) → `ready` ("Your draft will is ready", document
   preview with the draft label) → `consent` (what is sent, licensed review, required checkbox)
   → `done` ("Sent to our will provider") → Overview.

## Draft will

`lib/estate-will-draft.js`: deterministic clause templates (revocation with state, relationship,
executors with joint and substitute wording, guardians (guardian and trust plans), debts,
residue (single, equal or custom shares that total 100%, 30-day survivorship, lapse to the
others), testamentary trust for young beneficiaries (trust plan, age 18 to 30), wishes), an
informational asset schedule, notes for review (super, joint assets, relationship changes) and
the attestation block for two witnesses. Only the user's own answers fill the templates. The
LLM never writes clauses. PDF in `lib/estate-document.js` (pdf-lib, report helpers).

## Provider hand-off

`services/will-provider.js`: `submitDraft(userId, payload) → { referenceId, status }`,
`getStatus(referenceId)`, `handleWebhook(rawBody, signature)`. Env only:
`WILL_PROVIDER_BASE_URL`, `WILL_PROVIDER_API_KEY`, `WILL_PROVIDER_WEBHOOK_SECRET`.
Unconfigured → sandbox (opaque `sbx_` reference, statuses simulated by time since submission,
one log line). The payload (`buildProviderPayload`) carries only what the will needs and is
never logged. Webhook: `POST /api/v1/estate-planning/provider-webhook`, header
`X-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`, 5-minute replay window, no
session; illegal status transitions are ignored.

## Data and API

Migration `1764600500000_estate_planning.js` (additive): `estate_plans`, `estate_people`,
`estate_asset_selections`, `estate_documents` (bytes in Vault via `db/vault.js`),
`estate_consents` (version, items, timestamp), `estate_submissions`,
`estate_submission_events`. Every query filters by `user_id`.

All under `/api/v1/estate-planning`:
- `GET /` → `{ tiers, plan, people, assets, progress, documents, pendingChanges, submission, canSubmit, signing, consent, legalLine, draftLabel }`
- `POST /plan` `{ tier }`; `PUT /basic`, `/executors`, `/assets`, `/distributions`, `/instructions`
- `POST /instructions/polish` (metered, `advisor_messages`)
- `PATCH /people/:id/contact`
- `GET /draft`; `POST /documents/generate`; `GET /documents/:key`
- `POST /documents/signed` (multipart); `DELETE /documents/signed`
- `POST /submit` `{ consent: true, consentVersion }`
- `POST /provider-webhook`

Tests: `test/estate-plan.test.js`, `test/estate-will-draft.test.js`,
`test/estate-submission.test.js`, `test/estate-router.test.js`.

## AU adaptations

Two adult witnesses, present together, not beneficiaries (not notarised); JP only for certified
copies; state recorded and printed; guardians for children under 18; super passes by binding
death benefit nomination and jointly held assets by survivorship, both outside the will.

## Open questions

- Plan prices (placeholders in `PLAN_PRICES`).
- Provider API shape is assumed (`POST /submissions`, `GET /submissions/:id`); adjust the
  adapter when the partner's spec arrives.
