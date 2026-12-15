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
  const roles = rolesFor(w);
  assert.deepEqual(roles.get('p1'), ['Executor', 'Enduring attorney', 'Heir 12.5%']);
  assert.deepEqual(roles.get('p5'), ['Backup executor', 'Bequest 5%']);
  assert.deepEqual(roles.get('p4'), ['Guardian for Noah and Layla', 'Enduring guardian']);
  assert.deepEqual(documentsFor(w).map((d) => d.key), ['will', 'attorney', 'guardian', 'shares', 'scholar']);
  const named = namedHeirs(w, faraidFor(w));
  assert.equal(named.find((n) => n.line.key === 'fullSister').person.firstName, 'Rania');
  assert.deepEqual(documentsFor(sanitiseWill(sample('basic'))).map((d) => d.key), ['will']);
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
