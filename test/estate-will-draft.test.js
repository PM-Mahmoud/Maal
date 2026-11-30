'use strict';
// Deterministic tests for lib/estate-will-draft.js — template-based draft will.
const assert = require('assert');
const wd = require('../lib/estate-will-draft');
const ep = require('../lib/estate-plan');

const basePlan = {
  legal_name: 'Mahmoud Abumarzouq', preferred_name: 'Mahmoud', date_of_birth: '1990-03-07', phone: '+61412345678',
  state: 'NSW', relationship_status: 'married', plan_tier: 'basic', distribution_mode: 'equal',
  instructions_wanted: false, funeral_wishes: null, other_wishes: null,
};
const person = (name, roles, extra = {}) => ({
  name, is_executor: roles.includes('e'), is_backup_executor: roles.includes('b'), is_guardian: roles.includes('g'),
  is_beneficiary: roles.includes('n'), share_bps: null, ...extra,
});

const clause = (draft, id) => draft.clauses.find((c) => c.id === id);
const text = (draft) => draft.clauses.map((c) => c.paragraphs.join(' ')).join(' ');

// ─── joinNames ─────────────────────────────────────────────────────────────
assert.strictEqual(wd.joinNames(['A']), 'A');
assert.strictEqual(wd.joinNames(['A', 'B']), 'A and B');
assert.strictEqual(wd.joinNames(['A', 'B', 'C']), 'A, B and C');
assert.strictEqual(wd.clampTrustAge(40), 30);
assert.strictEqual(wd.clampTrustAge(10), 18);
assert.strictEqual(wd.clampTrustAge(undefined), 25);

// ─── Missing answers → no draft ────────────────────────────────────────────
let r = wd.buildDraftWill({ plan: { ...basePlan, legal_name: '', state: 'XX' }, people: [] });
assert.strictEqual(r.ok, false);
assert.strictEqual(r.draft, null);
assert.strictEqual(r.errors.length, 4, 'name, state, executor, beneficiary');
r = wd.buildDraftWill({ plan: basePlan, people: [person('Sara Ali', 'en', { share_bps: 6000 }), person('Omar Ali', 'n', { share_bps: 3000 })] });
assert.strictEqual(r.ok, false, 'shares must total 100%');
assert.match(r.errors[0], /10% is still unallocated/);

// ─── Basic will: one executor, one backup, equal split ─────────────────────
const shares = ep.equalShares(3);
let people = [
  person('Sara Ali', 'en', { share_bps: shares[0], position: 1 }),
  person('Omar Ali', 'bn', { share_bps: shares[1], position: 2 }),
  person('Yusuf Ali', 'ng', { share_bps: shares[2], position: 3 }),
];
r = wd.buildDraftWill({ plan: basePlan, people, assets: [] });
assert.strictEqual(r.ok, true);
let d = r.draft;
assert.strictEqual(d.label, 'Draft will — not valid until reviewed by our will provider and signed with two witnesses');
assert.strictEqual(d.title, 'Last will and testament of Mahmoud Abumarzouq');
assert.deepStrictEqual(d.clauses.map((c) => c.id), ['revocation', 'relationship', 'executors', 'debts', 'residue']);
assert.deepStrictEqual(d.clauses.map((c) => c.number), [1, 2, 3, 4, 5]);
assert.match(clause(d, 'revocation').paragraphs[0], /I, Mahmoud Abumarzouq, of New South Wales, revoke all earlier wills/);
assert.strictEqual(clause(d, 'relationship').paragraphs[0], 'At the date of this will I am married.');
assert.strictEqual(clause(d, 'executors').paragraphs[0], 'I appoint Sara Ali as the executor and trustee of this will.');
assert.strictEqual(clause(d, 'executors').paragraphs[1], 'If my executor dies before me, or is unable or unwilling to act, I appoint Omar Ali as executor and trustee in their place.');
assert.strictEqual(clause(d, 'residue').paragraphs[0], 'I give the residue of my estate to Sara Ali, Omar Ali and Yusuf Ali in equal shares.');
assert.ok(clause(d, 'residue').paragraphs.some((p) => /survive me by 30 days/.test(p)));
assert.strictEqual(clause(d, 'guardians'), undefined, 'basic plan has no guardian clause');
assert.ok(d.notes.some((n) => /Guardians are part of the will with guardians plan/.test(n)));
assert.ok(d.notes.some((n) => /Superannuation is not covered/.test(n)));
assert.ok(d.notes.some((n) => /Marriage, divorce/.test(n)));
assert.strictEqual(d.attestation.witnesses, 2);

