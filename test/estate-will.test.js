'use strict';
// Will builder model — shared/estate-will.mjs: cleaning, validation, summaries.
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../shared/estate-will.mjs');
const TODAY = '2026-12-15';

function sample(type = 'islamic') {
  return {
    willType: type,
    basics: { legalName: 'Alex Morgan', dob: '1988-03-14', state: 'NSW', relationship: 'married', sex: 'm' },
    people: [
      { id: 'p1', firstName: 'Sam', lastName: 'Morgan', relationship: 'wife', muslim: 'yes', dob: '1990-05-01' },
      { id: 'p2', firstName: 'Noah', lastName: 'Morgan', relationship: 'son', muslim: 'yes', dob: '2017-02-01' },
      { id: 'p3', firstName: 'Layla', lastName: 'Morgan', relationship: 'daughter', muslim: 'yes', dob: '2020-06-01' },
      { id: 'p4', firstName: 'Rania', lastName: 'Morgan', relationship: 'sister', muslim: 'yes' },
      { id: 'p5', firstName: 'Jordan', lastName: 'Lee', relationship: 'friend', muslim: 'no' },
      { id: 'p6', firstName: 'Mariam', lastName: 'Morgan', relationship: 'mother', muslim: 'yes' },
      { id: 'p7', firstName: 'Local mosque building fund', relationship: 'charity' },
    ],
    executors: { executor: 'p1', backup: 'p5', guardian: 'p4', attorney: 'p1', enduringGuardian: 'p4' },
    assets: [
      { id: 'a1', kind: 'property', label: 'Family home', joint: true },
      { id: 'a2', kind: 'bank', label: 'Everyday account', linked: true },
      { id: 'a3', kind: 'super', label: 'Superannuation', inWill: true },
    ],
    inherits: { mode: 'shares', shares: [], ifPredeceased: 'children', gifts: [] },
    islamic: { counts: { wife: 1, son: 1, daughter: 1, mother: 1, fullSister: 1 }, recordedAt: '2026-12-09',
      bequests: [{ personId: 'p7', bps: 500 }, { personId: 'p5', bps: 500 }] },
    wishes: { funeral: 'islamic_burial', funeralText: 'Please bury me as soon as possible.', organ: 'unstated', other: '' },
    acknowledged: true,
  };
}

test('sanitiseWill drops junk, unknown references and caps values', async () => {
  const { sanitiseWill } = await load();
  const w = sanitiseWill({
    willType: 'nope', basics: { legalName: '  Alex\u0000  Morgan ', dob: '1988-02-31', state: 'XX', relationship: 'married' },
    people: [{ id: 'a', firstName: 'Sam' }, { id: 'a', firstName: 'Dup' }, { id: 'bad id!', firstName: 'X' }, { id: 'b', firstName: '' }],
    executors: { executor: 'a', backup: 'a', guardian: 'zzz' },
    assets: [{ id: 's', kind: 'super', label: 'Super', inWill: true }, { id: 'h', kind: 'property', label: 'Home', joint: true }],
    inherits: { shares: [{ personId: 'a', bps: 20000 }, { personId: 'ghost', bps: 10 }] },
    islamic: { counts: { wife: 9, son: -1 } },
  });
  assert.equal(w.willType, 'basic');
  assert.equal(w.basics.legalName, 'Alex Morgan');
  assert.equal(w.basics.dob, '');
  assert.equal(w.basics.state, '');
  assert.equal(w.people.length, 1);
  assert.equal(w.executors.executor, 'a');
  assert.equal(w.executors.backup, null);
  assert.equal(w.executors.guardian, null);
  assert.equal(w.assets.find((a) => a.id === 's').inWill, false);
  assert.equal(w.assets.find((a) => a.id === 'h').inWill, false);
  assert.deepEqual(w.inherits.shares, [{ personId: 'a', bps: 10000 }]);
  assert.deepEqual(w.islamic.counts, { wife: 4 });
});

