'use strict';
// lib/estate-plan.js — pure logic for the Estate planning organiser (HEL-160 to HEL-168).
//
// No I/O. Maal records an estate plan and produces a plain-English summary; a licensed
// will provider or solicitor makes the legal will. Percentages are handled in basis
// points (1% = 100 bps) so splits are exact integers and always total 10,000.
// Covered by test/estate-plan.test.js.

const TOTAL_BPS = 10000;

// Plan prices are placeholders the coordinator fills in once the will provider's pricing
// is agreed. null renders as "Price confirmed before you send". Never hard-code partner prices
// anywhere else.
const PLAN_PRICES = Object.freeze({ basic: null, full: null, trust: null });

const PLAN_TIERS = Object.freeze({
  basic: {
    key: 'basic',
    name: 'Simple will plan',
    blurb: 'Decide who receives your assets.',
    points: ['Name your executors and a backup', 'Equal split between the people you choose', 'Record your funeral and other wishes'],
  },
  full: {
    key: 'full',
    name: 'Will with guardians and gifts',
    blurb: 'More control over who receives what.',
    points: ['Everything in the simple will', 'Choose your own percentages', 'Appoint guardians for children under 18'],
  },
  trust: {
    key: 'trust',
    name: 'Will with a testamentary trust',
    blurb: 'For blended families or young beneficiaries.',
    points: ['Everything in the will with guardians', 'Hold a minor beneficiary\'s share in trust until an age you choose', 'Reviewed by the provider for trust wording'],
  },
});

const RELATIONSHIP_STATUSES = Object.freeze({
  single: 'Single',
  married: 'Married',
  de_facto: 'De facto',
});

const AU_STATES = Object.freeze({
  ACT: 'Australian Capital Territory',
  NSW: 'New South Wales',
  NT: 'Northern Territory',
  QLD: 'Queensland',
  SA: 'South Australia',
  TAS: 'Tasmania',
  VIC: 'Victoria',
  WA: 'Western Australia',
});

const INSTRUCTION_FIELDS = Object.freeze(['funeral_wishes', 'other_wishes']);
const INSTRUCTION_MAX = 5000;
const NAME_MAX = 120;
const MAX_PEOPLE = 20;

// ─── Distributions ─────────────────────────────────────────────────────────

/** Equal shares in basis points for n beneficiaries; the remainder goes to the first ones. */
function equalShares(n) {
  const count = Math.floor(Number(n));
  if (!Number.isFinite(count) || count < 1) return [];
  const base = Math.floor(TOTAL_BPS / count);
  const extra = TOTAL_BPS - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * Parses a percentage typed by the user ("25", "33.33", "12.5%") into basis points.
 * Returns null for anything that is not 0 to 100 with at most two decimals.
 */
function percentToBps(input) {
  if (typeof input === 'number') input = String(input);
  if (typeof input !== 'string') return null;
  const s = input.trim().replace(/%$/, '').trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  const bps = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return bps > TOTAL_BPS ? null : bps;
}

/** Basis points to a display percentage string: 3333 → "33.33", 5000 → "50". */
function bpsToPercent(bps) {
  const n = Math.round(Number(bps) || 0);
  const whole = Math.floor(n / 100);
  const frac = n % 100;
  return frac ? `${whole}.${String(frac).padStart(2, '0').replace(/0$/, '')}` : String(whole);
}

/**
 * Validates a set of shares (basis points). Each must be a positive integer and the
 * total must be exactly 100%. Returns { ok, totalBps, remainingBps, error }.
 */
function validateShares(shares) {
  const list = Array.isArray(shares) ? shares : [];
  if (!list.length) return { ok: false, totalBps: 0, remainingBps: TOTAL_BPS, error: 'Add at least one beneficiary.' };
  let total = 0;
  for (const s of list) {
    if (!Number.isInteger(s) || s <= 0) {
      return { ok: false, totalBps: total, remainingBps: TOTAL_BPS - total, error: 'Each beneficiary needs a share above 0%.' };
    }
    total += s;
  }
  const remaining = TOTAL_BPS - total;
  if (remaining > 0) return { ok: false, totalBps: total, remainingBps: remaining, error: `${bpsToPercent(remaining)}% is still unallocated.` };
  if (remaining < 0) return { ok: false, totalBps: total, remainingBps: remaining, error: `Shares add up to ${bpsToPercent(total)}%. Reduce them to 100%.` };
  return { ok: true, totalBps: total, remainingBps: 0, error: null };
}

/**
 * Resolves a distribution request into [{ name, shareBps }].
 * mode 'equal' ignores typed percentages; 'custom' parses and validates them.
 * Returns { ok, beneficiaries, error }.
 */
function resolveDistribution({ mode, beneficiaries } = {}) {
  const list = (Array.isArray(beneficiaries) ? beneficiaries : [])
    .map((b) => ({ name: cleanName(b && b.name), percent: b && b.percent }))
    .filter((b) => b.name);
  if (!list.length) return { ok: false, beneficiaries: [], error: 'Add at least one beneficiary.' };
  if (list.length > MAX_PEOPLE) return { ok: false, beneficiaries: [], error: `You can add up to ${MAX_PEOPLE} beneficiaries.` };
  const dup = findDuplicate(list.map((b) => b.name));
  if (dup) return { ok: false, beneficiaries: [], error: `${dup} is listed twice.` };
  if (mode !== 'custom') {
    const shares = equalShares(list.length);
    return { ok: true, mode: 'equal', beneficiaries: list.map((b, i) => ({ name: b.name, shareBps: shares[i] })), error: null };
  }
  const shares = list.map((b) => percentToBps(b.percent));
  if (shares.some((s) => s === null)) return { ok: false, beneficiaries: [], error: 'Enter each share as a percentage, for example 25 or 33.33.' };
  const check = validateShares(shares);
  if (!check.ok) return { ok: false, beneficiaries: [], error: check.error };
  return { ok: true, mode: 'custom', beneficiaries: list.map((b, i) => ({ name: b.name, shareBps: shares[i] })), error: null };
}

// ─── People and basic info ─────────────────────────────────────────────────

function cleanName(v) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}