// ─── Multiple executors + multiple backups wording ─────────────────────────
people = [
  person('Sara Ali', 'en', { share_bps: 10000 }),
  person('Omar Ali', 'e'),
  person('Huda Ali', 'b'),
  person('Zaid Ali', 'b'),
];
d = wd.buildDraftWill({ plan: { ...basePlan, relationship_status: 'single' }, people }).draft;
assert.strictEqual(clause(d, 'executors').paragraphs[0], 'I appoint Sara Ali and Omar Ali jointly as the executors and trustees of this will.');
assert.strictEqual(clause(d, 'executors').paragraphs[1], 'If none of my executors is able and willing to act, I appoint Huda Ali and Zaid Ali jointly as executors and trustees in their place.');
assert.strictEqual(clause(d, 'residue').paragraphs[0], 'I give the whole of the residue of my estate to Sara Ali.');
assert.ok(!clause(d, 'residue').paragraphs.some((p) => /other beneficiaries/.test(p)), 'no lapse clause for a single beneficiary');
assert.match(clause(d, 'relationship').paragraphs[0], /not married/);
assert.ok(!d.notes.some((n) => /Marriage, divorce/.test(n)));

// ─── No backup executor → no substitution paragraph ────────────────────────
d = wd.buildDraftWill({ plan: basePlan, people: [person('Sara Ali', 'en', { share_bps: 10000 })] }).draft;
assert.strictEqual(clause(d, 'executors').paragraphs.length, 2);

// ─── Full plan: guardians + custom percentages that total 100% ─────────────
people = [
  person('Sara Ali', 'eng', { share_bps: 6000, position: 1 }),
  person('Omar Ali', 'n', { share_bps: 2500, position: 2 }),
  person('Islamic Relief Australia', 'n', { share_bps: 1500, position: 3 }),
];
d = wd.buildDraftWill({ plan: { ...basePlan, plan_tier: 'full', distribution_mode: 'custom' }, people }).draft;
assert.deepStrictEqual(d.clauses.map((c) => c.id), ['revocation', 'relationship', 'executors', 'guardians', 'debts', 'residue']);
assert.match(clause(d, 'guardians').paragraphs[0], /I appoint Sara Ali as guardian of that child/);
const res = clause(d, 'residue').paragraphs;
assert.strictEqual(res[0], 'I give the residue of my estate to the following people in these shares:');
assert.deepStrictEqual(res.slice(1, 4), ['Sara Ali: 60%', 'Omar Ali: 25%', 'Islamic Relief Australia: 15%']);
const printed = res.slice(1, 4).map((l) => ep.percentToBps(l.split(': ')[1]));
assert.strictEqual(printed.reduce((a, b) => a + b, 0), 10000, 'printed shares total exactly 100%');

// Custom mode with equal shares reads as equal.
d = wd.buildDraftWill({ plan: { ...basePlan, distribution_mode: 'custom' }, people: [person('A B', 'en', { share_bps: 5000 }), person('C D', 'n', { share_bps: 5000 })] }).draft;
assert.match(clause(d, 'residue').paragraphs[0], /in equal shares/);

// ─── Trust plan: trust clause with a clamped age ───────────────────────────
d = wd.buildDraftWill({ plan: { ...basePlan, plan_tier: 'trust', trust_age: 21 }, people: [person('Sara Ali', 'en', { share_bps: 10000 })] }).draft;
assert.match(clause(d, 'testamentary_trust').paragraphs[0], /under 21 .* until they reach 21/);

