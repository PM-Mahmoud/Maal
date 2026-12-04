// HECS-HELP tracker maths (HEL-209). Pure: no I/O, no clock.
//
// The caller passes `asOf` (YYYY-MM-DD) and the FY-keyed constants helpers
// (`getConstants`, `computeHecsRepayment`) from lib/au-constants.js (server,
// tests) or client/src/lib/au-constants.ts (browser). Both read
// shared/au-constants.json, so no rate is hard-coded here.
//
// Education only: these are estimates of the user's own figures against the
// published rules, never a recommendation.
//
// Model:
// - Indexation happens each 1 June. A 1 June that is today counts as already
//   applied, so the "next" indexation is the first 1 June strictly after asOf.
// - The estimate uses the indexation rate of the FY in force on asOf, held
//   flat. The ATO indexes only debt unpaid for more than 11 months, at the
//   lower of CPI and WPI, so this is an estimate.
// - Each FY's compulsory repayment is credited at 30 June, after that FY's
//   1 June indexation. Thresholds and rates are held at the asOf FY's values;
//   income grows by `incomeGrowth` a year (default 0).

export const PAYOFF_HORIZON_YEARS = 50;

function parseDay(asOf) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(asOf || ''));
  if (!m) throw new Error('asOf must be a YYYY-MM-DD date');
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const fyLabel = (endYear) => `${endYear - 1}-${String(endYear % 100).padStart(2, '0')}`;

// First 1 June strictly after asOf.
export function nextIndexationDate(asOf) {
  const { y, m } = parseDay(asOf);
  return iso(m < 6 ? y : y + 1, 6, 1);
}

// Which part of the marginal system the income falls in.
export function repaymentBand(income, h) {
  const ri = Math.max(0, Number(income) || 0);
  if (ri <= h.minThreshold) return 'below';
  if (ri > h.tenPercentAbove) return 'tenPercent';
  if (ri > h.band1To) return 'band2';
  return 'band1';
}

export function computeHecsTracker({ balance, income, asOf, incomeGrowth = 0, getConstants, computeHecsRepayment }) {
  const day = parseDay(asOf);
  const c = getConstants(asOf);
  const h = c.hecs;
  const rate = Number(h.indexationRate) || 0;
  const startBalance = Math.max(0, Number(balance) || 0);
  const startIncome = Math.max(0, Number(income) || 0);
  const growth = Number(incomeGrowth) || 0;

  const indexationDate = nextIndexationDate(asOf);
  const indexationAmount = Math.round(startBalance * rate);
  const repayment = computeHecsRepayment(startIncome, startBalance, asOf);

  // Payoff projection, FY by FY, starting with the FY in force on asOf.
  const firstFyEnd = day.m >= 7 ? day.y + 1 : day.y;
  const asOfKey = iso(day.y, day.m, day.d);
  let b = startBalance;
  let payoffFyEnd = null;
  let totalRepaid = 0;
  for (let k = 0; k < PAYOFF_HORIZON_YEARS && b > 0; k++) {
    const fyEnd = firstFyEnd + k;
    if (iso(fyEnd, 6, 1) > asOfKey) b *= 1 + rate;
    const yearIncome = startIncome * Math.pow(1 + growth, k);
    // Whole-dollar balance so the repayment cap (rounded) can clear a few cents.
    const paid = computeHecsRepayment(yearIncome, Math.ceil(b), asOf).annualRepayment;
    totalRepaid += Math.min(paid, b);
    b = Math.max(0, b - paid);
    if (b <= 0) payoffFyEnd = fyEnd;
  }

  return {
    fy: c.fy,
    balance: startBalance,
    indexation: {
      date: indexationDate,
      rate,
      amount: indexationAmount,
      balanceAfter: startBalance + indexationAmount,
    },
    repayment: {
      income: startIncome,
      amount: repayment.annualRepayment,
      band: repaymentBand(startIncome, h),
      minThreshold: h.minThreshold,
      band1To: h.band1To,
      band1Rate: h.band1Rate,
      band2Rate: h.band2Rate,
      tenPercentAbove: h.tenPercentAbove,
      topRate: h.topRate,
    },
    payoff: {
      fy: payoffFyEnd === null ? null : fyLabel(payoffFyEnd),
      years: payoffFyEnd === null ? null : payoffFyEnd - firstFyEnd + 1,
      totalRepaid: Math.round(totalRepaid),
      horizonYears: PAYOFF_HORIZON_YEARS,
      indexationRate: rate,
      incomeGrowth: growth,
    },
  };
}
