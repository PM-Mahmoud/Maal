'use strict';
// lib/debt-paydown.js — the Forecast "Pay down debt" event (HEL-220 gap 8).
//
// PURE and DETERMINISTIC. Month-by-month schedule of the member's EXISTING
// debts: every debt keeps its minimum repayment; from the start month an extra
// amount goes to one debt at a time, picked by strategy (avalanche = highest
// rate first, snowball = smallest balance first). When a debt is cleared, its
// minimum and the extra roll on to the next. HECS-HELP has no minimum: it is
// indexed each 1 June and repaid compulsorily through tax (the caller passes
// that yearly amount); extra payments are voluntary repayments.
//
// Education only: HelloMaal explains existing debts and never models new
// borrowing here. Figures are nominal dollars.

const STRATEGIES = ['avalanche', 'snowball'];

/** Monthly principal-and-interest repayment. */
function amortised(principal, annualRate, years) {
  const n = Math.max(1, Math.round(years * 12));
  const r = annualRate / 12;
  if (principal <= 0) return 0;
  if (r <= 0) return principal / n;
  return (principal * r) / (1 - (1 + r) ** -n);
}

/**
 * Normalises debts: { key, label, kind ('hecs'|'mortgage'|'loans'|'creditCards'|'otherDebts'),
 * balance, rate (annual, decimal) } plus a minimum monthly repayment from the
 * assumed term when the record has none, or when the recorded minimum would
 * never clear the debt (it doesn't cover the interest). `usual` is what the
 * member is taken to pay today: the recorded minimum, or a typical one at the
 * default rate. An assumed `min` is never below it, so a cheaper debt clears sooner.
 */
function prepareDebts(debts, { mortgageYears = 25, otherYears = 5, defaultRates = {} } = {}) {
  return (Array.isArray(debts) ? debts : [])
    .map((d, i) => {
      const kind = d.kind || 'otherDebts';
      const balance = Math.max(0, Number(d.balance) || 0);
      const given = d.rate == null || d.rate === '' ? null : Number(d.rate);
      const typical = defaultRates[kind] ?? 0.12;
      const rate = kind === 'hecs' ? 0 : Math.max(0, Number.isFinite(given) && given > 0 ? given : typical);
      const years = kind === 'mortgage' ? mortgageYears : otherYears;
      const recorded = Number(d.minMonthly) || 0;
      const usual = kind === 'hecs' ? 0 : recorded || amortised(balance, typical, years);
      const min = kind === 'hecs' ? 0 : recorded > balance * (rate / 12) ? recorded : Math.max(usual, amortised(balance, rate, years));
      return { key: String(d.key || `d${i}`), label: d.label || 'Debt', kind, balance, rate, min, usual };
    })
    .filter((d) => d.balance > 0.5);
}

/** Pay-off order for the extra: avalanche by rate (HECS ranks at its indexation rate), snowball by balance. */
function payoffOrder(debts, strategy, hecsIndexation = 0) {
  const rateOf = (d) => (d.kind === 'hecs' ? hecsIndexation : d.rate);
  return [...debts].sort((a, b) => (strategy === 'snowball'
    ? a.balance - b.balance || rateOf(b) - rateOf(a)
    : rateOf(b) - rateOf(a) || a.balance - b.balance)).map((d) => d.key);
}

/**
 * Runs the schedule.
 * @param {object} p
 * @param {Array}  p.debts prepared debts (prepareDebts)
 * @param {number} p.extraMonthly extra on top of minimums ($/month)
 * @param {number} p.startMonth months from now when the extra starts (0 = now)
 * @param {string} p.strategy 'avalanche' | 'snowball'
 * @param {string[]} p.include keys that get the extra
 * @param {number} p.startCalendarMonth 0-11, month of "now" (for 1 June indexation and calendar years)
 * @param {number} p.hecsIndexation yearly HECS indexation rate
 * @param {(yearIndex:number, balance:number)=>number} [p.hecsRepayment] compulsory repayment for year t (1-based)
 * @param {number} [p.maxMonths]
 */