test('a will name inside a sentence keeps the capital in Islamic', async () => {
  const { willNameInText } = await import('../shared/estate-will.mjs');
  assert.deepEqual(['basic', 'full', 'islamic'].map(willNameInText), ['basic will', 'full will', 'Islamic will']);
});

test('a complete Islamic will has no blocking problems', async () => {
  const { sanitiseWill, readiness } = await load();
  assert.deepEqual(readiness(sanitiseWill(sample()), TODAY), {});
});

test('basics: under 18 and a missing state are caught', async () => {
  const { sanitiseWill, screenErrors } = await load();
  const s = sample(); s.basics.dob = '2010-01-01'; s.basics.state = '';
  const e = screenErrors(sanitiseWill(s), 'basics', TODAY);
  assert.ok(e.dob); assert.ok(e.state);
});

test('executors: a child can’t be executor; minors need a guardian; full wills need powers', async () => {
  const { sanitiseWill, screenErrors } = await load();
  const s = sample('full'); s.executors = { executor: 'p2' };
  const e = screenErrors(sanitiseWill(s), 'executors', TODAY);
  assert.match(e.executor, /18 or over/);
  assert.ok(e.guardian); assert.ok(e.attorney); assert.ok(e.enduringGuardian);
  const b = sample('basic'); b.executors = { executor: 'p1' };
  const eb = screenErrors(sanitiseWill(b), 'executors', TODAY);
  assert.equal(eb.attorney, undefined);
  assert.ok(eb.guardian);
});

test('shares must add to 100%; bequest capped at one third', async () => {
  const { sanitiseWill, screenErrors, equalSplit } = await load();
  const s = sample('full');
  s.inherits.shares = [{ personId: 'p1', bps: 5000 }, { personId: 'p2', bps: 2500 }];
  assert.match(screenErrors(sanitiseWill(s), 'inherits', TODAY).shares, /75%/);
  s.inherits.shares = equalSplit(['p1', 'p2', 'p3']);
  assert.equal(s.inherits.shares.reduce((t, x) => t + x.bps, 0), 10000);
  assert.deepEqual(screenErrors(sanitiseWill(s), 'inherits', TODAY), {});
  const q = sample(); q.islamic.bequests = [{ personId: 'p7', bps: 3400 }];
  assert.ok(screenErrors(sanitiseWill(q), 'bequest', TODAY).bequest);
  q.islamic.bequests = [{ personId: 'p7', bps: 3333 }];
  assert.deepEqual(screenErrors(sanitiseWill(q), 'bequest', TODAY), {});
});

test('Islamic review needs the scholar acknowledgement', async () => {
  const { sanitiseWill, screenErrors } = await load();
  const s = sample(); s.acknowledged = false;
  assert.ok(screenErrors(sanitiseWill(s), 'review', TODAY).acknowledged);
});

test('summaries, roles and documents match the design example', async () => {
  const { sanitiseWill, reviewSummary, rolesFor, documentsFor, namedHeirs, faraidFor } = await load();
  const w = sanitiseWill(sample());
  const sum = reviewSummary(w, TODAY);
  assert.equal(sum.basics, 'Alex Morgan · New South Wales · married to Sam · 2 children');
  assert.match(sum.executors, /^Sam Morgan, with Jordan Lee as backup\. Rania Morgan as guardian for Noah and Layla\./);
  assert.match(sum.inherits, /Noah 47\.2%, Layla 23\.6%, Mariam 16\.7%, Sam 12\.5%\. Bequest of 10%\./);
  assert.match(sum.assets, /Family home \(joint\)/);
  assert.match(sum.assets, /Super handled by your fund/);
  const roles = rolesFor(w, TODAY);
  assert.deepEqual(roles.get('p1'), ['Executor', 'Enduring attorney', 'Heir 12.5%']);
  assert.deepEqual(roles.get('p5'), ['Backup executor', 'Bequest 5%']);
  assert.deepEqual(roles.get('p4'), ['Guardian for Noah and Layla', 'Enduring guardian']);
  assert.deepEqual(documentsFor(w).map((d) => d.key), ['will', 'attorney', 'guardian', 'shares', 'scholar', 'assets']);
  const named = namedHeirs(w, faraidFor(w));
  assert.equal(named.find((n) => n.line.key === 'fullSister').person.firstName, 'Rania');
  assert.deepEqual(documentsFor(sanitiseWill(sample('basic'))).map((d) => d.key), ['will', 'assets']);
});