function findDuplicate(names) {
  const seen = new Set();
  for (const n of names) {
    const k = n.toLowerCase();
    if (seen.has(k)) return n;
    seen.add(k);
  }
  return null;
}

/** Cleans a list of names (executors, backups); drops blanks, rejects duplicates. */
function cleanNameList(list, label) {
  const names = (Array.isArray(list) ? list : []).map(cleanName).filter(Boolean);
  if (names.length > MAX_PEOPLE) return { ok: false, names: [], error: `You can add up to ${MAX_PEOPLE} ${label}.` };
  const dup = findDuplicate(names);
  if (dup) return { ok: false, names: [], error: `${dup} is listed twice.` };
  return { ok: true, names, error: null };
}

/** Executors and backups: at least one executor; a backup cannot also be a primary executor. */
function validateExecutors({ executors, backups, guardians } = {}) {
  const ex = cleanNameList(executors, 'executors');
  if (!ex.ok) return ex;
  if (!ex.names.length) return { ok: false, error: 'Add at least one executor.' };
  const bk = cleanNameList(backups, 'backup executors');
  if (!bk.ok) return bk;
  const primary = new Set(ex.names.map((n) => n.toLowerCase()));
  const clash = bk.names.find((n) => primary.has(n.toLowerCase()));
  if (clash) return { ok: false, error: `${clash} is already an executor. Choose someone else as a backup.` };
  const gd = cleanNameList(guardians, 'guardians');
  if (!gd.ok) return gd;
  return { ok: true, executors: ex.names, backups: bk.names, guardians: gd.names, error: null };
}

/**
 * Normalises an Australian phone number to +61 form. Accepts 04xx xxx xxx, 4xx xxx xxx,
 * +61 4xx…, 02 xxxx xxxx. Returns null when it is not a 9-digit national number.
 */
function normaliseAuPhone(input) {
  let d = String(input == null ? '' : input).replace(/[\s()-]/g, '');
  if (!d) return null;
  if (d.startsWith('+61')) d = d.slice(3);
  else if (d.startsWith('0061')) d = d.slice(4);
  if (d.startsWith('0')) d = d.slice(1);
  if (!/^[2-478]\d{8}$/.test(d)) return null;
  return `+61${d}`;
}

/** +61412345678 → "+61 412 345 678"; landlines "+61 2 9876 5432". */
function formatAuPhone(e164) {
  const m = /^\+61(\d{9})$/.exec(String(e164 || ''));
  if (!m) return '';
  const n = m[1];
  return n.startsWith('4') ? `+61 ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}` : `+61 ${n[0]} ${n.slice(1, 5)} ${n.slice(5)}`;
}

function isValidEmail(v) {
  const s = String(v == null ? '' : v).trim();
  return s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
}

