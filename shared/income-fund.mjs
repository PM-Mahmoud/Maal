// Services → Income fund (Figma page "30 Services · Income fund", 421:30,
// signed off 9 Dec 2026). Pure helpers shared by the page, the server and the
// tests. The partner fund is named inside the app only (fine print, links,
// the leaving modal), never on public pages.
//
// Fund facts are the partner's published figures as at FACTS_AS_AT. Update
// them (and the date) whenever the partner publishes new figures.

export const FACTS_AS_AT = "2026-10-31";

export const FUND_FACTS = Object.freeze({
  targetPa: 7,
  minimum: 1000,
  topUpMinimum: 1000,
  noticeDays: 30,
  earlyFeePct: 1.5,
  earlyFeeMonths: 3,
  managementFee: "1.98% to 3.21% p.a.",
  performanceFee: "22% of returns above the target",
  incomeDays: "28th and 31st",
  joinFromDay: 25,
});

/** The three parts of the fund's month (days 1–10, 11–20, 21–end). */
export const MONTH_STEPS = Object.freeze([
  { from: 1, to: 10, text: "New money is invested and business updates come in." },
  { from: 11, to: 20, text: "Profit and loss for the month is worked out." },
  { from: 21, to: 31, text: "Income is paid on the 28th to 31st. New investors join from the 25th." },
]);

const SYDNEY = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" });

/** Today's calendar date in Sydney as YYYY-MM-DD. */
export function sydneyDate(now = new Date()) {
  const p = Object.fromEntries(SYDNEY.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Days in the month of an ISO date. */
export function daysInMonth(iso) {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Which month step (0, 1 or 2) an ISO date falls in. */
export function monthStep(iso) {
  const d = Number(iso.split("-")[2]);
  return d <= 10 ? 0 : d <= 20 ? 1 : 2;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Step date labels for the month of `iso`, e.g. "1–10 Dec", "21–31 Dec". */
export function stepDates(iso) {
  const m = MONTHS[Number(iso.split("-")[1]) - 1];
  const last = daysInMonth(iso);
  return [`1–10 ${m}`, `11–20 ${m}`, `21–${last} ${m}`];
}

export const monthName = (iso) => MONTHS_LONG[Number(iso.split("-")[1]) - 1];
export const shortMonth = (ym) => MONTHS[Number(ym.split("-")[1]) - 1];

/** "1 June 2026" from an ISO date. */
export function longDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS_LONG[m - 1]} ${y}`;
}

/** "30 Nov" / "31 Oct 2026" from an ISO date. */
export function shortDate(iso, withYear = false) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ""}`;
}

const DAY = 86_400_000;
const utc = (iso) => { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d); };

/** Whole days between two ISO dates (b − a). */
export const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / DAY);

/**
 * Annualised return (% p.a., compounded) for a gain on an amount invested over
 * `days`. Null when there's nothing to annualise. Under a year it still
 * annualises, as the design's note says ("annualised from your start date").
 */
export function annualise(gain, invested, days) {
  if (!(invested > 0) || !(days > 0) || !Number.isFinite(gain)) return null;
  const growth = 1 + gain / invested;
  if (growth <= 0) return -100;
  return (Math.pow(growth, 365 / days) - 1) * 100;
}

const n = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const cents = (v) => Math.round(n(v) * 100) / 100;

/**
 * Normalise a holding (from the partner's monthly feed) and work out the
 * figures the page shows. Money fields arrive as strings from Postgres or
 * JSON, so everything goes through Number() first. Returns null for no holding.
 *
 * holding: { asAt, startDate, invested, value, unitsHeld, unitPrice, unitPriceDate,
 *            incomePaid, reinvested, incomeAccount, months: [{ month: 'YYYY-MM', value, income }] }
 */
export function summariseHolding(holding) {
  if (!holding || !holding.asAt || !holding.startDate) return null;
  const invested = cents(holding.invested);
  const value = cents(holding.value);
  const incomePaid = cents(holding.incomePaid);
  const reinvested = cents(holding.reinvested);
  const months = (Array.isArray(holding.months) ? holding.months : [])
    .filter((m) => m && /^\d{4}-\d{2}$/.test(m.month))
    .map((m) => ({ month: m.month, value: cents(m.value), income: cents(m.income) }))
    .sort((a, b) => a.month.localeCompare(b.month));
  const days = daysBetween(holding.startDate, holding.asAt);
  // Value is the month-end value including income already paid out (the
  // partner's statement basis), so the total return is value − invested.
  const growth = cents(value - invested);
  const totalGain = growth;
  const incomeTotal = cents(incomePaid + reinvested);
  return {
    asAt: holding.asAt,
    startDate: holding.startDate,
    invested,
    value,
    growth,
    totalGain,
    incomePaid,
    reinvested,
    incomeTotal,
    totalReturnPa: annualise(totalGain, invested, days),
    incomeReturnPa: annualise(incomeTotal, invested, days),
    unitsHeld: n(holding.unitsHeld),
    unitPrice: n(holding.unitPrice),
    unitPriceDate: holding.unitPriceDate || holding.asAt,
    incomeAccount: holding.incomeAccount ? String(holding.incomeAccount) : null,
    months,
  };
}

/** Rounded chart scale for a set of values: { min, max, step } with 4 steps. */
export function chartScale(values, steps = 4) {
  const vals = values.filter(Number.isFinite);
  if (!vals.length) return { min: 0, max: 1, step: 0.25 };
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = Math.max(hi - lo, Math.abs(hi) * 0.01, 1);
  const raw = span / steps;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? 10 * mag;
  let min = Math.floor(lo / step) * step;
  let max = min + step * steps;
  while (max < hi) { min += step; max += step; }
  return { min, max, step };
}

/** Only https links count; anything else is dropped (env-configured partner links). */
export function safeHttpsUrl(v) {
  try {
    const u = new URL(String(v || "").trim());
    return u.protocol === "https:" ? u.toString() : null;
  } catch { return null; }
}

/** Waitlist services (Coming soon pages). */
export const WAITLIST_SERVICES = Object.freeze(["tax", "financial-planner", "credit-score"]);
