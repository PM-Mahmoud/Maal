// shared/zakat.mjs — the Zakat calculator (Services → Zakat, Figma page
// "32 Calculators · Zakat", signed off 9 Dec 2026). Pure and deterministic, so
// the page can recalculate as you type and the server can recalculate the same
// numbers from the same inputs before it saves a year (it never trusts totals
// sent by the browser). Tested in test/zakat-calculator.test.js.
//
// Rules follow the reference calculators the design was copied from (AAOIFI
// Shariah Standard No. 35 for nisab weights and rates). Approved by the product
// owner on 14 Dec 2026 as scholar-checked: exchange cryptocurrencies count at
// full market value, long-term shares and super invested in shares count at a
// 25% estimate, traders count the full value, debts due within the next 12
// months come off, and zakat is 2.5% a lunar year.
//
// Money is handled in whole cents. Metal prices are never stored here: they
// come from a live source or the member types them in.

/** Nisab weights in grams of pure metal (AAOIFI SS 35). */
export const NISAB_GRAMS = Object.freeze({ gold: 85, silver: 595 });

/** Rates in parts per million: 2.5% for a lunar (Hijri) year, 2.577% for a
 * Gregorian year (2.5% × 365.25 ÷ 354.37, rounded to three decimals). */
export const RATE_PPM = Object.freeze({ lunar: 25000, gregorian: 25770 });

/** Days from one zakat date to the next on a lunar year. */
export const LUNAR_YEAR_DAYS = 354;

/** Days before the next zakat date that the reminder goes out. */
export const REMINDER_DAYS_BEFORE = 7;

/** Share of a long-term holding's value that counts when the member doesn't
 * know the company's zakatable assets (a common estimate for listed shares). */
export const SHARES_ESTIMATE_PERCENT = 25;

/** Gold karats and their pure-gold fraction. */
export const GOLD_KARATS = Object.freeze([24, 22, 21, 18, 14, 9]);

/** Silver purities in parts per thousand. */
export const SILVER_PURITIES = Object.freeze([
  { value: 999, label: "Fine (999)" },
  { value: 925, label: "Sterling (925)" },
  { value: 900, label: "Coin (900)" },
  { value: 800, label: "800" },
]);

/** Share of a super balance that counts when it is invested in shares (the
 * same 25% estimate as long-term shares; cash in the fund counts in full). */
export const SUPER_ESTIMATE_PERCENT = 25;

/** How the member counts super. "estimate" (25%) is the default. */
export const SUPER_METHODS = Object.freeze(["estimate", "full", "withdrawable", "leave_out"]);
const superMethodOf = (m) => (SUPER_METHODS.includes(m) ? m : "estimate");

/** Super is usually preserved until this age (born on or after 1 July 1964). */
export const SUPER_PRESERVATION_AGE = 60;

const MAX_DOLLARS = 1e11;

/** A non-negative dollar figure, or null when blank or invalid. */
export function toNumber(value) {
  if (value === null || value === undefined) return null;
  const s = typeof value === "string" ? value.replace(/[$,\s]/g, "").replace(/^(aud|a)/i, "").replace(/(aud|%|g)$/i, "") : value;
  if (s === "") return null;
  if (typeof s === "string" && !/^\d*\.?\d*$/.test(s)) return null; // no minus signs, exponents or words
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(n, MAX_DOLLARS);
}

/** True when something was typed that isn't an amount we can read ("-500", "1.2.3"). */
export function isInvalidAmount(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === "string" && value.trim() === "") return false;
  return toNumber(value) === null;
}

/** Every amount that counts towards the current choices (not the hidden ones). */
function amountsInUse(input) {
  const group = (g) => [...(Array.isArray(g?.items) ? g.items : []).filter((i) => i && i.included !== false).map((i) => i.amount), g?.extra];
  const metal = (m) => [m?.by === "value" ? m?.value : m?.grams];
  const sharesPercent = input.shares?.holding !== "trader" && input.shares?.proxy === "known" ? [input.shares?.knownPercent] : [];
  return [
    ...group(input.cash), ...metal(input.gold), ...metal(input.silver), ...group(input.shares), ...sharesPercent, ...group(input.crypto),
    ...(input.super?.method === "withdrawable" ? [input.super?.withdrawable] : group(input.super)),
    input.business, input.owed, ...group(input.debts), input.goldPrice, input.silverPrice,
  ];
}