test('Help me choose recommends the right plan', async () => {
  const { recommendPlan } = await load();
  assert.equal(recommendPlan({ minors: 'yes', faraid: 'yes', powers: 'no' }).plan, 'islamic');
  assert.equal(recommendPlan({ minors: 'no', faraid: 'no', powers: 'yes' }).plan, 'full');
  assert.equal(recommendPlan({ minors: 'no', faraid: 'no', powers: 'no' }).plan, 'basic');
  assert.equal(recommendPlan({ minors: 'yes', faraid: 'yes', powers: 'no' }).why.length, 3);
});

test('dates: age and next review', async () => {
  const { ageOn, nextReviewDate } = await load();
  assert.equal(ageOn('1988-03-14', '2026-03-13'), 37);
  assert.equal(ageOn('1988-03-14', '2026-03-14'), 38);
  assert.equal(nextReviewDate('2026-12-09'), '2027-12-09');
});

test('young beneficiaries age is one of the offered ages, default 25', async () => {
  const { sanitiseWill, emptyWill, TRUST_AGES } = await load();
  assert.equal(emptyWill('basic').inherits.trustAge, 25);
  assert.equal(sanitiseWill({ willType: 'full', inherits: { trustAge: 21 } }).inherits.trustAge, 21);
  assert.equal(sanitiseWill({ willType: 'full', inherits: { trustAge: 99 } }).inherits.trustAge, 25);
  assert.deepEqual([...TRUST_AGES], [18, 21, 25, 30]);
});

test('percentages keep two decimals, so printed shares still add up', async () => {
  const { bpsText, BEQUEST_LIMIT_BPS } = await load();
  assert.deepEqual([1250, 3334, 3333, 10000, 5].map(bpsText), ['12.5%', '33.34%', '33.33%', '100%', '0.05%']);
  assert.equal(bpsText(BEQUEST_LIMIT_BPS), '33.33%');
});

test('names and wording the PDFs can’t print stop the step', async () => {
  const { sanitiseWill, screenErrors } = await load();
  const s = sample('basic');
  s.people[6].firstName = 'مسجد';
  s.inherits.shares = [{ personId: 'p7', bps: 10000 }];
  assert.match(screenErrors(sanitiseWill(s), 'inherits', TODAY).shares, /English letters/);
  s.wishes.other = 'Look after 猫';
  assert.match(screenErrors(sanitiseWill(s), 'instructions', TODAY).other, /猫/);
  s.assets[1].label = 'بيت';
  assert.match(screenErrors(sanitiseWill(s), 'assets', TODAY).assets, /English letters/);
});

test('leaving everything to a partner needs a backup', async () => {
  const { sanitiseWill, screenErrors, backupTo, reviewSummary } = await load();
  const s = sample('basic');
  s.inherits = { mode: 'partner' };
  let w = sanitiseWill(s);
  assert.equal(backupTo(w), 'children');
  assert.deepEqual(screenErrors(w, 'inherits', TODAY), {});
  assert.match(reviewSummary(w, TODAY).inherits, /If Sam dies first: your children equally\./);

  s.people = s.people.filter((p) => !['son', 'daughter'].includes(p.relationship));
  w = sanitiseWill(s);
  assert.match(screenErrors(w, 'inherits', TODAY).backup, /if Sam dies before you/);
  s.inherits.backup = [{ personId: 'p1', bps: 5000 }, { personId: 'p5', bps: 5000 }];
  w = sanitiseWill(s);
  assert.deepEqual(w.inherits.backup, [{ personId: 'p5', bps: 10000 }], 'the partner can’t back themselves up, so the other person gets it all');
  assert.deepEqual(screenErrors(w, 'inherits', TODAY), {});
});