/** Parses DD/MM/YYYY (or YYYY-MM-DD) into YYYY-MM-DD, rejecting impossible dates. */
function parseDob(input) {
  if (typeof input !== 'string') return null;
  const s = input.trim();
  let y; let m; let d;
  let match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (match) { d = +match[1]; m = +match[2]; y = +match[3]; }
  else if ((match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) { y = +match[1]; m = +match[2]; d = +match[3]; }
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Whole years between an ISO date of birth and `today` (YYYY-MM-DD). */
function ageOn(dobIso, todayIso) {
  const [y, m, d] = dobIso.split('-').map(Number);
  const [ty, tm, td] = todayIso.split('-').map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

/** "1990-03-07" → "07/03/1990". */
function formatDobAu(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/**
 * Validates the basic-info section. `today` is injected so the 18+ check is deterministic.
 * Returns { ok, value, errors } where errors is keyed by field.
 */
function validateBasicInfo(input = {}, today = new Date().toISOString().slice(0, 10)) {
  const errors = {};
  const legalName = cleanName(input.legal_name);
  const preferredName = cleanName(input.preferred_name);
  if (!legalName) errors.legal_name = 'Enter your full legal name.';
  let phone = null;
  if (input.phone != null && String(input.phone).trim()) {
    phone = normaliseAuPhone(input.phone);
    if (!phone) errors.phone = 'Enter an Australian phone number.';
  }
  let dob = null;
  if (input.date_of_birth != null && (typeof input.date_of_birth !== 'string' || input.date_of_birth.trim())) {
    dob = parseDob(input.date_of_birth);
    if (!dob) errors.date_of_birth = 'Enter your date of birth as DD/MM/YYYY.';
    else if (ageOn(dob, today) < 18) errors.date_of_birth = 'You need to be 18 or older to make a will in Australia.';
    else if (ageOn(dob, today) > 120) errors.date_of_birth = 'Check your date of birth.';
  }
  const rel = input.relationship_status == null || input.relationship_status === '' ? null : String(input.relationship_status);
  if (rel && !RELATIONSHIP_STATUSES[rel]) errors.relationship_status = 'Choose single, married or de facto.';
  const state = input.state == null || input.state === '' ? null : String(input.state).toUpperCase();
  if (state && !AU_STATES[state]) errors.state = 'Choose a state or territory.';
  const ok = Object.keys(errors).length === 0;
  return {
    ok,
    errors,
    value: ok ? { legal_name: legalName, preferred_name: preferredName || null, phone, date_of_birth: dob, relationship_status: rel, state } : null,
  };
}

/** Trims instruction text fields to the cap; `wanted: false` clears them. */
function cleanInstructions(input = {}) {
  const wanted = input.wanted === true || input.wanted === 'true';
  const out = { instructions_wanted: wanted };
  for (const f of INSTRUCTION_FIELDS) {
    const v = wanted ? String(input[f] == null ? '' : input[f]).trim() : '';
    if (v.length > INSTRUCTION_MAX) return { ok: false, error: `Keep each instruction under ${INSTRUCTION_MAX.toLocaleString('en-AU')} characters.` };
    out[f] = v || null;
  }
  return { ok: true, value: out, error: null };
}

// ─── Assets ────────────────────────────────────────────────────────────────

const ASSET_GROUPS = Object.freeze({
  cash: { label: 'Cash', colour: 'Savings & Investments' },
  investments: { label: 'Investments', colour: 'Housing' },
  property: { label: 'Property', colour: 'Food & Dining' },
  other: { label: 'Other', colour: 'Education' },
  super: { label: 'Super', colour: 'Transfers' },
});

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Turns the user's wealth rows into estate asset candidates. Super never passes under a
 * will (it is paid by the fund, usually per a binding death benefit nomination), so it
 * is listed but never selectable or counted. Property is counted at equity (value less
 * mortgage). Postgres BIGINT arrives as strings, so every amount goes through Number().
 */
function buildAssetCandidates({ cashAccounts = [], investments = [], properties = [], superAccounts = [], otherAssets = [] } = {}) {
  const out = [];
  for (const r of cashAccounts) {
    out.push({ key: `cash_accounts:${r.id}`, group: 'cash', name: r.label || r.name || 'Bank account', institution: r.institution || null, value: num(r.balance), selectable: true });
  }
  for (const r of investments) {
    out.push({ key: `investments:${r.id}`, group: 'investments', name: r.name || 'Investment', institution: r.ticker ? null : (r.institution || null), value: num(r.value), selectable: true });
  }
  for (const r of properties) {
    out.push({ key: `properties:${r.id}`, group: 'property', name: r.label || r.address || 'Property', institution: null, value: num(r.value) - num(r.mortgage_balance), selectable: true });
  }
  for (const r of otherAssets) {
    out.push({ key: `other_assets:${r.id}`, group: 'other', name: r.label || 'Other asset', institution: null, value: num(r.value), selectable: true });
  }
  for (const r of superAccounts) {
    out.push({ key: `super_accounts:${r.id}`, group: 'super', name: r.fund_name || r.label || r.name || 'Super account', institution: r.fund_name || null, value: num(r.balance), selectable: false });
  }
  return out;
}

/**
 * Marks which candidates are included. `selections` is a Map/obj of key → boolean.
 * Assets with no saved choice are included by default; super is never included.
 * Returns { items, totals: { selected, byGroup, selectedCount, selectableCount } }.
 */
function applySelections(candidates, selections) {
  const pick = selections instanceof Map ? selections : new Map(Object.entries(selections || {}));
  const byGroup = { cash: 0, investments: 0, property: 0, other: 0 };
  let selected = 0; let selectedCount = 0; let selectableCount = 0;
  const items = candidates.map((c) => {
    const included = c.selectable ? (pick.has(c.key) ? !!pick.get(c.key) : true) : false;
    if (c.selectable) selectableCount += 1;
    if (included) {
      selectedCount += 1;
      selected += c.value;
      byGroup[c.group] += c.value;
    }
    return { ...c, included };
  });
  return { items, totals: { selected: round2(selected), byGroup: mapValues(byGroup, round2), selectedCount, selectableCount } };
}

/**
 * Stacked-bar segments (percent of the positive selected total), skipping empty groups.
 * Negative groups (property under water) are left out of the bar but stay in the total.
 */
function barSegments(byGroup) {
  const keys = ['cash', 'investments', 'property', 'other'];
  const positive = keys.reduce((t, k) => t + Math.max(0, num(byGroup[k])), 0);
  if (positive <= 0) return [];
  return keys.filter((k) => num(byGroup[k]) > 0).map((k) => ({
    group: k, label: ASSET_GROUPS[k].label, value: num(byGroup[k]), percent: round2((num(byGroup[k]) / positive) * 100),
  }));
}

function round2(n) { return Math.round(n * 100) / 100; }
function mapValues(o, f) { return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)])); }

