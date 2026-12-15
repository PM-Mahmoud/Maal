// shared/faraid.mjs — Islamic inheritance (faraid) shares for the Estate
// planning Islamic will. Pure, no I/O; the page and the server both use it.
//
// Method: Hanafi school throughout (Mahmoud's chosen reference calculator,
// checked 15 Dec 2026, follows the Hanafi school too):
//   1. Fixed shares (fard) for the Quranic heirs, after blocking (hajb).
//   2. The nearest male agnate group (asaba) takes what is left, males twice
//      females where they inherit together. Full or paternal sisters become
//      residuaries "with others" when the deceased leaves a daughter or son's
//      daughter and no brother of theirs.
//   3. If fixed shares add up to more than the estate, each is reduced in
//      proportion (awl). If something is left with no residuary, it returns to
//      the fixed-share heirs other than a spouse (radd). If only a spouse is
//      left, the remainder is reported as not covered by fixed shares.
// Where schools differ (grandfather with siblings, the shared case
// "mushtarakah", radd), the result carries a scholar note. Every result is an
// example to be checked by a qualified scholar; the screens say so.
//
// Shares are exact fractions (BigInt) of the estate left after funeral costs,
// debts and the bequest. Covered by test/faraid.test.js.

/** The 29 heirs the Surviving relatives step records, in display order. */
export const HEIRS = Object.freeze([
  // Spouse
  { key: "husband", label: "Husband", plural: "Husband", group: "spouse", sex: "m", max: 1, hint: "Legally married", only: "woman" },
  { key: "wife", label: "Wife", plural: "Wives", group: "spouse", sex: "f", max: 4, hint: "Legally married. Includes a divorced wife still in her iddah", only: "man" },
  // Children and grandchildren
  { key: "son", label: "Son", plural: "Sons", group: "children", sex: "m", max: 30, hint: "Your own sons. Not adopted or step-sons" },
  { key: "daughter", label: "Daughter", plural: "Daughters", group: "children", sex: "f", max: 30, hint: "Your own daughters. Not adopted or step-daughters" },
  { key: "sonsSon", label: "Son’s son", plural: "Son’s sons", group: "children", sex: "m", max: 30, hint: "Grandsons through a son only" },
  { key: "sonsDaughter", label: "Son’s daughter", plural: "Son’s daughters", group: "children", sex: "f", max: 30, hint: "Granddaughters through a son only" },
  // Parents and grandparents
  { key: "father", label: "Father", plural: "Father", group: "parents", sex: "m", max: 1, hint: "Alive today" },
  { key: "mother", label: "Mother", plural: "Mother", group: "parents", sex: "f", max: 1, hint: "Alive today" },
  { key: "paternalGrandfather", label: "Father’s father", plural: "Father’s father", group: "parents", sex: "m", max: 1, hint: "Paternal grandfather" },
  { key: "paternalGrandmother", label: "Father’s mother", plural: "Father’s mother", group: "parents", sex: "f", max: 1, hint: "Paternal grandmother" },
  { key: "maternalGrandmother", label: "Mother’s mother", plural: "Mother’s mother", group: "parents", sex: "f", max: 1, hint: "Maternal grandmother" },
  // Brothers and sisters
  { key: "fullBrother", label: "Full brother", plural: "Full brothers", group: "siblings", sex: "m", max: 30, hint: "Same mother and father" },
  { key: "fullSister", label: "Full sister", plural: "Full sisters", group: "siblings", sex: "f", max: 30, hint: "Same mother and father" },
  { key: "paternalBrother", label: "Paternal half-brother", plural: "Paternal half-brothers", group: "siblings", sex: "m", max: 30, hint: "Same father only" },
  { key: "paternalSister", label: "Paternal half-sister", plural: "Paternal half-sisters", group: "siblings", sex: "f", max: 30, hint: "Same father only" },
  { key: "maternalBrother", label: "Maternal half-brother", plural: "Maternal half-brothers", group: "siblings", sex: "m", max: 30, hint: "Same mother only" },
  { key: "maternalSister", label: "Maternal half-sister", plural: "Maternal half-sisters", group: "siblings", sex: "f", max: 30, hint: "Same mother only" },
  // Nephews, uncles and cousins (male agnates; residuary only)
  { key: "fullNephew", label: "Full brother’s son", plural: "Full brother’s sons", group: "distant", sex: "m", max: 30, hint: "Nephews" },
  { key: "paternalNephew", label: "Paternal half-brother’s son", plural: "Paternal half-brother’s sons", group: "distant", sex: "m", max: 30, hint: "Nephews" },
  { key: "fullNephewSon", label: "Full brother’s son’s son", plural: "Full brother’s son’s sons", group: "distant", sex: "m", max: 30, hint: "Sons of those nephews" },
  { key: "paternalNephewSon", label: "Paternal half-brother’s son’s son", plural: "Paternal half-brother’s son’s sons", group: "distant", sex: "m", max: 30, hint: "Sons of those nephews" },
  { key: "fullUncle", label: "Full paternal uncle", plural: "Full paternal uncles", group: "distant", sex: "m", max: 30, hint: "Your father’s full brothers" },
  { key: "paternalUncle", label: "Paternal half-uncle", plural: "Paternal half-uncles", group: "distant", sex: "m", max: 30, hint: "Your father’s brothers through his father" },
  { key: "fullCousin", label: "Full uncle’s son", plural: "Full uncle’s sons", group: "distant", sex: "m", max: 30, hint: "Cousins" },
  { key: "paternalCousin", label: "Paternal half-uncle’s son", plural: "Paternal half-uncle’s sons", group: "distant", sex: "m", max: 30, hint: "Cousins" },
  { key: "fullCousinSon", label: "Full cousin’s son", plural: "Full cousin’s sons", group: "distant", sex: "m", max: 30, hint: "Sons of those cousins" },
  { key: "paternalCousinSon", label: "Paternal half-cousin’s son", plural: "Paternal half-cousin’s sons", group: "distant", sex: "m", max: 30, hint: "Sons of those cousins" },
  { key: "fullCousinGrandson", label: "Full cousin’s grandson", plural: "Full cousin’s grandsons", group: "distant", sex: "m", max: 30, hint: "Their sons’ sons" },
  { key: "paternalCousinGrandson", label: "Paternal half-cousin’s grandson", plural: "Paternal half-cousin’s grandsons", group: "distant", sex: "m", max: 30, hint: "Their sons’ sons" },
]);