function schedule({ debts, extraMonthly = 0, startMonth = 0, strategy = 'avalanche', include = [], startCalendarMonth = 0, hecsIndexation = 0, hecsRepayment = () => 0, maxMonths = 720 }) {
  const live = debts.map((d) => ({ ...d, bal: d.balance, paidOffMonth: null, interest: 0 }));
  const included = new Set(include);
  const order = payoffOrder(live.filter((d) => included.has(d.key)), STRATEGIES.includes(strategy) ? strategy : 'avalanche', hecsIndexation);
  const byKey = new Map(live.map((d) => [d.key, d]));
  const years = [];
  let extraThisYear = 0;
  let paidThisYear = {}; // money that left the member's pocket, by debt (compulsory HECS goes through tax)
  const recordPaid = (key, amount) => { paidThisYear[key] = (paidThisYear[key] || 0) + amount; };
  let allClearedMonth = null;
  const includedLeft = () => order.some((k) => byKey.get(k).bal > 0.5);
  for (let m = 0; m < maxMonths; m++) {
    const cal = (startCalendarMonth + m) % 12;
    let freed = 0; // minimums of included debts already cleared (they roll on)
    for (const d of live) {
      if (d.bal <= 0.5) { if (included.has(d.key)) freed += d.min; continue; }
      if (d.kind === 'hecs') continue;
      const interest = d.bal * (d.rate / 12);
      d.interest += interest;
      const paid = Math.min(d.min, d.bal + interest);
      recordPaid(d.key, paid);
      d.bal = Math.max(0, d.bal + interest - paid);
      if (d.bal <= 0.5) { d.bal = 0; if (d.paidOffMonth == null) d.paidOffMonth = m; }
    }
    if (m >= startMonth && includedLeft()) {
      let pool = Math.max(0, extraMonthly) + freed;
      extraThisYear += Math.max(0, extraMonthly);
      for (const k of order) {
        if (pool <= 0) break;
        const d = byKey.get(k);
        if (d.bal <= 0.5) continue;
        const pay = Math.min(pool, d.bal);
        d.bal -= pay; pool -= pay; recordPaid(k, pay);
        if (d.bal <= 0.5) { d.bal = 0; if (d.paidOffMonth == null) d.paidOffMonth = m; }
      }
    }
    // HECS: indexed on 1 June (start of June), compulsory repayment at year end of this schedule.
    for (const d of live) {
      if (d.kind !== 'hecs' || d.bal <= 0.5) continue;
      if (cal === 5) { const idx = d.bal * hecsIndexation; d.bal += idx; d.interest += idx; }
    }
    if ((m + 1) % 12 === 0) {
      const t = (m + 1) / 12;
      for (const d of live) {
        if (d.kind !== 'hecs' || d.bal <= 0.5) continue;
        d.bal = Math.max(0, d.bal - Math.max(0, hecsRepayment(t, d.bal)));
        if (d.bal <= 0.5) { d.bal = 0; if (d.paidOffMonth == null) d.paidOffMonth = m; }
      }
      years.push({ t, balances: Object.fromEntries(live.map((d) => [d.key, d.bal])), extraPaid: extraThisYear, paid: paidThisYear });
      extraThisYear = 0; paidThisYear = {};
    }
    if (allClearedMonth == null && order.length && !includedLeft()) allClearedMonth = m;
    if (live.every((d) => d.bal <= 0.5) && (m + 1) % 12 === 0) break;
  }
  return {
    order,
    debts: live.map((d) => ({ key: d.key, label: d.label, kind: d.kind, paidOffMonth: d.paidOffMonth, interest: d.interest })),
    allClearedMonth,
    interest: live.filter((d) => included.has(d.key)).reduce((s, d) => s + d.interest, 0),
    years,
  };
}

/** Calendar year of a month offset from "now". */
const calendarYear = (startYear, startCalendarMonth, m) => (m == null ? null : startYear + Math.floor((startCalendarMonth + m) / 12));

/**
 * The plan the Pay down debt form shows: pay-off order and years, debt-free
 * year with the extra vs minimums only, and interest (and HECS indexation)
 * saved. All in nominal dollars.
 */
function paydownPlan({ debts, extraMonthly, startYear, strategy, include, asOf, hecsIndexation = 0, hecsRepayment }) {
  const [y, mo] = String(asOf).split('-').map(Number);
  const startCalendarMonth = (mo || 1) - 1;
  const startMonth = Math.max(0, (Number(startYear) - y) * 12 - startCalendarMonth);
  const base = { debts, startCalendarMonth, hecsIndexation, hecsRepayment, include, strategy };
  const withExtra = schedule({ ...base, extraMonthly, startMonth });
  const minimums = schedule({ ...base, extraMonthly: 0, startMonth });
  const both = ['avalanche', 'snowball'].map((s) => payoffOrder(debts.filter((d) => include.includes(d.key)), s, hecsIndexation).join(','));
  const rank = new Map(withExtra.order.map((k, i) => [k, i + 1]));
  return {
    strategy,
    order: withExtra.order,
    sameOrderBothStrategies: both[0] === both[1],
    debts: withExtra.debts.filter((d) => include.includes(d.key)).map((d) => ({
      key: d.key, label: d.label, kind: d.kind, rank: rank.get(d.key),
      paidOffYear: calendarYear(y, startCalendarMonth, d.paidOffMonth),
    })).sort((a, b) => a.rank - b.rank),
    debtFreeYear: calendarYear(y, startCalendarMonth, withExtra.allClearedMonth),
    minimumsDebtFreeYear: calendarYear(y, startCalendarMonth, minimums.allClearedMonth),
    interestSaved: Math.max(0, Math.round(minimums.interest - withExtra.interest)),
    schedule: withExtra,
  };
}

module.exports = { STRATEGIES, amortised, prepareDebts, payoffOrder, schedule, paydownPlan };