test('half-filled gifts and empty shares are kept and asked about, not dropped', async () => {
  const { sanitiseWill, screenErrors } = await load();
  const s = sample('basic');
  s.inherits = { mode: 'shares', shares: [{ personId: 'p1', bps: 10000 }, { personId: 'p5', bps: 0 }], gifts: [{ id: 'g1', item: 'My watch', personId: '' }] };
  const e = screenErrors(sanitiseWill(s), 'inherits', TODAY);
  assert.match(e.shares, /Enter a share for Jordan Lee/);
  assert.ok(e.gifts);
  const i = sample(); i.islamic.bequests = [{ personId: 'p7', bps: 0 }];
  assert.match(screenErrors(sanitiseWill(i), 'bequest', TODAY).bequest, /Enter a share/);
});

test('a relative added later is noticed and counted', async () => {
  const { sanitiseWill, syncRelatives, relativesChanged, screenErrors, screenDone, readiness } = await load();
  const s = sample();
  let w = syncRelatives(sanitiseWill(s));
  w = { ...w, islamic: { ...w.islamic, recordedAt: TODAY } };
  assert.deepEqual(w.islamic.counts, s.islamic.counts, 'numbers that already match stay');
  assert.equal(relativesChanged(w), false);

  w = { ...w, people: [...w.people, { ...w.people[2], id: 'p9', firstName: 'Huda' }] };
  assert.equal(relativesChanged(w), true);
  assert.ok(screenErrors(w, 'relatives', TODAY).relatives);
  assert.equal(screenDone(w, 'shares', TODAY), false);
  assert.ok(readiness(w, TODAY).relatives, 'the will can’t be created until they’re checked');
  w = syncRelatives(w);
  assert.equal(w.islamic.counts.daughter, 2);
  assert.equal(w.islamic.recordedAt, null);

  w = syncRelatives({ ...w, people: w.people.filter((p) => p.id !== 'p2') });
  assert.equal(w.islamic.counts.son, 0);
  assert.equal(w.islamic.counts.mother, 1);

  // A will saved before this was tracked: someone the numbers leave out is the sign.
  const old = sample(); old.islamic.counts.daughter = 0;
  assert.equal(relativesChanged(sanitiseWill(old)), true);
  assert.equal(syncRelatives(sanitiseWill(old)).islamic.counts.daughter, 1);
  assert.equal(relativesChanged(sanitiseWill(sample())), false);
});

test('the guardian is named for children under 18 only', async () => {
  const { sanitiseWill, minorNames, rolesFor } = await load();
  const s = sample(); s.people[1].dob = '2000-01-01';
  const w = sanitiseWill(s);
  assert.equal(minorNames(w, TODAY), 'Layla');
  assert.ok(rolesFor(w, TODAY).get('p4').includes('Guardian for Layla'));
});

test('a new will drops the old signed copy, and keeps unchanged enduring powers', async () => {
  const { sanitiseWill, keptCopies } = await load();
  const a = sanitiseWill(sample());
  const copies = { will: { vaultFileId: 1 }, attorney: { vaultFileId: 2 }, guardian: { vaultFileId: 3 } };
  assert.deepEqual(Object.keys(keptCopies(a, a, copies)), ['attorney', 'guardian']);
  const s = sample(); s.executors.attorney = 'p5';
  assert.deepEqual(Object.keys(keptCopies(a, sanitiseWill(s), copies)), ['guardian']);
  assert.deepEqual(keptCopies(null, a, copies), {});
});

test('mobiles can start with +61, and dates must exist', async () => {
  const { isAuMobile, isoDate } = await load();
  for (const ok of ['0412 345 678', '+61 412 345 678', '+61 (0)412 345 678', '61412345678']) assert.ok(isAuMobile(ok), ok);
  for (const bad of ['0212345678', '+44 7700 900123', '041234567', '']) assert.ok(!isAuMobile(bad), bad);
  assert.ok(!isoDate('2026-02-31'));
  assert.ok(isoDate('2028-02-29'));
});