/**
 * Put account lines into a section. The first time, the box holds everything
 * the member owns of that kind, so the account lines replace it instead of
 * counting twice. After that it holds only what isn't in their accounts, so it
 * stays, and so does any line they unticked and any share they set. `keepTyped` overrides that guess.
 */
export function fillFromAccounts(group, lines, keepTyped) {
  const before = Array.isArray(group?.items) ? group.items : [];
  const keep = keepTyped ?? before.length > 0;
  if (!lines.length) return { ...group, items: [] };
  const old = new Map(before.map((i) => [i.key, i]));
  return {
    ...group,
    items: lines.map((l) => ({ key: l.key, label: l.label, sub: l.sub, amount: l.amount, included: old.get(l.key)?.included !== false,
      ...(l.share === undefined ? {} : { share: old.get(l.key)?.share ?? l.share }) })),
    extra: keep ? group.extra : "",
  };
}

/** Dollars to whole cents (0 when blank). */
export function toCents(value) {
  const n = toNumber(value);
  return n === null ? 0 : Math.round(n * 100);
}

/** The member's share of a line in percent: 100 unless it is a joint account,
 * null until they enter a share from 0 to 100. We ask instead of assuming half. */
export function sharePercent(item) {
  if (item?.share === undefined) return 100;
  const n = toNumber(item.share);
  return n === null || n > 100 ? null : n;
}

/** What one account line counts for, in cents: the member's own share of it. */
export function itemCents(item) {
  return Math.round((toCents(item?.amount) * (sharePercent(item) ?? 0)) / 100);
}

/** True when a counted joint account in this section has no readable share yet. */
export function needsShare(group) {
  return (Array.isArray(group?.items) ? group.items : []).some((i) => i && i.included !== false && sharePercent(i) === null);
}

function itemsTotal(group) {
  const items = Array.isArray(group?.items) ? group.items : [];
  let cents = 0;
  for (const it of items) if (it && it.included !== false) cents += itemCents(it);
  return cents + toCents(group?.extra);
}

function hasAny(group) {
  const items = Array.isArray(group?.items) ? group.items : [];
  return items.some((it) => it && it.included !== false && toNumber(it.amount) !== null) || toNumber(group?.extra) !== null;
}

/** Grams of pure metal (two decimals kept for display). */
export function pureGrams(grams, fraction) {
  const g = toNumber(grams);
  if (g === null) return null;
  return g * fraction;
}

function metalValue(metal, kind, price) {
  // Returns { cents, pureGrams, needsPrice, entered }
  if (!metal) return { cents: 0, pureGrams: null, needsPrice: false, entered: false };
  if (metal.by === "value") {
    const v = toNumber(metal.value);
    return { cents: v === null ? 0 : Math.round(v * 100), pureGrams: null, needsPrice: false, entered: v !== null };
  }
  let fraction;
  if (kind === "gold") {
    const k = Number(metal.karat) || 24;
    fraction = (GOLD_KARATS.includes(k) ? k : 24) / 24;
  } else {
    const p = Number(metal.purity) || 999;
    fraction = (SILVER_PURITIES.some((x) => x.value === p) ? p : 999) / 1000;
  }
  const pure = pureGrams(metal.grams, fraction);
  if (pure === null) return { cents: 0, pureGrams: null, needsPrice: false, entered: false };
  const pr = toNumber(price);
  if (pure > 0 && (pr === null || pr === 0)) return { cents: 0, pureGrams: pure, needsPrice: true, entered: true };
  return { cents: Math.round(pure * pr * 100), pureGrams: pure, needsPrice: false, entered: true };
}

/**
 * Work out zakat from the calculator's inputs.
 * @returns a breakdown with every amount in cents.
 */
