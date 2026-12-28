# Estate planning (Services → Estate planning)

Figma: "31 Services · Estate planning" (431:6237), signed off 9 Dec 2026. Built and live in
Beta (December 2026). This replaces the earlier will-provider hand-off flow, which was retired
with its code: HelloMaal now prepares the documents from the member's answers, and the member
prints and signs them with two witnesses. No outside provider is involved.

Legal position, repeated on the page footer, the review step and the PDF cover page:
HelloMaal isn't a law firm and doesn't give legal advice; wills laws differ by state and
territory; have a lawyer check the will before signing, and a qualified scholar check an
Islamic will. Never describe the output as a "legally valid will": it becomes valid only once
signed with two adult witnesses under the member's state law.

## Plans

| Plan | Adds |
|---|---|
| Basic will | Executor, backup, guardian for children under 18, gifts, who inherits (partner or shares), wishes |
| Full will | Basic + enduring power of attorney and enduring guardian appointment pages |
| Islamic will | Full + surviving relatives, faraid shares (Hanafi school), bequest up to one third, shares summary and scholar review pack |

Enduring power and guardian pages are appointment details to copy onto the state's official
form, not the form itself. "Wills for you and your partner" (mirror wills) is not built.

## Routes and code

| Where | What |
|---|---|
| `/app/services/estate-planning` | Overview (plans, compare, FAQ, Help me choose) until the will is created; then the dashboard, `?tab=overview\|summary\|people\|documents` |
| `/app/services/estate-planning/plan?type=&step=` | Will builder. `type` starts or switches the plan; `step` is a screen from `screensFor()` |
| `shared/faraid.mjs` | Faraid engine (BigInt fractions, 'awl, radd excluding spouse, Umariyyatain, Hanafi on grandfather/siblings and the shared case). `test/faraid.test.js` |
| `shared/estate-will.mjs` | Will model: `sanitiseWill`, `screenErrors`/`readiness`, summaries, roles, documents. Used by page and server. `test/estate-will.test.js` |
| `services/estate-api.js` | `/api/v1/estate/*` (will CRUD, create, signed, assets prefill, documents PDF, signed-copy upload to Vault). `test/estate-api.test.js` |
| `db/estate-will.js` | `estate_wills` table (migrations `1765600000000_estate_wills.js`, `1767600000000_estate_will_versions.js`), one row per member, every query by `user_id` |
| `lib/estate-will-pdf.js` | pdf-lib documents: will (with cover page and signing steps), attorney, guardian, shares summary, scholar pack, asset list |
| `client/src/components/maal/estate/` | Page (`EstatePage`, `Overview`, `Dashboard`, `dialogs`, `parts`), builder under `builder/`, styles `estate.css` (prefix `ep-`) |

The old tables from migration `1764600500000_estate_planning.js` stay in place (additive-only
rule) and are unused. Drop them at the launch-gate cleanup.

## Kept from the old build (rebuilt to fit)

- Young beneficiaries: anyone under the chosen age (18, 21, 25 or 30; default 25; Islamic wills fixed at 18) has their share held on trust by the executor. Chosen on Who inherits; clause in the will PDF.
- Signing advice on the PDF cover: single-sided, same pen, date in full, check your state's witnessing rules, no JP needed.
- "Tidy my wording" for funeral and other wishes: a suggestion only (Use this / Keep mine), costs one HelloMaal AI message, never adds wishes or clauses. `POST /api/v1/estate/wishes/tidy`.

Dropped on purpose: the partner hand-off (consents, submission, provider webhook and status timeline), plan prices, and the testamentary trust tier. A partner may later do final checking and signing: add it as a new step after "Create my will" rather than reviving the old code.

## Rules worth keeping

- The server re-cleans and re-checks everything (`sanitiseWill`, `readiness`) before saving or creating.
- Creating a will saves a copy of the checked answers (`created_data`). The documents, the dashboard and signed uploads use that copy; the builder edits `data`. `changed_since_created` is true only while the two differ. With no copy (wills edited before the copy existed), a document is made only from answers that pass every check.
- A will is signed only when the row says so, not because a scan exists. Creating again drops the will's signed copy; an enduring power keeps its copy while the person and the member's details are the same (`keptCopies`).
- Leaving everything to a partner needs a backup: the children, or people with shares adding up to 100% (`backupTo`).
- Shares keep themselves at 100% (`setShare`, `addShare`, `removeShare`): a share the member typed is marked `typed` and stays; the others split what's left. Between two people, changing one changes the other.
- `islamic.counted` records which named relatives the numbers include. A change to the family blocks creating until the relatives are checked again (`relativesChanged`, `syncRelatives`).
- The builder keeps answers that didn't save, tries again when back online, and won't create a will until they are saved.
- Yearly review emails: `services/estate-reminders.js` (production only, `WILL_REVIEW_REMINDERS=off` turns them off). Members who turned off optional emails don't get one.
- Names on documents must use English (Latin) letters; the PDF fonts can't draw other scripts. `shared/pdf-text.mjs` decides what prints; the same check covers charities, gifts, assets and wishes.
- Faraid shares are estimates. Islamic wills need the scholar acknowledgement on the review step.
- Never name the reference calculator publicly. Providers can be named when it helps; keep a partner's name out when an NDA or agreement says so.
