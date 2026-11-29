# Estate planning (redesign session 4, part E)

Linear: HEL-160 (pilot) to HEL-168. Product decision (confirmed by Mahmoud, 2026-11-30):
**Maal is an estate-planning organiser, not a will writer.** The user records basic info,
executors, assets, distributions and wishes. Maal produces a plain-English **estate plan
summary** (PDF) and hands off to a licensed will provider or a solicitor, who makes the legal
will. Maal never generates, presents or names a legally valid will, never says "your will is
ready", and never names a partner (provider slot is a "Notify me" button).

## Routes

| Route | What |
|---|---|
| `/app/services/estate-planning` | Before starting: photo hero + three plan cards. After: header tabs Overview / Summary / Community / Documents (`?tab=`). |
| `/app/services/estate-planning/plan?step=…` | Full-screen wizard (fixed overlay over the app shell): Back, Maal logo, Save and close, Support. |

## Screens

**Landing (HEL-160)**: hero "*Protect* your family with an estate plan", lines on what the
organiser does, "Find your plan" scrolls to the cards. Three glass cards:
- Simple will plan — equal split, executors, wishes. "Start now".
- Will with guardians and gifts — custom percentages, guardian wishes for children under 18.
- Will with a testamentary trust — for blended families or young beneficiaries.
Each card: "Organiser included with Maal Membership. A licensed provider or solicitor charges
separately to make it legal." (no prices).

**Overview tab**: "Your estate plan summary is ready" card with two tiles: Download your summary;
Make it legal (licensed provider "Notify me" slot + "or see a solicitor"). Then "Sign and witness"
card: AU steps (two adult witnesses who are not beneficiaries or their partners, all present at
the same time; JP only for certified copies; keep the original safe and tell your executor).
FAQ carousel (cards with Read more).

**Summary tab (HEL-166)**: Your plan (Change plan), Assets (estimated value of selected assets,
stacked bar Cash / Investments / Property / Other in category colours, rows with
`InstitutionLogo`, Edit selection, Add asset → `/app/assets`), super note, then Basic info,
Executors, Distributions, Instructions sections each with Edit (→ wizard step).

**Community tab (HEL-167)**: person cards (you, executors, backups, beneficiaries) with role
line and contact line; "Add contact info" dialog (email, +61 phone, relationship) with inline
validation. Contact details are never logged.

**Documents tab (HEL-160, HEL-168)**: pending-changes banner (plan edited after the last
documents) with Update documents; generating state; "Your signed will" row with Not signed /
Signed pill and Upload signed copy (dialog: file, date signed, confirm two witnesses); "Estate
plan documents" (Estate plan summary PDF, Signing and witnessing guide PDF); Download all.

**Wizard (HEL-161 to HEL-165)**:
1. `choose` — "You chose …" with what's included, Confirm choice; other plans with Choose.
2. `basic` (legal name, preferred name, +61 phone, DOB DD/MM/YYYY, 18+) → `relationship`
   (single / married / de facto) → `state` (8 states and territories) → `basic-review`.
3. `hub` — step list (Basic info, Executors, Assets, Distributions, Special instructions)
   with the next step highlighted and Start.
4. `executors` (chip input, Enter or comma adds) → `backup` → `executors-review` (Edit).
5. `assets` (checklist from the user's accounts and net worth, Select all, selected total;
   super rows locked out with a BDBN note) → `assets-review`.
6. `beneficiaries` (empty state, Add beneficiary dialog, allocation bar) → `split` (Equally
   or custom percentages, must total 100%) → `distributions-review`.
7. `instructions-ask` (Yes / No) → `instructions` (funeral and burial, guardians, other wishes;
   neutral wording that suits religious arrangements including Islamic burial) →
   `instructions-review`.
8. `reviewing` loader (generates documents) → `ready` (summary preview, "Your estate plan
   summary is ready") → `done` ("Take this to a licensed will provider or solicitor to make it
   legal") → Overview.

## Data and API

Additive tables (migration `1764600500000_estate_planning.js`): `estate_plans` (one per user),
`estate_people` (role flags, share in basis points, contact), `estate_asset_selections`,
`estate_documents` (generated PDFs and the signed copy, bytes in Vault via `db/vault.js`).
Every query filters by `user_id`.

All under `/api/v1/estate-planning` (`routes/estate-planning.js`):
- `GET /` → `{ plan, people, assets, distribution, progress, documents, pendingChanges }`
- `POST /plan` `{ tier }`
- `PUT /basic`, `PUT /executors`, `PUT /assets`, `PUT /distributions`, `PUT /instructions`
- `PATCH /people/:id/contact`
- `POST /documents/generate`, `GET /documents/:key`, `POST /documents/signed` (multipart),
  `DELETE /documents/signed`

Pure logic in `lib/estate-plan.js` (equal split, percentage parsing and 100% validation in
basis points, basic-info validation, asset grouping and totals, progress) with
`test/estate-plan.test.js`. PDF in `lib/estate-document.js` (pdf-lib).

## AU adaptations

Two witnesses (not notarised); JP for certified copies; state-based succession law (state is
recorded and printed); guardians for minors as recorded wishes; super passes by binding death
benefit nomination and jointly held assets pass by survivorship, both outside the will.
Legal disclaimer line beside the mandatory Maal disclaimer on every page.

## Open questions

- Licensed provider partner: "Notify me" slot until a partner is signed.
- Plan tiers carry no price; pricing depends on the partner.