export const HEIR_GROUPS = Object.freeze([
  { key: "spouse", label: "Spouse" },
  { key: "children", label: "Children and grandchildren" },
  { key: "parents", label: "Parents and grandparents" },
  { key: "siblings", label: "Brothers and sisters" },
  { key: "distant", label: "Nephews, uncles and cousins" },
]);

const BY_KEY = Object.freeze(Object.fromEntries(HEIRS.map((h) => [h.key, h])));
export const heirInfo = (key) => BY_KEY[key] || null;

/** Male agnates after brothers, nearest first. Each blocks everyone after it. */
const DISTANT = Object.freeze(HEIRS.filter((h) => h.group === "distant").map((h) => h.key));

// ── Exact fractions ────────────────────────────────────────────────────────
const gcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a || 1n; };
const F = (n, d = 1n) => {
  n = BigInt(n); d = BigInt(d);
  if (d < 0n) { n = -n; d = -d; }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
};
const ZERO = F(0);
const ONE = F(1);
const add = (a, b) => F(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a, b) => F(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a, b) => F(a.n * b.n, a.d * b.d);
const div = (a, b) => F(a.n * b.d, a.d * b.n);
const cmp = (a, b) => { const x = a.n * b.d - b.n * a.d; return x > 0n ? 1 : x < 0n ? -1 : 0; };
const isZero = (a) => a.n === 0n;
const lcm = (a, b) => (a / gcd(a, b)) * b;
const toNum = (a) => Number(a.n) / Number(a.d);

/** Clean counts: whole numbers between 0 and each heir's max; spouse by sex. */
export function normaliseCounts(raw = {}, sex = "m") {
  const out = {};
  for (const h of HEIRS) {
    let v = Math.floor(Number(raw[h.key]) || 0);
    if (!Number.isFinite(v) || v < 0) v = 0;
    if (v > h.max) v = h.max;
    if (h.only === "man" && sex !== "m") v = 0;
    if (h.only === "woman" && sex !== "f") v = 0;
    out[h.key] = v;
  }
  return out;
}