// ─── Wishes: only when wanted; text is the user's own, never invented ──────
const funeral = 'A Muslim burial as soon as possible, ideally within 24 hours, without embalming.';
d = wd.buildDraftWill({ plan: { ...basePlan, instructions_wanted: true, funeral_wishes: funeral }, people: [person('Sara Ali', 'en', { share_bps: 10000 })] }).draft;
assert.strictEqual(clause(d, 'wishes').paragraphs[0], `Funeral and burial: ${funeral}`);
assert.strictEqual(clause(d, 'wishes').paragraphs.length, 2);
d = wd.buildDraftWill({ plan: { ...basePlan, instructions_wanted: false, funeral_wishes: funeral }, people: [person('Sara Ali', 'en', { share_bps: 10000 })] }).draft;
assert.strictEqual(clause(d, 'wishes'), undefined);

// ─── Nothing invented: every person in the draft is one of the user's people ─
const names = ['Sara Ali', 'Omar Ali', 'Islamic Relief Australia', 'Mahmoud Abumarzouq'];
d = wd.buildDraftWill({ plan: { ...basePlan, plan_tier: 'full', distribution_mode: 'custom' }, people: people }).draft;
for (const n of ['Huda', 'Zaid', 'Jane', 'John']) assert.ok(!text(d).includes(n));
assert.ok(names.every((n) => text(d).includes(n)));

// ─── Asset schedule: included only, super never ────────────────────────────
const cand = ep.buildAssetCandidates({
  cashAccounts: [{ id: 1, label: 'Everyday', institution: 'Commonwealth Bank', balance: '2400' }],
  superAccounts: [{ id: 2, fund_name: 'AustralianSuper', balance: '68500' }],
  otherAssets: [{ id: 3, label: 'Car', value: '15000' }],
});
const { items } = ep.applySelections(cand, { 'other_assets:3': false });
d = wd.buildDraftWill({ plan: basePlan, people: [person('Sara Ali', 'en', { share_bps: 10000 })], assets: items }).draft;
assert.deepStrictEqual(d.schedule, [{ name: 'Everyday', group: 'Cash', value: 2400 }]);
assert.strictEqual(d.scheduleTotal, 2400);

// ─── Provider payload: only what the draft needs ───────────────────────────
const payload = wd.buildProviderPayload({ plan: { ...basePlan, user_id: 42, id: 7 }, people, draft: d, reference: 'est_abc' });
assert.deepStrictEqual(Object.keys(payload).sort(), ['assets', 'draft', 'people', 'plan', 'reference', 'willmaker', 'wishes']);
assert.strictEqual(payload.willmaker.legalName, 'Mahmoud Abumarzouq');
assert.strictEqual(payload.willmaker.dateOfBirth, '1990-03-07');
assert.ok(!JSON.stringify(payload).includes('"user_id"'), 'no internal ids');
assert.deepStrictEqual(payload.people[0].roles, ['executor', 'guardian', 'beneficiary']);
assert.strictEqual(payload.wishes.funeral, null, 'wishes only when wanted');

// ─── PDFs render and carry the draft label ─────────────────────────────────
const doc = require('../lib/estate-document');
(async () => {
  const pdf = await doc.renderDraftWillPdf(d, { generatedAt: new Date('2026-11-30T00:00:00Z') });
  assert.ok(Buffer.isBuffer(pdf) && pdf.slice(0, 5).toString() === '%PDF-');
  const guide = await doc.renderSigningGuidePdf({ name: 'Mahmoud Abumarzouq', state: 'VIC' });
  assert.ok(guide.slice(0, 5).toString() === '%PDF-');
  assert.match(doc.stateSigningNote('VIC'), /in Victoria/);
  assert.match(doc.stateSigningNote(null), /in your state or territory/);
  assert.ok(doc.SIGNING_STEPS.some((s) => /two adult witnesses/.test(s) && /not be beneficiaries/.test(s)));
  assert.ok(doc.SIGNING_STEPS.some((s) => /same room at the same time/.test(s)));
  console.log('estate-will-draft tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
