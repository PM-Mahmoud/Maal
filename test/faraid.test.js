'use strict';
// Faraid (Islamic inheritance) shares — shared/faraid.mjs. Textbook cases with
// known answers, plus a property check that every result adds up.
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../shared/faraid.mjs');
const line = (r, k) => r.heirs.find((h) => h.key === k);
const share = (r, k) => { const l = line(r, k); return l && l.inherits ? `${l.share.n}/${l.share.d}` : '0'; };
const per = (r, k) => { const l = line(r, k); return `${l.perPerson.n}/${l.perPerson.d}`; };

test('design example: wife, son, daughter, mother, full sister', async () => {
  const { calculateFaraid } = await load();
  const r = calculateFaraid({ wife: 1, son: 1, daughter: 1, mother: 1, fullSister: 1 }, { sex: 'm' });
  assert.equal(share(r, 'wife'), '1/8');
  assert.equal(share(r, 'mother'), '1/6');
  assert.equal(share(r, 'son'), '17/36');
  assert.equal(share(r, 'daughter'), '17/72');
  assert.equal(line(r, 'son').display, '34/72');
  assert.equal(line(r, 'daughter').display, '17/72');
  assert.equal(line(r, 'fullSister').inherits, false);
  assert.match(line(r, 'fullSister').reason, /son is alive/);
  assert.equal(Math.round(line(r, 'son').percent * 10) / 10, 47.2);
  assert.equal(Math.round(line(r, 'daughter').percent * 10) / 10, 23.6);
});

test('awl: husband, two full sisters, mother (base 6 rises to 8)', async () => {
  const { calculateFaraid } = await load();
  const r = calculateFaraid({ husband: 1, fullSister: 2, mother: 1 }, { sex: 'f' });
  assert.equal(r.awl, true);
  assert.equal(share(r, 'husband'), '3/8');
  assert.equal(share(r, 'fullSister'), '1/2');
  assert.equal(per(r, 'fullSister'), '1/4');
  assert.equal(share(r, 'mother'), '1/8');
});

test('awl: wife, two daughters, both parents (base 24 rises to 27)', async () => {
  const { calculateFaraid } = await load();
  const r = calculateFaraid({ wife: 1, daughter: 2, father: 1, mother: 1 });
  assert.equal(r.awl, true);
  assert.equal(share(r, 'wife'), '1/9');
  assert.equal(share(r, 'daughter'), '16/27');
  assert.equal(share(r, 'father'), '4/27');
  assert.equal(share(r, 'mother'), '4/27');
});

test('Umariyyatain: mother takes one third of what is left after the spouse', async () => {
  const { calculateFaraid } = await load();
  const w = calculateFaraid({ wife: 1, father: 1, mother: 1 });
  assert.deepEqual([share(w, 'wife'), share(w, 'mother'), share(w, 'father')], ['1/4', '1/4', '1/2']);
  const h = calculateFaraid({ husband: 1, father: 1, mother: 1 }, { sex: 'f' });
  assert.deepEqual([share(h, 'husband'), share(h, 'mother'), share(h, 'father')], ['1/2', '1/6', '1/3']);
});

test('mother one third without children or siblings, one sixth with two siblings', async () => {
  const { calculateFaraid } = await load();
  assert.equal(share(calculateFaraid({ mother: 1, father: 1 }), 'mother'), '1/3');
  const r = calculateFaraid({ mother: 1, fullBrother: 2 });
  assert.equal(share(r, 'mother'), '1/6');
  assert.equal(share(r, 'fullBrother'), '5/6');
});

test('father: one sixth with a son, sixth plus remainder with only a daughter', async () => {
  const { calculateFaraid } = await load();
  const a = calculateFaraid({ father: 1, son: 1 });
  assert.deepEqual([share(a, 'father'), share(a, 'son')], ['1/6', '5/6']);
  const b = calculateFaraid({ father: 1, daughter: 1 });
  assert.deepEqual([share(b, 'father'), share(b, 'daughter')], ['1/2', '1/2']);
  assert.equal(line(b, 'father').basis, 'fixed+residue');
});

test('radd: remainder returns to heirs other than a spouse', async () => {
  const { calculateFaraid } = await load();
  const only = calculateFaraid({ daughter: 1 });
  assert.equal(share(only, 'daughter'), '1/1');
  const r = calculateFaraid({ wife: 1, daughter: 1 });
  assert.equal(r.radd, true);
  assert.equal(share(r, 'wife'), '1/8');
  assert.equal(share(r, 'daughter'), '7/8');
  const m = calculateFaraid({ mother: 1, daughter: 1 });
  assert.equal(share(m, 'mother'), '1/4');
  assert.equal(share(m, 'daughter'), '3/4');
});

test('only a spouse: the rest is reported as not covered', async () => {
  const { calculateFaraid } = await load();
  const r = calculateFaraid({ wife: 2 });
  assert.equal(share(r, 'wife'), '1/4');
  assert.equal(per(r, 'wife'), '1/8');
  assert.equal(`${r.unallocated.n}/${r.unallocated.d}`, '3/4');
});