test('an older will notices a relative who is removed', async () => {
  const { sanitiseWill, withCounted, relativesChanged, syncRelatives } = await load();
  const w = withCounted(sanitiseWill(sample()));
  assert.equal(relativesChanged(w), false);
  const less = { ...w, people: w.people.filter((p) => p.id !== 'p2') };
  assert.equal(relativesChanged(less), true);
  assert.equal(syncRelatives(less).islamic.counts.son, 0);
});

test('an emoji-only gift and an email that can’t print are asked about', async () => {
  const { sanitiseWill, screenErrors } = await load();
  const s = sample('full');
  s.inherits = { mode: 'shares', shares: [{ personId: 'p1', bps: 10000 }], gifts: [{ id: 'g1', item: '🎸', personId: 'p5' }] };
  s.people[0].email = 'имя@example.com';
  assert.ok(screenErrors(sanitiseWill(s), 'inherits', TODAY).gifts);
  assert.match(screenErrors(sanitiseWill(s), 'executors', TODAY).attorney, /email has letters/);
  s.people[0].email = 'jo😀@example.com';
  assert.ok(screenErrors(sanitiseWill(s), 'executors', TODAY).attorney, 'a dropped emoji would print another address');
});

test('bookkeeping alone doesn’t count as changed answers', async () => {
  const { sanitiseWill, withCounted, answersChanged } = await load();
  const w = sanitiseWill(sample());
  assert.equal(answersChanged(w, withCounted(w)), false);
  assert.equal(answersChanged(w, { ...w, wishes: { ...w.wishes, other: 'New' } }), true);
});

test('shares nobody typed take what’s left, so the total stays at 100%', async () => {
  const { setShare, addShare, removeShare, topUpShares, sanitiseWill } = await load();
  const of = (list) => list.map((s) => s.bps);
  let l = addShare([], 'p1');
  assert.deepEqual(of(l), [10000]);
  l = setShare(l, 'p1', 1250);
  l = addShare(l, 'p5');
  assert.deepEqual(of(l), [1250, 8750], 'the new person gets the rest');
  assert.deepEqual(of(setShare(l, 'p5', 6000)), [4000, 6000], 'and between two people, changing one changes the other');
  l = addShare(l, 'p6');
  assert.deepEqual(of(l), [1250, 4375, 4375]);
  l = setShare(l, 'p5', 5000);
  assert.deepEqual(of(l), [1250, 5000, 3750], 'typed shares stay put');
  assert.deepEqual(of(removeShare(l, 'p5')), [1250, 8750]);
  assert.deepEqual(of(removeShare(removeShare(l, 'p5'), 'p6')), [10000]);

  // All three typed: nothing is changed behind the member's back.
  const all = setShare(l, 'p6', 1000);
  assert.deepEqual(of(all), [1250, 5000, 1000]);
  assert.equal(of(topUpShares(all)).reduce((a, b) => a + b), 10000);
  assert.deepEqual(of(setShare(l, 'p1', 9000)), [9000, 5000, 0], 'over 100% leaves nothing, never a negative');

  // Someone the server takes off, like a backup who became the partner, leaves their share to the others.
  const w = sanitiseWill({ ...sample('basic'), inherits: { mode: 'partner', backupTo: 'people', backup: [{ personId: 'p5', bps: 4000, typed: true }, { personId: 'p6', bps: 3000 }, { personId: 'p1', bps: 3000 }] } });
  assert.deepEqual(of(w.inherits.backup), [4000, 6000]);

  // Kept through a save. Older uneven shares count as typed, an older equal split doesn't.
  const save = (shares) => sanitiseWill({ ...sample('basic'), inherits: { mode: 'shares', shares } }).inherits.shares;
  assert.deepEqual(save(l), l);
  assert.deepEqual(save([{ personId: 'p1', bps: 6000 }, { personId: 'p5', bps: 4000 }]).map((s) => !!s.typed), [true, true]);
  assert.deepEqual(save([{ personId: 'p1', bps: 5000 }, { personId: 'p5', bps: 5000 }]).map((s) => !!s.typed), [false, false]);
});
