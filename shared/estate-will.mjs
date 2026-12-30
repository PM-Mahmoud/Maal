// shared/estate-will.mjs — the will builder's data model, validation and
// plain-English summaries (Services → Estate planning, Figma page 31).
// Pure; the page and the server both use it, and the server re-validates
// everything it stores. Covered by test/estate-will.test.js.
//
// Percentages are basis points (1% = 100 bps) so splits are exact integers.

import { calculateFaraid, HEIRS, percentText } from "./faraid.mjs";
import { pdfText, unprintable } from "./pdf-text.mjs";

export const TOTAL_BPS = 10000;
export const BEQUEST_LIMIT_BPS = 3333; // one third, shown as 33.33%
export const MAX_PEOPLE = 40;
export const MAX_ASSETS = 60;
export const MAX_GIFTS = 30;
export const TEXT_MAX = 2000;
export const NAME_MAX = 80;
/** Age a young beneficiary receives their share (held on trust until then). */
export const TRUST_AGES = Object.freeze([18, 21, 25, 30]);
export const DEFAULT_TRUST_AGE = 25;

export const WILL_TYPES = Object.freeze({
  basic: { key: "basic", name: "Basic will", badge: "Basic will", blurb: "A clear will for most people getting started.",
    points: ["Executor and a backup", "Guardians for children under 18", "Gifts and who inherits", "Funeral wishes"] },
  full: { key: "full", name: "Full will", badge: "Full will", blurb: "Your will, plus the documents that cover you while you’re alive.",
    points: ["Everything in the Basic will", "Enduring power of attorney", "Enduring guardian", "Wills for you and your partner"] },
  islamic: { key: "islamic", name: "Islamic will", badge: "Islamic will", blurb: "A will that follows faraid, with your surviving relatives recorded.",
    points: ["Everything in the Full will", "Records your surviving relatives", "Shows the fixed share for each heir", "Bequest of up to one third to others"] },
});

/** A will's name inside a sentence: "basic will", but "Islamic will" keeps its capital. */
export const willNameInText = (type) => (type === "islamic" ? WILL_TYPES[type].name : WILL_TYPES[type].name.toLowerCase());

export const AU_STATES = Object.freeze({
  ACT: "Australian Capital Territory", NSW: "New South Wales", NT: "Northern Territory", QLD: "Queensland",
  SA: "South Australia", TAS: "Tasmania", VIC: "Victoria", WA: "Western Australia",
});

export const RELATIONSHIP_STATUSES = Object.freeze({
  single: "Single", married: "Married", de_facto: "De facto", separated: "Separated", divorced: "Divorced", widowed: "Widowed",
});

/** Relationship to the will-maker. `heir` maps to a faraid heir for naming rows. */
export const RELATIONSHIPS = Object.freeze({
  wife: { label: "Wife", partner: true, heir: "wife" },
  husband: { label: "Husband", partner: true, heir: "husband" },
  partner: { label: "Partner", partner: true },
  son: { label: "Son", child: true, heir: "son" },
  daughter: { label: "Daughter", child: true, heir: "daughter" },
  mother: { label: "Mother", heir: "mother" },
  father: { label: "Father", heir: "father" },
  sister: { label: "Sister", heir: "fullSister" },
  brother: { label: "Brother", heir: "fullBrother" },
  grandchild: { label: "Grandchild" },
  relative: { label: "Other relative" },
  friend: { label: "Friend" },
  charity: { label: "Charity", charity: true },
});

export const FUNERAL_OPTIONS = Object.freeze({ islamic_burial: "Islamic burial", burial: "Burial", cremation: "Cremation", none: "No preference" });
export const ORGAN_OPTIONS = Object.freeze({ yes: "Yes", no: "No", unstated: "Not stated" });
export const ASSET_KINDS = Object.freeze({
  property: "Property", bank: "Bank account", savings: "Savings account", investments: "Investments",
  vehicle: "Vehicle", super: "Super fund", business: "Business", other: "Other",
});

/** Builder steps. Who inherits has three parts for an Islamic will. */
export const STEPS = Object.freeze([
  { key: "basics", n: 1, label: "Basics" },
  { key: "executors", n: 2, label: "Executors" },
  { key: "assets", n: 3, label: "Assets" },
  { key: "inherits", n: 4, label: "Who inherits", parts: ["relatives", "shares", "bequest"] },
  { key: "instructions", n: 5, label: "Special instructions" },
  { key: "review", n: 6, label: "Review" },
]);
export const ISLAMIC_PARTS = Object.freeze([
  { key: "relatives", label: "Surviving relatives" }, { key: "shares", label: "Shares" }, { key: "bequest", label: "Bequest" },
]);
/** Every screen of the builder, in order, for a will type. */
export function screensFor(type) {
  return type === "islamic"
    ? ["basics", "executors", "assets", "relatives", "shares", "bequest", "instructions", "review"]
    : ["basics", "executors", "assets", "inherits", "instructions", "review"];
}