export function calculateZakat(input = {}) {
  const yearBasis = input.yearBasis === "gregorian" ? "gregorian" : "lunar";
  const nisabMetal = input.nisabMetal === "gold" ? "gold" : "silver";
  const ratePpm = RATE_PPM[yearBasis];
  const goldPrice = toNumber(input.goldPrice);
  const silverPrice = toNumber(input.silverPrice);
  const warnings = [];
  if (amountsInUse(input).some(isInvalidAmount)) warnings.push("invalid_amount");
  if ([input.cash, input.shares, input.crypto, input.super, input.debts].some(needsShare)) warnings.push("needs_share");
  const lines = [];

  // Cash and bank
  const cashCents = itemsTotal(input.cash);
  lines.push({ key: "cash", label: "Cash and bank", sign: "+", cents: needsShare(input.cash) ? null : cashCents, entered: hasAny(input.cash) });

  // Gold and silver
  const gold = metalValue(input.gold, "gold", goldPrice);
  if (gold.needsPrice) warnings.push("needs_gold_price");
  lines.push({ key: "gold", label: "Gold", sign: "+", cents: gold.needsPrice ? null : gold.cents, entered: gold.entered,
    pureGrams: gold.pureGrams, by: input.gold?.by === "value" ? "value" : "weight" });
  const silver = metalValue(input.silver, "silver", silverPrice);
  if (silver.needsPrice) warnings.push("needs_silver_price");
  lines.push({ key: "silver", label: "Silver", sign: "+", cents: silver.needsPrice ? null : silver.cents, entered: silver.entered,
    pureGrams: silver.pureGrams, by: input.silver?.by === "value" ? "value" : "weight" });

  // Shares and ETFs
  const sharesTotal = itemsTotal(input.shares);
  const holding = input.shares?.holding === "trader" ? "trader" : "investor";
  let sharesPercent = 100;
  if (holding === "investor") {
    if (input.shares?.proxy === "known") {
      const p = toNumber(input.shares?.knownPercent);
      sharesPercent = p === null ? null : Math.min(p, 100);
    } else sharesPercent = SHARES_ESTIMATE_PERCENT;
  }
  const sharesEntered = hasAny(input.shares);
  if (sharesEntered && sharesPercent === null) warnings.push("needs_shares_percent");
  lines.push({ key: "shares", label: "Shares and ETFs", sign: "+", entered: sharesEntered,
    cents: sharesPercent === null ? null : Math.round((sharesTotal * sharesPercent) / 100),
    totalCents: sharesTotal, percent: sharesPercent, holding });

  // Crypto: exchange cryptocurrencies count at their full market value.
  const cryptoCents = itemsTotal(input.crypto);
  lines.push({ key: "crypto", label: "Crypto", sign: "+", cents: cryptoCents, entered: hasAny(input.crypto), percent: 100 });

  // Super
  const superMethod = superMethodOf(input.super?.method);
  const superBalance = itemsTotal(input.super);
  const superEntered = hasAny(input.super) || (superMethod === "withdrawable" && toNumber(input.super?.withdrawable) !== null);
  const superPercent = superMethod === "estimate" ? SUPER_ESTIMATE_PERCENT : superMethod === "full" ? 100 : null;
  lines.push({ key: "super", label: "Super", sign: "+", entered: superEntered, method: superMethod, balanceCents: superBalance, percent: superPercent,
    cents: superMethod === "withdrawable" ? toCents(input.super?.withdrawable)
      : superPercent !== null ? Math.round((superBalance * superPercent) / 100) : 0 });

  // Business assets and money owed to you
  lines.push({ key: "business", label: "Business assets", sign: "+", cents: toCents(input.business), entered: toNumber(input.business) !== null });
  lines.push({ key: "owed", label: "Money owed to you", sign: "+", cents: toCents(input.owed), entered: toNumber(input.owed) !== null });

  // What you owe now
  const debtsCents = itemsTotal(input.debts);
  const debtsEntered = hasAny(input.debts);

  const ownCents = lines.reduce((sum, l) => sum + (l.cents || 0), 0);
  const zakatableCents = Math.max(0, ownCents - debtsCents);

  const nisabPrice = nisabMetal === "gold" ? goldPrice : silverPrice;
  const nisabCents = nisabPrice ? Math.round(NISAB_GRAMS[nisabMetal] * nisabPrice * 100) : null;
  const entered = lines.some((l) => l.entered) || debtsEntered;

  const rawDueCents = Math.round((zakatableCents * ratePpm) / 1e6);
  let status;
  // A missing price or percentage would leave an asset out, so there is no
  // result to show or save until it is filled in.
  if (!entered && !warnings.length) status = "empty";
  else if (!nisabCents || warnings.length) status = "needs_price";
  else status = zakatableCents >= nisabCents ? "above" : "below";
  const dueCents = status === "above" ? rawDueCents : 0;

  return {
    status, warnings, lines,
    ownCents, debtsCents, debtsEntered, zakatableCents,
    nisabMetal, nisabGrams: NISAB_GRAMS[nisabMetal], nisabCents,
    yearBasis, ratePpm, ratePercent: ratePpm / 10000,
    rawDueCents, dueCents,
    nisabRatio: nisabCents ? zakatableCents / nisabCents : null,
  };
}