test('son’s daughter completes two thirds; sister takes the rest with daughters', async () => {
  const { calculateFaraid } = await load();
  const r = calculateFaraid({ daughter: 1, sonsDaughter: 1, fullSister: 1 });
  assert.deepEqual([share(r, 'daughter'), share(r, 'sonsDaughter'), share(r, 'fullSister')], ['1/2', '1/6', '1/3']);
  const two = calculateFaraid({ daughter: 2, sonsDaughter: 1, fullUncle: 1 });
  assert.equal(line(two, 'sonsDaughter').inherits, false);
  assert.equal(share(two, 'fullUncle'), '1/3');
});

test('full sister with a daughter blocks a paternal half-brother', async () => {
  const { calculateFaraid } = await load();
  const r = calculateFaraid({ daughter: 1, fullSister: 1, paternalBrother: 1 });
  assert.equal(share(r, 'fullSister'), '1/2');
  assert.equal(line(r, 'paternalBrother').inherits, false);
});

test('paternal half-sister: one sixth beside one full sister, none beside two', async () => {
  const { calculateFaraid } = await load();
  const a = calculateFaraid({ fullSister: 1, paternalSister: 1, fullUncle: 1 });
  assert.deepEqual([share(a, 'fullSister'), share(a, 'paternalSister'), share(a, 'fullUncle')], ['1/2', '1/6', '1/3']);
  const b = calculateFaraid({ fullSister: 2, paternalSister: 1, fullUncle: 1 });
  assert.equal(line(b, 'paternalSister').inherits, false);
});

test('maternal half-siblings share one third equally and are blocked by children', async () => {
  const { calculateFaraid } = await load();
  const r = calculateFaraid({ maternalBrother: 1, maternalSister: 1, fullUncle: 1 });
  assert.deepEqual([share(r, 'maternalBrother'), share(r, 'maternalSister'), share(r, 'fullUncle')], ['1/6', '1/6', '2/3']);
  const b = calculateFaraid({ maternalBrother: 1, daughter: 1 });
  assert.equal(line(b, 'maternalBrother').inherits, false);
});

test('mushtarakah follows the Hanafi view and adds a scholar note', async () => {
  const { calculateFaraid } = await load();
  const r = calculateFaraid({ husband: 1, mother: 1, maternalBrother: 2, fullBrother: 1 }, { sex: 'f' });
  assert.deepEqual([share(r, 'husband'), share(r, 'mother'), share(r, 'maternalBrother')], ['1/2', '1/6', '1/3']);
  assert.equal(line(r, 'fullBrother').inherits, false);
  assert.ok(r.scholarNotes.length > 0);
});

test('grandmothers share one sixth; father blocks the paternal grandmother', async () => {
  const { calculateFaraid } = await load();
  const r = calculateFaraid({ paternalGrandmother: 1, maternalGrandmother: 1, son: 1 });
  assert.deepEqual([share(r, 'paternalGrandmother'), share(r, 'maternalGrandmother'), share(r, 'son')], ['1/12', '1/12', '5/6']);
  const f = calculateFaraid({ paternalGrandmother: 1, maternalGrandmother: 1, father: 1 });
  assert.equal(line(f, 'paternalGrandmother').inherits, false);
  assert.equal(share(f, 'maternalGrandmother'), '1/6');
});

test('grandfather takes the father’s place; distant relatives follow nearest first', async () => {
  const { calculateFaraid } = await load();
  const g = calculateFaraid({ paternalGrandfather: 1, fullBrother: 1 });
  assert.equal(share(g, 'paternalGrandfather'), '1/1');
  assert.equal(line(g, 'fullBrother').inherits, false);
  assert.ok(g.scholarNotes.length > 0);
  const d = calculateFaraid({ fullUncle: 1, fullCousin: 3, fullNephew: 1 });
  assert.equal(share(d, 'fullNephew'), '1/1');
  assert.equal(line(d, 'fullUncle').inherits, false);
});

test('spouse follows the will-maker’s sex; counts are clamped', async () => {
  const { calculateFaraid, normaliseCounts } = await load();
  assert.equal(normaliseCounts({ husband: 1, wife: 9 }, 'm').wife, 4);
  assert.equal(normaliseCounts({ husband: 1 }, 'm').husband, 0);
  assert.equal(normaliseCounts({ mother: 3, son: -2 }).mother, 1);
  assert.equal(calculateFaraid({ husband: 1, son: 1 }, { sex: 'm' }).heirs.find((h) => h.key === 'husband'), undefined);
});

test('property: shares plus anything not covered always add to the whole estate', async () => {
  const { calculateFaraid, HEIRS } = await load();
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 4000; i += 1) {
    const sex = rnd(2) ? 'm' : 'f';
    const counts = {};
    for (const h of HEIRS) if (rnd(4) === 0) counts[h.key] = 1 + rnd(Math.min(h.max, 3));
    const r = calculateFaraid(counts, { sex });
    if (!r.heirs.some((h) => h.inherits) && r.unallocated.n === 0) {
      assert.equal(r.recorded, 0, JSON.stringify(counts));
      continue;
    }
    const sum = r.heirs.reduce((s, h) => s + h.share.n / h.share.d, 0) + r.unallocated.n / r.unallocated.d;
    assert.ok(Math.abs(sum - 1) < 1e-9, `sum ${sum} for ${JSON.stringify(counts)} (${sex})`);
    for (const h of r.heirs) assert.ok(h.share.n >= 0);
  }
});