// ── Helpers ────────────────────────────────────────────────────────────────
const str = (v, max = NAME_MAX) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const text = (v, max = TEXT_MAX) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, max) : "");
const pick = (v, obj, dflt) => (typeof v === "string" && Object.prototype.hasOwnProperty.call(obj, v) ? v : dflt);
const id = (v) => (typeof v === "string" && /^[a-z0-9_-]{1,40}$/i.test(v) ? v : null);
const bps = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, TOTAL_BPS) : 0; };
export const isoDate = (v) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Names on legal documents use English (Latin) letters, as on Australian ID. */
export const isLatinName = (v) => /^[\p{Script=Latin}\p{M}\s'’.,&()-]*$/u.test(String(v || ""));

/** Will print on the documents: Latin letters the PDF fonts can draw. */
export const printsAsName = (v) => isLatinName(v) && !unprintable(v);
/** An Australian mobile, typed as 04… or +61 4…. */
export const isAuMobile = (v) => /^(?:0|61|610|0061)4\d{8}$/.test(String(v || "").replace(/\D/g, ""));

export const fullName = (p) => (p ? [p.firstName, p.lastName].filter(Boolean).join(" ") : "");
export const initials = (p) => {
  const parts = fullName(p).split(" ").filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
};
export const relLabel = (r) => RELATIONSHIPS[r]?.label || "";
/** Whole years between a date of birth and a day (ISO strings). */
export function ageOn(dob, today) {
  if (!isoDate(dob) || !isoDate(today)) return null;
  const [y, m, d] = dob.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  let age = ty - y;
  if (tm < m || (tm === m && td < d)) age -= 1;
  return age;
}
/** Basis points as a percentage with no rounding, so printed shares always add up to 100%. */
export const bpsText = (b) => `${Number((b / 100).toFixed(2))}%`;

/** A blank will for a type. */
export function emptyWill(type = "basic") {
  return {
    willType: pick(type, WILL_TYPES, "basic"),
    basics: { legalName: "", dob: "", state: "", relationship: "", sex: "" },
    people: [],
    executors: { executor: null, backup: null, guardian: null, attorney: null, enduringGuardian: null },
    assets: [], assetsSeeded: false,
    inherits: { mode: "shares", shares: [], ifPredeceased: "children", gifts: [], trustAge: DEFAULT_TRUST_AGE, backupTo: "", backup: [] },
    islamic: { counts: {}, counted: null, expected: false, recordedAt: null, bequests: [] },
    wishes: { funeral: "", funeralText: "", organ: "unstated", other: "" },
    acknowledged: false,
  };
}

/**
 * Clean a will sent by the browser into the stored shape. Unknown fields are
 * dropped, text is trimmed and capped, references to missing people cleared.
 */
export function sanitiseWill(raw = {}) {
  const w = emptyWill(raw?.willType);
  const b = raw?.basics || {};
  w.basics = {
    legalName: str(b.legalName, 120), dob: isoDate(b.dob) || "", state: pick(b.state, AU_STATES, ""),
    relationship: pick(b.relationship, RELATIONSHIP_STATUSES, ""), sex: b.sex === "m" || b.sex === "f" ? b.sex : "",
  };
  const seen = new Set();
  for (const p of Array.isArray(raw?.people) ? raw.people.slice(0, MAX_PEOPLE) : []) {
    const pid = id(p?.id);
    if (!pid || seen.has(pid)) continue;
    const relationship = pick(p.relationship, RELATIONSHIPS, "relative");
    const charity = !!RELATIONSHIPS[relationship].charity;
    const person = {
      id: pid, relationship,
      firstName: str(p.firstName, charity ? 120 : NAME_MAX), lastName: charity ? "" : str(p.lastName),
      email: str(p.email, 120), mobile: str(p.mobile, 20).replace(/[^\d+ ]/g, ""),
      dob: isoDate(p.dob) || "", muslim: pick(p.muslim, { yes: 1, no: 1, unsure: 1 }, "unsure"),
    };
    if (!person.firstName) continue;
    seen.add(pid);
    w.people.push(person);
  }
  const known = (v) => (id(v) && seen.has(v) ? v : null);
  const e = raw?.executors || {};
  w.executors = { executor: known(e.executor), backup: known(e.backup), guardian: known(e.guardian), attorney: known(e.attorney), enduringGuardian: known(e.enduringGuardian) };
  if (w.executors.backup === w.executors.executor) w.executors.backup = null;

  const aseen = new Set();
  for (const a of Array.isArray(raw?.assets) ? raw.assets.slice(0, MAX_ASSETS) : []) {
    const aid = id(a?.id);
    if (!aid || aseen.has(aid)) continue;
    const kind = pick(a.kind, ASSET_KINDS, "other");
    const label = str(a.label, 80);
    if (!label) continue;
    aseen.add(aid);
    w.assets.push({
      id: aid, kind, label, note: str(a.note, 120), joint: !!a.joint,
      inWill: kind !== "super" && !a.joint, linked: !!a.linked,
    });
  }
  w.assetsSeeded = !!raw?.assetsSeeded;

  const i = raw?.inherits || {};
  const shareSeen = new Set();
  const backupSeen = new Set([partnerOf(w)?.id]);
  const cleanShares = (raw, seen) => {
    const list = markTyped((Array.isArray(raw) ? raw : []).map((s) => ({ personId: known(s?.personId), bps: bps(s?.bps), typed: s?.typed === true })));
    const kept = list.filter((s) => s.personId && !seen.has(s.personId) && seen.add(s.personId));
    return kept.length === list.length ? kept : refill(kept);
  };
  w.inherits = {
    mode: i.mode === "partner" ? "partner" : "shares",
    shares: cleanShares(i.shares, shareSeen),
    ifPredeceased: i.ifPredeceased === "others" ? "others" : "children",
    trustAge: TRUST_AGES.includes(Number(i.trustAge)) ? Number(i.trustAge) : DEFAULT_TRUST_AGE,
    // Who inherits if the partner who gets everything dies first.
    backupTo: i.backupTo === "children" || i.backupTo === "people" ? i.backupTo : "",
    backup: cleanShares(i.backup, backupSeen),
    // A half-filled gift is kept, so the builder can ask for the rest of it.
    gifts: (Array.isArray(i.gifts) ? i.gifts.slice(0, MAX_GIFTS) : []).map((g) => ({ id: id(g?.id), item: str(g?.item, 120), personId: known(g?.personId) || "" }))
      .filter((g) => g.id),
  };
  const is = raw?.islamic || {};
  const bqSeen = new Set();
  w.islamic = {
    counts: Object.fromEntries(HEIRS.map((h) => [h.key, Math.max(0, Math.min(h.max, Math.floor(Number(is.counts?.[h.key]) || 0)))]).filter(([, v]) => v > 0)),
    counted: Array.isArray(is.counted) ? is.counted.filter((c) => typeof c === "string" && /^[a-z0-9_-]{1,40}:[a-zA-Z]{1,30}$/i.test(c)).slice(0, MAX_PEOPLE) : null,
    expected: !!is.expected,
    recordedAt: isoDate(is.recordedAt) || null,
    bequests: (Array.isArray(is.bequests) ? is.bequests : []).map((q) => ({ personId: known(q?.personId), bps: bps(q?.bps) }))
      .filter((q) => q.personId && !bqSeen.has(q.personId) && bqSeen.add(q.personId)),
  };
  const ws = raw?.wishes || {};
  w.wishes = {
    funeral: pick(ws.funeral, FUNERAL_OPTIONS, ""), funeralText: text(ws.funeralText),
    organ: pick(ws.organ, ORGAN_OPTIONS, "unstated"), other: text(ws.other),
  };
  w.acknowledged = raw?.acknowledged === true;
  return w;
}

export const personById = (w, pid) => w.people.find((p) => p.id === pid) || null;
export const partnerOf = (w) => w.people.find((p) => RELATIONSHIPS[p.relationship]?.partner) || null;
export const childrenOf = (w) => w.people.filter((p) => RELATIONSHIPS[p.relationship]?.child);
const isMinor = (p, today) => { const a = ageOn(p.dob, today); return a === null || a < 18; };
/** The children a guardian is for: under 18, or with no date of birth. */
export const minorNames = (w, today) => listText(childrenOf(w).filter((c) => isMinor(c, today)).map((p) => p.firstName));
export function listText(items) {
  const xs = items.filter(Boolean);
  if (xs.length <= 1) return xs[0] || "";
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}
export const hasMinorChildren = (w, today) => childrenOf(w).some((c) => isMinor(c, today));
export const needsPowers = (w) => w.willType === "full" || w.willType === "islamic";

/** Faraid for an Islamic will, using the recorded relatives. */
export function faraidFor(w) {
  return calculateFaraid(w.islamic?.counts || {}, { sex: w.basics?.sex === "f" ? "f" : "m" });
}
/** Does this heir apply to this will-maker (a man has no husband, a woman no wives)? */
export const heirFits = (h, sex) => !h.only || !sex || (h.only === "man") === (sex === "m");
/** The relatives recorded that apply to this will-maker, as [heir, number]. */
export const recordedHeirs = (w) => HEIRS.filter((h) => w.islamic.counts[h.key] > 0 && heirFits(h, w.basics.sex)).map((h) => [h, w.islamic.counts[h.key]]);

// The people added by name who may be heirs, as "personId:heir". Saving which
// ones the numbers already include shows when the family has changed since.
const heirOf = (p) => (p.muslim === "no" ? null : HEIRS.find((h) => h.key === RELATIONSHIPS[p.relationship]?.heir) || null);
const heirTags = (w, people = w.people) => people.filter((p) => heirOf(p)).map((p) => `${p.id}:${heirOf(p).key}`);

/** People added by name whom the recorded numbers leave out. */
export function uncountedRelatives(w) {
  const left = { ...w.islamic.counts };
  return w.people.filter((p) => {
    const h = heirOf(p);
    if (!h || !heirFits(h, w.basics.sex)) return false;
    left[h.key] = (left[h.key] || 0) - 1;
    return left[h.key] < 0;
  });
}

/** Has the family changed since the relatives were recorded? */
export function relativesChanged(w) {
  // Wills from before `counted` was saved: a person left out is the only sign.
  if (!w.islamic.counted) return !!w.islamic.recordedAt && uncountedRelatives(w).length > 0;
  const now = heirTags(w);
  return now.length !== w.islamic.counted.length || now.some((t) => !w.islamic.counted.includes(t));
}

/**
 * A will recorded before `counted` was saved, ready to be edited: note who the
 * numbers cover now, so removing one of them is noticed too.
 */
export function withCounted(w) {
  if (w.islamic.counted || !w.islamic.recordedAt) return w;
  const missing = uncountedRelatives(w);
  return { ...w, islamic: { ...w.islamic, counted: heirTags(w, w.people.filter((p) => !missing.includes(p))) } };
}

/** Do the answers differ in anything the member entered? */
export function answersChanged(a, b) {
  const plain = (list) => list.map(({ personId, bps }) => ({ personId, bps }));
  const entered = (w) => JSON.stringify({
    ...w, inherits: { ...w.inherits, shares: plain(w.inherits.shares), backup: plain(w.inherits.backup) }, islamic: { ...w.islamic, counted: null },
  });
  return entered(a) !== entered(b);
}

/**
 * Bring the numbers up to date with the people added by name: a new daughter
 * adds one, a removed son takes one away. Numbers the member set themselves are
 * otherwise left alone. The relatives then need checking again.
 */
export function syncRelatives(w) {
  const now = heirTags(w);
  const first = !w.islamic.counted && !w.islamic.recordedAt && !Object.values(w.islamic.counts).some((n) => n > 0);
  const before = first ? [] : withCounted(w).islamic.counted || now;
  const counts = { ...w.islamic.counts };
  const add = (tag, n) => {
    const h = HEIRS.find((x) => x.key === tag.split(":")[1]);
    if (h) counts[h.key] = Math.max(0, Math.min(h.max, (counts[h.key] || 0) + n));
  };
  before.filter((t) => !now.includes(t)).forEach((t) => add(t, -1));
  now.filter((t) => !before.includes(t)).forEach((t) => add(t, 1));
  return { ...w, islamic: { ...w.islamic, counts, counted: now, recordedAt: null } };
}

export const bequestTotal = (w) => (w.islamic?.bequests || []).reduce((s, q) => s + q.bps, 0);
export const sharesTotal = (w) => (w.inherits?.shares || []).reduce((s, q) => s + q.bps, 0);

/** Split 100% equally between people, in basis points (first ones take any spare point). */
export function equalSplit(ids) {
  if (!ids.length) return [];
  const base = Math.floor(TOTAL_BPS / ids.length);
  let spare = TOTAL_BPS - base * ids.length;
  return ids.map((pid) => ({ personId: pid, bps: base + (spare-- > 0 ? 1 : 0) }));
}

// Shares that keep themselves at 100%. A share the member typed is marked
// `typed` and stays as it is; the others split what's left between them.

/** Shares saved before `typed` existed count as typed, unless they are an equal split. */
function markTyped(list) {
  const equal = equalSplit(list.map((s) => s.personId));
  const old = !list.some((s) => s.typed) && list.some((s, i) => s.bps !== equal[i].bps);
  return list.map(({ personId, bps, typed }) => (old || typed ? { personId, bps, typed: true } : { personId, bps }));
}

function fillRest(list) {
  const open = list.filter((s) => !s.typed).length;
  if (!open) return list;
  const left = Math.max(0, TOTAL_BPS - list.reduce((sum, s) => sum + (s.typed ? s.bps : 0), 0));
  const base = Math.floor(left / open);
  let spare = left - base * open;
  return list.map((s) => (s.typed ? s : { ...s, bps: base + (spare-- > 0 ? 1 : 0) }));
}
const untyped = ({ personId, bps }) => ({ personId, bps });

/** After someone is taken off: the others share what's left, and a person on their own gets it all. */
const refill = (rest) => fillRest(rest.length === 1 ? rest.map(untyped) : rest);

/** The member types a share. Between two people, the other one takes the rest. */
export function setShare(list, personId, bps) {
  return fillRest(list.map((s) => (s.personId === personId ? { personId, bps, typed: true } : list.length === 2 ? untyped(s) : s)));
}

/** A new person takes what's left, shared with anyone else whose share wasn't typed. */
export const addShare = (list, personId) => (list.some((s) => s.personId === personId) ? list : fillRest([...list, { personId, bps: 0 }]));

export function removeShare(list, personId) {
  const rest = list.filter((s) => s.personId !== personId);
  if (rest.length === list.length) return list;
  return refill(rest);
}

/** Every share was typed and they fall short of 100%: add the difference equally. */
export function topUpShares(list) {
  const left = TOTAL_BPS - list.reduce((sum, s) => sum + s.bps, 0);
  if (left <= 0 || !list.length) return list;
  const base = Math.floor(left / list.length);
  const spare = left - base * list.length;
  return list.map((s, i) => ({ ...s, bps: s.bps + base + (i < spare ? 1 : 0) }));
}

const NAME_LETTERS = "Use English letters, so it prints on your documents";
const nameProblem = (people) => {
  const p = people.find((x) => x && (unprintable(fullName(x)) || !pdfText(fullName(x)).trim()));
  return p ? `${NAME_LETTERS}: ${fullName(p)}. Edit the name to continue.` : "";
};
const textProblem = (t) => { const bad = unprintable(t); return bad ? `Your documents can only print English letters. Rewrite “${bad.slice(0, 40)}”.` : ""; };
/** The problem with a list of shares that should add up to 100%, or "". */
function sharesProblem(w, list) {
  if (!list.length) return "Add at least one person or charity.";
  const empty = list.find((s) => !s.bps);
  if (empty) return `Enter a share for ${fullName(personById(w, empty.personId))}, or remove them.`;
  const total = list.reduce((sum, s) => sum + s.bps, 0);
  if (total !== TOTAL_BPS) return `Shares add up to ${bpsText(total)}. They need to add up to 100%.`;
  return nameProblem(list.map((s) => personById(w, s.personId)));
}
/** Who inherits if the partner dies first: the member's choice, or the children when there are some. */
export const backupTo = (w) => (childrenOf(w).length ? w.inherits.backupTo || "children" : "people");

/**
 * Field-level problems per screen. An empty object means the screen is done.
 * `today` is an ISO date (so tests are deterministic).
 */
export function screenErrors(w, screen, today) {
  const e = {};
  if (screen === "basics") {
    if (!w.basics.legalName || w.basics.legalName.trim().split(/\s+/).length < 2) e.legalName = "Enter your full legal name, as it appears on your ID.";
    else if (!printsAsName(w.basics.legalName)) e.legalName = "Use English letters, as on your Australian ID.";
    const age = ageOn(w.basics.dob, today);
    if (!w.basics.dob) e.dob = "Enter your date of birth.";
    else if (age === null || age < 18 || age > 120) e.dob = "You need to be 18 or over to make a will here.";
    if (!w.basics.state) e.state = "Choose the state or territory you live in.";
    if (!w.basics.relationship) e.relationship = "Choose your relationship status.";
    const family = nameProblem([partnerOf(w), ...childrenOf(w)]);
    if (family) e.family = family;
  }
  if (screen === "executors") {
    const ex = personById(w, w.executors.executor);
    if (!ex) e.executor = "Choose your executor.";
    else if (ex.relationship === "charity") e.executor = "Choose a person as your executor.";
    else { const a = ageOn(ex.dob, today); if (a !== null && a < 18) e.executor = "Your executor needs to be 18 or over."; }
    const bk = personById(w, w.executors.backup);
    if (bk) { const a = ageOn(bk.dob, today); if (a !== null && a < 18) e.backup = "Your backup executor needs to be 18 or over."; }
    if (hasMinorChildren(w, today) && !personById(w, w.executors.guardian)) e.guardian = "Choose a guardian for your children.";
    if (needsPowers(w) && !personById(w, w.executors.attorney)) e.attorney = "Choose your enduring attorney.";
    if (needsPowers(w) && !personById(w, w.executors.enduringGuardian)) e.enduringGuardian = "Choose your enduring guardian.";
    for (const [role, pid] of Object.entries(w.executors)) {
      const p = personById(w, pid);
      const problem = e[role] ? "" : nameProblem([p]) || (p && pdfText(p.email) !== p.email ? `${fullName(p)}’s email has letters your documents can’t print. Edit it to continue.` : "");
      if (problem) e[role] = problem;
    }
  }
  if (screen === "assets") {
    if (!w.assets.length) e.assets = "Add at least one thing you own.";
    else {
      const bad = w.assets.find((a) => unprintable(`${a.label} ${a.note}`) || !pdfText(a.label).trim());
      if (bad) e.assets = `${NAME_LETTERS}: ${bad.label}. Edit it to continue.`;
    }
  }
  if (screen === "inherits") {
    const partner = partnerOf(w);
    if (w.inherits.mode === "partner") {
      if (!partner) e.mode = "Add your partner in Basics first, or split it in shares.";
      else if (backupTo(w) === "people") {
        const problem = sharesProblem(w, w.inherits.backup);
        if (problem) e.backup = w.inherits.backup.length ? problem : `Choose who inherits if ${partner.firstName} dies before you.`;
      }
    } else {
      const problem = sharesProblem(w, w.inherits.shares);
      if (problem) e.shares = problem;
    }
    if (w.inherits.gifts.some((g) => !pdfText(g.item).trim() || !personById(w, g.personId))) e.gifts = "Say what each gift is and who it’s for, or remove it.";
    else {
      const problem = textProblem(w.inherits.gifts.map((g) => g.item).join(" ")) || nameProblem(w.inherits.gifts.map((g) => personById(w, g.personId)));
      if (problem) e.gifts = problem;
    }
  }
  if (screen === "relatives") {
    if (!w.basics.sex) e.sex = "Choose whether you are a man or a woman.";
    if (!w.islamic.recordedAt) e.relatives = "Check your surviving relatives, then continue.";
    else if (relativesChanged(w)) e.relatives = "Your family has changed since you recorded your relatives. Check them again.";
    else {
      const problem = nameProblem(w.people.filter((p) => heirOf(p)));
      if (problem) e.relatives = problem;
    }
  }
  if (screen === "bequest") {
    if (bequestTotal(w) > BEQUEST_LIMIT_BPS) e.bequest = "Your bequest can’t be more than one third of your estate.";
    else {
      const empty = w.islamic.bequests.find((q) => !q.bps);
      const problem = empty ? `Enter a share for ${fullName(personById(w, empty.personId))}, or remove them.` : nameProblem(w.islamic.bequests.map((q) => personById(w, q.personId)));
      if (problem) e.bequest = problem;
    }
  }
  if (screen === "instructions") {
    const funeralText = textProblem(w.wishes.funeralText);
    const other = textProblem(w.wishes.other);
    if (funeralText) e.funeralText = funeralText;
    if (other) e.other = other;
  }
  if (screen === "review") {
    if (w.willType === "islamic" && !w.acknowledged) e.acknowledged = "Tick the box to confirm you’ve read this.";
  }
  return e;
}

/** Done state for the stepper. */
export function screenDone(w, screen, today) {
  if (screen === "shares") return !!w.islamic.recordedAt && !relativesChanged(w);
  if (screen === "instructions") return !Object.keys(screenErrors(w, screen, today)).length && !!(w.wishes.funeral || w.wishes.funeralText || w.wishes.other || w.wishes.organ !== "unstated");
  return Object.keys(screenErrors(w, screen, today)).length === 0;
}

/** Every problem that stops the will being created, by screen. */
export function readiness(w, today) {
  const out = {};
  for (const s of screensFor(w.willType)) {
    const e = screenErrors(w, s, today);
    if (Object.keys(e).length) out[s] = e;
  }
  return out;
}

/** Who each person is in the will (People tab). */
export function rolesFor(w, today, result = w.willType === "islamic" ? faraidFor(w) : null) {
  const roles = new Map(w.people.map((p) => [p.id, []]));
  const add = (pid, r) => { if (roles.has(pid)) roles.get(pid).push(r); };
  add(w.executors.executor, "Executor");
  add(w.executors.backup, "Backup executor");
  if (w.executors.guardian && hasMinorChildren(w, today)) add(w.executors.guardian, `Guardian for ${minorNames(w, today)}`);
  if (needsPowers(w)) { add(w.executors.attorney, "Enduring attorney"); add(w.executors.enduringGuardian, "Enduring guardian"); }
  if (w.willType === "islamic") {
    for (const named of namedHeirs(w, result)) if (named.person && named.line.inherits) add(named.person.id, `Heir ${percentText(named.line.perPersonPercent)}`);
    for (const q of w.islamic.bequests) add(q.personId, `Bequest ${bpsText(q.bps)}`);
  } else if (w.inherits.mode === "partner") {
    const p = partnerOf(w); if (p) add(p.id, "Inherits everything");
    if (backupTo(w) === "people") for (const s of w.inherits.backup) add(s.personId, `Backup ${bpsText(s.bps)}`);
  } else for (const s of w.inherits.shares) add(s.personId, `Inherits ${bpsText(s.bps)}`);
  for (const g of w.willType === "islamic" ? [] : w.inherits.gifts) add(g.personId, `Gift: ${g.item}`);
  return roles;
}

/**
 * Match heir lines to the people the member added (by relationship), one
 * person per head. Heirs nobody named show as "Son 2" etc.
 */
export function namedHeirs(w, result = faraidFor(w)) {
  const out = [];
  const lines = [...result.heirs].sort((a, b) => (b.inherits - a.inherits) || (b.perPersonPercent - a.perPersonPercent));
  for (const line of lines) {
    const people = w.people.filter((p) => RELATIONSHIPS[p.relationship]?.heir === line.key && p.muslim !== "no");
    for (let i = 0; i < line.count; i += 1) {
      const person = people[i] || null;
      out.push({ key: `${line.key}-${i}`, line, person, name: person ? fullName(person) : line.count > 1 ? `${line.label} ${i + 1}` : line.label });
    }
  }
  return out;
}

/** The documents a will type produces (Documents tab). */
export function documentsFor(w) {
  const docs = [{ key: "will", name: "Will", sub: `${WILL_TYPES[w.willType].name} · ${w.basics.state || "Australia"}`, sign: true }];
  if (needsPowers(w)) {
    const a = personById(w, w.executors.attorney);
    const g = personById(w, w.executors.enduringGuardian);
    if (a) docs.push({ key: "attorney", name: "Enduring power of attorney", sub: `${fullName(a)} as attorney`, sign: true });
    if (g) docs.push({ key: "guardian", name: "Enduring guardian", sub: `${fullName(g)} as guardian`, sign: true });
  }
  if (w.willType === "islamic") {
    const heirs = faraidFor(w).heirs.filter((h) => h.inherits).reduce((s, h) => s + h.count, 0);
    docs.push({ key: "shares", name: "Shares summary", sub: `Faraid shares for ${heirs} heir${heirs === 1 ? "" : "s"}`, sign: false });
    docs.push({ key: "scholar", name: "Scholar review pack", sub: "Relatives, shares and bequest", sign: false });
  }
  if (w.assets.length) docs.push({ key: "assets", name: "Asset list", sub: "What you own and where to look, for your executor", sign: false });
  return docs;
}
export const DOC_KEYS = Object.freeze(["will", "attorney", "guardian", "shares", "scholar", "assets"]);

/**
 * Signed copies that still match after the will is created again. A new will
 * always needs signing. An enduring power keeps its signed copy while the
 * member's details and the person appointed are the same.
 */
export function keptCopies(before, after, copies = {}) {
  if (!before) return {};
  const same = (role) => {
    const details = (w) => { const p = personById(w, w.executors[role]); return JSON.stringify([w.basics.legalName, w.basics.dob, w.basics.state, p && [p.id, p.firstName, p.lastName, p.relationship, p.email, p.mobile]]); };
    return needsPowers(before) && needsPowers(after) && details(before) === details(after);
  };
  const out = {};
  if (copies.attorney && same("attorney")) out.attorney = copies.attorney;
  if (copies.guardian && same("enduringGuardian")) out.guardian = copies.guardian;
  return out;
}

/** One-line summaries for the Review step and the Summary tab. */
export function reviewSummary(w, today) {
  const partner = partnerOf(w);
  const kids = childrenOf(w);
  const rel = w.basics.relationship;
  const basics = [
    w.basics.legalName, AU_STATES[w.basics.state],
    partner && (rel === "married" || rel === "de_facto") ? `${rel === "married" ? "married to" : "living with"} ${partner.firstName}` : RELATIONSHIP_STATUSES[rel]?.toLowerCase(),
    kids.length ? `${kids.length} ${kids.length === 1 ? "child" : "children"}` : "no children",
  ].filter(Boolean).join(" · ");

  const ex = personById(w, w.executors.executor);
  const bk = personById(w, w.executors.backup);
  const gd = personById(w, w.executors.guardian);
  const at = personById(w, w.executors.attorney);
  const eg = personById(w, w.executors.enduringGuardian);
  let executors = ex ? `${fullName(ex)}${bk ? `, with ${fullName(bk)} as backup` : ""}.` : "Not chosen yet.";
  if (gd && kids.length && hasMinorChildren(w, today)) executors += ` ${fullName(gd)} as guardian for ${minorNames(w, today)}.`;
  if (needsPowers(w) && (at || eg)) executors += ` ${[at && `${fullName(at)} as enduring attorney`, eg && `${fullName(eg)} as enduring guardian`].filter(Boolean).join(", ")}.`;

  const inWill = w.assets.filter((a) => a.inWill);
  const joint = w.assets.filter((a) => a.joint);
  const accounts = inWill.filter((a) => a.kind === "bank" || a.kind === "savings").length;
  const assetBits = [
    ...joint.map((a) => `${a.label} (joint)`),
    accounts ? `${accounts} account${accounts === 1 ? "" : "s"}` : null,
    ...inWill.filter((a) => a.kind !== "bank" && a.kind !== "savings").map((a) => a.label.toLowerCase() === a.label ? a.label : a.label.charAt(0).toLowerCase() + a.label.slice(1)),
  ].filter(Boolean);
  let assets = assetBits.length ? `${assetBits.join(", ")}.` : "Nothing added yet.";
  if (w.assets.some((a) => a.kind === "super")) assets += " Super handled by your fund.";
  assets = assets.charAt(0).toUpperCase() + assets.slice(1);

  let inherits;
  if (w.willType === "islamic") {
    const r = faraidFor(w);
    const named = namedHeirs(w, r).filter((n) => n.line.inherits);
    inherits = named.length
      ? `Faraid shares for ${named.length} heir${named.length === 1 ? "" : "s"}: ${named.map((n) => `${n.person ? n.person.firstName : n.name} ${percentText(n.line.perPersonPercent)}`).join(", ")}.`
      : "No surviving relatives recorded yet.";
    const bt = bequestTotal(w);
    if (bt) inherits += ` Bequest of ${bpsText(bt)}.`;
  } else if (w.inherits.mode === "partner" && partner) {
    const backup = backupTo(w) === "children" ? "your children equally" : w.inherits.backup.map((s) => `${personById(w, s.personId)?.firstName || "Someone"} ${bpsText(s.bps)}`).join(", ");
    inherits = `Everything to ${fullName(partner)}.${backup ? ` If ${partner.firstName} dies first: ${backup}.` : ""}`;
  } else {
    inherits = w.inherits.shares.length
      ? `${w.inherits.shares.map((s) => `${personById(w, s.personId)?.firstName || "Someone"} ${bpsText(s.bps)}`).join(", ")}.`
      : "Not chosen yet.";
  }
  if (w.willType !== "islamic" && w.inherits.gifts.length) inherits += ` ${w.inherits.gifts.length} gift${w.inherits.gifts.length === 1 ? "" : "s"}.`;
  if (w.willType !== "islamic") inherits += ` Young beneficiaries receive their share at ${w.inherits.trustAge}.`;

  const ws = w.wishes;
  const wishes = [
    ws.funeral && ws.funeral !== "none" ? FUNERAL_OPTIONS[ws.funeral] : null,
    ws.funeralText ? firstSentence(ws.funeralText) : null,
    ws.organ === "yes" ? "Organ donation: yes" : ws.organ === "no" ? "Organ donation: no" : null,
    ws.other ? firstSentence(ws.other) : null,
  ].filter(Boolean);
  return { basics, executors, assets, inherits, instructions: wishes.length ? wishes.join(". ").replace(/\.\./g, ".") + "." : "None added. This step is optional." };
}
function firstSentence(t) {
  const s = t.split(/(?<=[.!?])\s/)[0].replace(/[.!?]$/, "");
  return s.length > 90 ? `${s.slice(0, 87).trimEnd()}…` : s;
}

/** Next review date: one year after `iso`. */
export function nextReviewDate(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

/** Help me choose: four answers → a plan and the reasons. */
export function recommendPlan({ minors, faraid, powers }) {
  const why = [];
  let plan = "basic";
  if (faraid === "yes") { plan = "islamic"; why.push("You’d like your estate to follow faraid."); }
  else if (powers === "yes") { plan = "full"; }
  if (minors === "yes") why.push("You have children under 18, so you can name guardians.");
  if (plan !== "basic") why.push("It includes an enduring power of attorney and an enduring guardian.");
  if (plan === "full") why.unshift("You’d like someone to make decisions for you if you can’t.");
  if (faraid === "unsure") why.push("You’re not sure about faraid yet. You can switch to the Islamic will before you finish.");
  if (plan === "basic") why.push("A Basic will covers your executor, guardians, gifts and who inherits.");
  return { plan, why };
}
