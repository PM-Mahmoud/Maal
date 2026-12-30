// Sample figures behind the homepage cards and film: one made-up member, so
// every picture on the page agrees with the others. Real rules (HECS, zakat)
// are applied to them in test/home-sample.test.js, so a July constants change
// that makes a figure wrong fails a test instead of going out of date quietly.
//
// The film (public/media/hellomaal-film-questions.mp4) shows the spending
// categories, the HECS years and super on track (a super score of 100), so it
// needs rendering again when those change.

export const HOME_SAMPLE = Object.freeze({
  assets: { super: 79228, investments: 80082, cash: 43210 },
  spending: {
    budget: 3500,
    categories: [
      { name: "Housing", amount: 780, colour: "#1476D3" },
      { name: "Food & Dining", amount: 938, colour: "#D35F12" },
      { name: "Bills & Utilities", amount: 438, colour: "#C89809" },
      { name: "Auto & Transport", amount: 330, colour: "#2699F3" },
    ],
    bill: { name: "Electricity", dueInDays: 5, amount: 184 },
  },
  portfolio: [
    { name: "Shares", amount: 36837, pct: 46, shade: 1 },
    { name: "ETFs", amount: 29630, pct: 37, shade: 0.6 },
    { name: "Crypto", amount: 13615, pct: 17, shade: 0.3 },
  ],
  equity: { granted: 2400, perQuarter: 150, quarters: 16, vestedQuarters: 10 },
  // HECS-HELP on a $100,000 salary, less the $1,000 standard deduction: compulsory repayments only, then with $200 a month extra.
  hecs: { balance: 18200, income: 100000, yearly: 4421, years: 5, extraMonthly: 200, yearsWithExtra: 3 },
  // Shares and ETFs held long term count at the calculator's 25% estimate.
  zakat: {
    lines: [
      { name: "Cash", counted: 43210, zakat: 1080.25 },
      { name: "Shares and ETFs", counted: 16617, zakat: 415.42 },
      { name: "Crypto", counted: 13615, zakat: 340.38 },
    ],
    total: 1836,
  },
  // The HelloMaal Score for this member, from lib/score-formula.js. "change" is
  // what signing the will added.
  score: {
    total: 84, change: 3,
    parts: [
      { name: "Cash buffer", points: 100 },
      { name: "Debts vs income", points: 98 },
      { name: "Super on track", points: 100 },
      { name: "Net worth for your age", points: 77 },
      { name: "Safety net", points: 20 },
    ],
    member: { age: 32, incomeProtection: false, will: true, attorney: false },
  },
  // The builder's own steps (shared/estate-will.mjs).
  willSteps: ["Basics", "Executors", "Assets", "Who inherits", "Special instructions", "Review"],
});

const ZAKAT_DUE_IN_DAYS = 48;
const REMINDER_DAYS = 7;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Dates for the sample cards, counted from today so they never pass. */
export function sampleDates(today = new Date()) {
  const inDays = (n) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
  const day = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  const full = (d) => `${day(d)} ${d.getFullYear()}`;
  // RSUs vest each quarter, on the first of March, June, September and December.
  const vest = new Date(today.getFullYear(), Math.floor((today.getMonth() + 1) / 3) * 3 + 2, 1);
  return {
    zakatDue: full(inDays(ZAKAT_DUE_IN_DAYS)),
    zakatReminder: day(inDays(ZAKAT_DUE_IN_DAYS - REMINDER_DAYS)),
    nextVest: full(vest),
  };
}