/** "30 times the nisab", "7.8 times the nisab" or "82% of the nisab". */
export function nisabRatioLabel(ratio) {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return null;
  if (ratio < 1) return `${Math.floor(ratio * 100)}% of the nisab`;
  if (ratio < 9.95) return `${(Math.round(ratio * 10) / 10).toString()} times the nisab`;
  return `${Math.floor(ratio)} times the nisab`;
}

function parseIso(iso) {
  const s = String(iso || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  return d;
}

/** The earliest zakat date the calculator accepts. */
export const EARLIEST_ZAKAT_DATE = "2000-01-01";

/** Today's date in Sydney as YYYY-MM-DD. */
export function sydneyToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" }).format(now).slice(0, 10);
}

/** Why a zakat date can't be used, or null when it can. */
export function zakatDateError(iso, today = sydneyToday()) {
  if (!isValidIsoDate(iso)) return "Pick your zakat date first.";
  if (iso > today) return "Your zakat date can’t be in the future.";
  if (iso < EARLIEST_ZAKAT_DATE) return "Pick a zakat date from 2000 onwards.";
  return null;
}

/** Whole days from one date to another (negative when it has passed). */
export function daysUntil(iso, today = sydneyToday()) {
  const a = parseIso(today), b = parseIso(iso);
  return a && b ? Math.round((b.getTime() - a.getTime()) / 86400000) : null;
}

export function isValidIsoDate(iso) { return parseIso(iso) !== null; }

/** The next zakat date: 354 days on (lunar) or the same date next year
 * (Gregorian; 29 Feb becomes 28 Feb). Returns YYYY-MM-DD or null. */
export function nextZakatDate(iso, yearBasis = "lunar") {
  const d = parseIso(iso);
  if (!d) return null;
  if (yearBasis === "gregorian") {
    const y = d.getUTCFullYear() + 1, m = d.getUTCMonth(), day = d.getUTCDate();
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10);
  }
  return new Date(d.getTime() + LUNAR_YEAR_DAYS * 86400000).toISOString().slice(0, 10);
}

/** When the reminder for the next zakat date goes out (YYYY-MM-DD). */
export function reminderDate(iso, yearBasis = "lunar") {
  const next = parseIso(nextZakatDate(iso, yearBasis));
  if (!next) return null;
  return new Date(next.getTime() - REMINDER_DAYS_BEFORE * 86400000).toISOString().slice(0, 10);
}

/** Clean a calculator input from the browser into the shape calculateZakat
 * reads, dropping anything else (used by the server before it saves). */
export function sanitiseInput(raw = {}) {
  const num = (v) => { const n = toNumber(v); return n === null ? null : n; };
  const text = (v, max = 80) => (typeof v === "string" ? v.slice(0, max) : "");
  const group = (g) => ({
    items: (Array.isArray(g?.items) ? g.items : []).slice(0, 50).map((it) => ({
      key: text(it?.key, 60), label: text(it?.label), sub: text(it?.sub), amount: num(it?.amount), included: it?.included !== false,
      ...(it?.share === undefined ? {} : { share: num(it.share) }),
    })),
    extra: num(g?.extra),
  });
  const metal = (m, kind) => ({
    by: m?.by === "value" ? "value" : "weight",
    grams: num(m?.grams), value: num(m?.value),
    ...(kind === "gold" ? { karat: GOLD_KARATS.includes(Number(m?.karat)) ? Number(m.karat) : 24 }
      : { purity: SILVER_PURITIES.some((p) => p.value === Number(m?.purity)) ? Number(m.purity) : 999 }),
  });
  return {
    zakatDate: isValidIsoDate(raw.zakatDate) ? raw.zakatDate : null,
    cash: group(raw.cash),
    gold: metal(raw.gold, "gold"),
    silver: metal(raw.silver, "silver"),
    shares: { ...group(raw.shares), holding: raw.shares?.holding === "trader" ? "trader" : "investor",
      proxy: raw.shares?.proxy === "known" ? "known" : "estimate", knownPercent: num(raw.shares?.knownPercent) },
    crypto: group(raw.crypto),
    super: { ...group(raw.super), method: superMethodOf(raw.super?.method), withdrawable: num(raw.super?.withdrawable) },
    business: num(raw.business),
    owed: num(raw.owed),
    debts: group(raw.debts),
    nisabMetal: raw.nisabMetal === "gold" ? "gold" : "silver",
    yearBasis: raw.yearBasis === "gregorian" ? "gregorian" : "lunar",
    goldPrice: num(raw.goldPrice),
    silverPrice: num(raw.silverPrice),
    priceSource: raw.priceSource === "live" ? "live" : "entered",
  };
}