// ─── Progress and documents ────────────────────────────────────────────────

const STEPS = Object.freeze([
  { key: 'basic', label: 'Basic info', blurb: 'Your name, contact details and state.' },
  { key: 'executors', label: 'Executors', blurb: 'Choose who will carry out your will, and guardians for children under 18.' },
  { key: 'assets', label: 'Assets', blurb: 'Tell us what you would like your plan to cover.' },
  { key: 'distributions', label: 'Distributions', blurb: 'Choose who receives what.' },
  { key: 'instructions', label: 'Special instructions', blurb: 'Optional. Funeral, burial and other wishes.' },
]);

/**
 * Which sections are complete. `plan` is the estate_plans row (or null), `people` the
 * estate_people rows. Returns { steps: [{ key, label, blurb, done }], next, complete }.
 */
function planProgress(plan, people = []) {
  const p = plan || {};
  const done = {
    basic: !!(p.legal_name && p.relationship_status && p.state),
    executors: people.some((x) => x.is_executor),
    assets: !!p.assets_confirmed_at,
    distributions: people.some((x) => x.is_beneficiary) && validateShares(people.filter((x) => x.is_beneficiary).map((x) => Number(x.share_bps))).ok,
    instructions: p.instructions_wanted !== null && p.instructions_wanted !== undefined,
  };
  const steps = STEPS.map((s) => ({ ...s, done: done[s.key] }));
  const next = steps.find((s) => !s.done);
  return { steps, next: next ? next.key : null, complete: !next };
}

/** True when the plan changed after the documents were last generated. */
function hasPendingChanges(plan) {
  if (!plan || !plan.documents_generated_at) return false;
  return new Date(plan.updated_at).getTime() > new Date(plan.documents_generated_at).getTime();
}

/** Role line for a person card: "Executor · Beneficiary (50%)". */
function roleLabel(person) {
  const roles = [];
  if (person.is_executor) roles.push('Executor');
  if (person.is_backup_executor) roles.push('Backup executor');
  if (person.is_guardian) roles.push('Guardian');
  if (person.is_beneficiary) roles.push(person.share_bps ? `Beneficiary (${bpsToPercent(person.share_bps)}%)` : 'Beneficiary');
  return roles.join(' · ');
}

/** Safe document filename: "Estate plan summary - Mahmoud Abumarzouq.pdf". */
function documentFilename(title, legalName) {
  const name = cleanName(legalName).replace(/[^\p{L}\p{N} .'-]/gu, '').trim();
  return `${title}${name ? ` - ${name}` : ''}.pdf`;
}

module.exports = {
  TOTAL_BPS, PLAN_TIERS, PLAN_PRICES, RELATIONSHIP_STATUSES, AU_STATES, INSTRUCTION_FIELDS, INSTRUCTION_MAX, ASSET_GROUPS, STEPS, MAX_PEOPLE,
  equalShares, percentToBps, bpsToPercent, validateShares, resolveDistribution,
  cleanName, cleanNameList, validateExecutors, normaliseAuPhone, formatAuPhone, isValidEmail,
  parseDob, ageOn, formatDobAu, validateBasicInfo, cleanInstructions,
  buildAssetCandidates, applySelections, barSegments,
  planProgress, hasPendingChanges, roleLabel, documentFilename,
};