/**
 * Work out faraid shares.
 * @param {Record<string, number>} rawCounts heir key → number alive and Muslim
 * @param {{ sex?: "m" | "f" }} opts the person making the will
 */
export function calculateFaraid(rawCounts = {}, { sex = "m" } = {}) {
  const c = normaliseCounts(rawCounts, sex);
  const has = (k) => c[k] > 0;
  const fard = {}; // key → fraction for the whole group
  const reasons = {}; // key → why
  const blocked = {}; // key → why not
  const notes = [];
  const scholarNotes = [];

  const children = has("son") || has("daughter");
  const desc = children || has("sonsSon") || has("sonsDaughter");
  const maleDesc = has("son") || has("sonsSon");
  const femaleDesc = has("daughter") || has("sonsDaughter");
  const siblings = ["fullBrother", "fullSister", "paternalBrother", "paternalSister", "maternalBrother", "maternalSister"]
    .reduce((s, k) => s + c[k], 0);
  const descWord = children ? "you have children" : "you have grandchildren through a son";
  const maleDescName = has("son") ? "a son" : "a son’s son";

  // Spouse
  if (has("husband")) {
    fard.husband = desc ? F(1, 4) : F(1, 2);
    reasons.husband = desc ? `One quarter, because ${descWord}` : "One half, because you have no children";
  }
  if (has("wife")) {
    fard.wife = desc ? F(1, 8) : F(1, 4);
    const each = c.wife > 1 ? `, shared equally between ${c.wife} wives` : "";
    reasons.wife = (desc ? `One eighth, because ${descWord}` : "One quarter, because you have no children") + each;
  }

  // Father and grandfather
  const fatherLike = has("father") ? "father" : has("paternalGrandfather") ? "paternalGrandfather" : null;
  if (has("father") && has("paternalGrandfather")) blocked.paternalGrandfather = "Doesn’t inherit, because your father is alive";
  let fatherResiduary = false;
  if (fatherLike) {
    const who = fatherLike === "father" ? "father" : "grandfather";
    if (maleDesc) {
      fard[fatherLike] = F(1, 6);
      reasons[fatherLike] = `One sixth, because ${descWord}`;
    } else if (desc) {
      fard[fatherLike] = F(1, 6);
      fatherResiduary = true;
      reasons[fatherLike] = "One sixth, plus anything left after the other fixed shares";
    } else {
      fatherResiduary = true;
      reasons[fatherLike] = `What’s left after the fixed shares, as the nearest male relative`;
    }
    if (who === "grandfather" && siblings > 0 && !maleDesc) {
      scholarNotes.push("Your grandfather and your brothers or sisters: schools differ. This follows the Hanafi view: a grandfather takes the father’s place and your brothers and sisters don’t inherit. Other schools let them share.");
    }
  }

  // Mother
  if (has("mother")) {
    const spouse = has("husband") ? "husband" : has("wife") ? "wife" : null;
    if (desc) { fard.mother = F(1, 6); reasons.mother = `One sixth, because ${descWord}`; }
    else if (siblings >= 2) { fard.mother = F(1, 6); reasons.mother = "One sixth, because you have two or more brothers or sisters"; }
    else if (spouse && has("father")) {
      // Umariyyatain: one third of what's left after the spouse's share.
      fard.mother = mul(F(1, 3), sub(ONE, fard[spouse]));
      reasons.mother = `One third of what’s left after your ${spouse === "husband" ? "husband’s" : "wife’s"} share`;
      notes.push("With a spouse and both parents and no children, your mother receives one third of what’s left after the spouse’s share (known as the ‘Umariyyatain’).");
    } else { fard.mother = F(1, 3); reasons.mother = "One third, because you have no children and fewer than two brothers or sisters"; }
  }

  // Grandmothers share one sixth.
  if (has("paternalGrandmother") && (has("father") || has("mother"))) {
    blocked.paternalGrandmother = has("mother") ? "Doesn’t inherit, because your mother is alive" : "Doesn’t inherit, because your father is alive";
  }
  if (has("maternalGrandmother") && has("mother")) blocked.maternalGrandmother = "Doesn’t inherit, because your mother is alive";
  const grannies = ["paternalGrandmother", "maternalGrandmother"].filter((k) => has(k) && !blocked[k]);
  if (grannies.length) {
    const sixth = F(1, 6);
    for (const k of grannies) {
      fard[k] = grannies.length === 2 ? F(1, 12) : sixth;
      reasons[k] = grannies.length === 2 ? "Shares one sixth with your other grandmother" : "One sixth, as a grandmother";
    }
  }

  // Daughters
  if (has("daughter") && !has("son")) {
    fard.daughter = c.daughter === 1 ? F(1, 2) : F(2, 3);
    reasons.daughter = c.daughter === 1 ? "One half, as your only child" : `Two thirds, shared equally between ${c.daughter} daughters`;
  }

  // Son's children
  if (has("son")) {
    if (has("sonsSon")) blocked.sonsSon = "Doesn’t inherit, because a son is alive";
    if (has("sonsDaughter")) blocked.sonsDaughter = "Doesn’t inherit, because a son is alive";
  } else if (has("sonsDaughter") && !has("sonsSon")) {
    if (c.daughter === 0) {
      fard.sonsDaughter = c.sonsDaughter === 1 ? F(1, 2) : F(2, 3);
      reasons.sonsDaughter = c.sonsDaughter === 1 ? "One half, as there are no children" : `Two thirds, shared equally between ${c.sonsDaughter} granddaughters`;
    } else if (c.daughter === 1) {
      fard.sonsDaughter = F(1, 6);
      reasons.sonsDaughter = "One sixth, which completes two thirds with your daughter’s half";
    } else {
      blocked.sonsDaughter = "Doesn’t inherit, because two or more daughters already take two thirds";
    }
  }

  // Maternal half-siblings (equal shares, men and women alike)
  const maternal = c.maternalBrother + c.maternalSister;
  if (maternal > 0) {
    const reason = desc ? `Doesn’t inherit, because ${descWord}` : has("father") ? "Doesn’t inherit, because your father is alive"
      : has("paternalGrandfather") ? "Doesn’t inherit, because your grandfather is alive" : null;
    if (reason) {
      if (has("maternalBrother")) blocked.maternalBrother = reason;
      if (has("maternalSister")) blocked.maternalSister = reason;
    } else {
      const total = maternal === 1 ? F(1, 6) : F(1, 3);
      const why = maternal === 1 ? "One sixth, as your only maternal half-sibling" : "Shares one third equally with your other maternal half-siblings";
      for (const k of ["maternalBrother", "maternalSister"]) {
        if (!has(k)) continue;
        fard[k] = mul(total, F(c[k], maternal));
        reasons[k] = why;
      }
    }
  }

  // Full and paternal siblings
  const siblingBlock = maleDesc ? `Doesn’t inherit, because ${maleDescName} is alive`
    : has("father") ? "Doesn’t inherit, because your father is alive"
    : has("paternalGrandfather") ? "Doesn’t inherit, because your grandfather is alive" : null;
  let fullSisterWithOthers = false;
  let paternalSisterWithOthers = false;
  if (siblingBlock) {
    for (const k of ["fullBrother", "fullSister", "paternalBrother", "paternalSister"]) if (has(k)) blocked[k] = siblingBlock;
  } else {
    if (has("fullSister") && !has("fullBrother")) {
      if (femaleDesc) fullSisterWithOthers = true;
      else {
        fard.fullSister = c.fullSister === 1 ? F(1, 2) : F(2, 3);
        reasons.fullSister = c.fullSister === 1 ? "One half, as there are no children or brothers" : `Two thirds, shared equally between ${c.fullSister} sisters`;
      }
    }
    const fullBlocks = has("fullBrother") ? "Doesn’t inherit, because a full brother is alive"
      : fullSisterWithOthers ? "Doesn’t inherit, because your full sister takes what’s left with your daughters" : null;
    if (fullBlocks) {
      if (has("paternalBrother")) blocked.paternalBrother = fullBlocks;
      if (has("paternalSister")) blocked.paternalSister = fullBlocks;
    } else if (has("paternalSister") && !has("paternalBrother")) {
      if (femaleDesc && !has("fullSister")) paternalSisterWithOthers = true;
      else if (c.fullSister === 1) { fard.paternalSister = F(1, 6); reasons.paternalSister = "One sixth, which completes two thirds with your full sister’s half"; }
      else if (c.fullSister >= 2) blocked.paternalSister = "Doesn’t inherit, because two or more full sisters already take two thirds";
      else {
        fard.paternalSister = c.paternalSister === 1 ? F(1, 2) : F(2, 3);
        reasons.paternalSister = c.paternalSister === 1 ? "One half, as there are no children or full siblings" : `Two thirds, shared equally between ${c.paternalSister} sisters`;
      }
    }
  }

  // The residuary (asaba): the nearest group present takes what's left.
  const groups = [
    { keys: ["son", "daughter"], when: has("son"), why: { son: "With a daughter, a son receives twice her share of the remainder", daughter: "Shares the remainder with her brother, at half his share" }, soloWhy: "What’s left after the fixed shares, shared equally between sons" },
    { keys: ["sonsSon", "sonsDaughter"], when: !has("son") && has("sonsSon"), why: { sonsSon: "With a granddaughter, a grandson receives twice her share of the remainder", sonsDaughter: "Shares the remainder with her brother, at half his share" }, soloWhy: "What’s left after the fixed shares, as the nearest male relative" },
    { keys: [fatherLike], when: !!fatherLike && fatherResiduary },
    { keys: ["fullBrother", "fullSister"], when: !siblingBlock && has("fullBrother"), why: { fullBrother: "A brother receives twice his sister’s share of the remainder", fullSister: "Shares the remainder with her brother, at half his share" }, soloWhy: "What’s left after the fixed shares, as the nearest male relative" },
    { keys: ["fullSister"], when: fullSisterWithOthers, soloWhy: "What’s left after the fixed shares, together with your daughters" },
    { keys: ["paternalBrother", "paternalSister"], when: !siblingBlock && !has("fullBrother") && !fullSisterWithOthers && has("paternalBrother"), why: { paternalBrother: "A brother receives twice his sister’s share of the remainder", paternalSister: "Shares the remainder with her brother, at half his share" }, soloWhy: "What’s left after the fixed shares, as the nearest male relative" },
    { keys: ["paternalSister"], when: paternalSisterWithOthers, soloWhy: "What’s left after the fixed shares, together with your daughters" },
  ];
  let residuary = groups.find((g) => g.when) || null;
  const closerMale = maleDesc ? maleDescName : fatherLike === "father" ? "your father" : fatherLike ? "your grandfather"
    : !siblingBlock && has("fullBrother") ? "a full brother" : fullSisterWithOthers ? "your full sister"
    : !siblingBlock && !fullSisterWithOthers && has("paternalBrother") ? "a paternal half-brother" : paternalSisterWithOthers ? "your paternal half-sister" : null;
  for (const k of DISTANT) {
    if (!has(k)) continue;
    if (closerMale) { blocked[k] = `Doesn’t inherit, because ${closerMale} is alive`; continue; }
    if (!residuary) { residuary = { keys: [k], when: true, soloWhy: "What’s left after the fixed shares, as the nearest male relative" }; continue; }
    blocked[k] = `Doesn’t inherit, because a closer male relative (${heirInfo(residuary.keys[0]).plural.toLowerCase()}) inherits`;
  }

  // Totals
  let fixedSum = Object.values(fard).reduce(add, ZERO);
  let awl = false, radd = false;
  let unallocated = ZERO;
  const total = { ...fard };
  const residue = sub(ONE, fixedSum);

  if (cmp(fixedSum, ONE) > 0) {
    awl = true;
    for (const k of Object.keys(total)) total[k] = div(total[k], fixedSum);
    notes.push("The fixed shares add up to more than the estate, so each is reduced in proportion (‘awl).");
    if (residuary) for (const k of residuary.keys) if (has(k) && !fard[k]) blocked[k] = "Nothing is left after the fixed shares, which are each reduced";
  } else if (residuary && cmp(residue, ZERO) > 0) {
    const weight = (k) => BigInt(c[k]) * (heirInfo(k).sex === "m" && residuary.keys.length > 1 ? 2n : 1n);
    const w = residuary.keys.filter(has).reduce((s, k) => s + weight(k), 0n);
    for (const k of residuary.keys) {
      if (!has(k)) continue;
      const part = mul(residue, F(weight(k), w));
      total[k] = fard[k] ? add(fard[k], part) : part;
      if (!fard[k]) reasons[k] = residuary.why?.[k] && residuary.keys.filter(has).length > 1 ? residuary.why[k] : residuary.soloWhy || reasons[k];
    }
  } else if (residuary) {
    for (const k of residuary.keys) {
      if (!has(k) || fard[k]) continue;
      blocked[k] = "Nothing is left after the fixed shares";
    }
    if (residuary.keys.includes("fullBrother") && maternal >= 2) {
      scholarNotes.push("Your full brothers receive nothing here, while your maternal half-siblings share one third. This follows the Hanafi view. Some schools let full brothers share that third with them (the ‘shared case’).");
    }
  } else if (cmp(residue, ZERO) > 0) {
    const returnees = Object.keys(fard).filter((k) => k !== "husband" && k !== "wife");
    if (returnees.length) {
      radd = true;
      const spouse = ["husband", "wife"].filter((k) => fard[k]).reduce((s, k) => add(s, fard[k]), ZERO);
      const base = returnees.reduce((s, k) => add(s, fard[k]), ZERO);
      const pool = sub(ONE, spouse);
      for (const k of returnees) total[k] = mul(pool, div(fard[k], base));
      notes.push("Something is left after the fixed shares and no one takes the remainder, so it returns to the heirs other than a spouse, in proportion to their shares (radd).");
      if (spouse.n > 0n) scholarNotes.push("Returning the remainder (radd) excludes a spouse in most schools. Some return it to a spouse too when no other heir is left.");
    } else {
      unallocated = residue;
      notes.push(Object.keys(fard).length
        ? "Something is left after your spouse’s share and no relative here takes it. Schools differ on whether it returns to your spouse or goes to more distant relatives, like a daughter’s children. Ask a scholar."
        : "None of the relatives you recorded inherit a fixed share or the remainder. Ask a scholar how your estate should pass.");
    }
  }

  // Lines in display order, with per-person shares.
  const heirs = [];
  for (const h of HEIRS) {
    if (!has(h.key)) continue;
    const t = total[h.key];
    if (blocked[h.key] || !t || isZero(t)) {
      heirs.push({ key: h.key, label: h.label, plural: h.plural, count: c[h.key], inherits: false, reason: blocked[h.key] || "Doesn’t inherit here",
        share: { n: 0, d: 1 }, perPerson: { n: 0, d: 1 }, percent: 0, perPersonPercent: 0, basis: "none" });
      continue;
    }
    const per = div(t, F(c[h.key]));
    const residual = residuary?.keys.includes(h.key) && !awl;
    heirs.push({
      key: h.key, label: h.label, plural: h.plural, count: c[h.key], inherits: true, reason: reasons[h.key] || "",
      share: { n: Number(t.n), d: Number(t.d) }, perPerson: { n: Number(per.n), d: Number(per.d) },
      percent: toNum(t) * 100, perPersonPercent: toNum(per) * 100,
      basis: fard[h.key] && residual && !isZero(sub(t, fard[h.key])) ? "fixed+residue" : residual && !fard[h.key] ? "residue" : radd ? "fixed+radd" : "fixed",
    });
  }
  // Common base for residuary shares (34/72 style), reduced fractions otherwise.
  let base = 1n;
  for (const l of heirs) if (l.inherits) base = lcm(base, BigInt(l.perPerson.d));
  for (const l of heirs) {
    l.display = !l.inherits ? "—" : l.basis === "fixed" ? `${l.perPerson.n}/${l.perPerson.d}`
      : `${Number(BigInt(l.perPerson.n) * (base / BigInt(l.perPerson.d)))}/${Number(base)}`;
  }
  const allocated = heirs.filter((l) => l.inherits).reduce((s, l) => add(s, F(l.share.n, l.share.d)), ZERO);
  return {
    counts: c, heirs, awl, radd, notes, scholarNotes,
    unallocated: { n: Number(unallocated.n), d: Number(unallocated.d) }, unallocatedPercent: toNum(unallocated) * 100,
    allocatedCheck: { n: Number(allocated.n), d: Number(allocated.d) },
    recorded: Object.values(c).reduce((s, v) => s + v, 0),
  };
}

/** "1/6" style text for a share object. */
export const fractionText = (f) => (f && f.n ? `${f.n}/${f.d}` : "—");
/** One decimal place, like the design (47.2%). */
export const percentText = (p) => `${(Math.round(p * 10) / 10).toFixed(1).replace(/\.0$/, "")}%`;
