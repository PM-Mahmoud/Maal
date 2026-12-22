// Sample figures behind the homepage cards and film: one made-up member, so
// every picture on the page agrees with the others. Real rules (HECS, zakat)
// are applied to them in test/home-sample.test.js, so a July constants change
// that makes a figure wrong fails a test instead of going out of date quietly.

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
    bill: { name: "Electricity", due: "18 December", amount: 184 },
  },
  portfolio: [
    { name: "Shares", amount: 36837, pct: 46, shade: 1 },
    { name: "ETFs", amount: 29630, pct: 37, shade: 0.6 },
    { name: "Crypto", amount: 13615, pct: 17, shade: 0.3 },
  ],
  equity: { granted: 2400, perQuarter: 150, quarters: 16, vestedQuarters: 10, next: "1 March 2027" },
  // HECS-HELP on a $100,000 salary: compulsory repayments only, then with $200 a month extra.
  hecs: { balance: 18200, income: 100000, yearly: 4571, years: 5, extraMonthly: 200, yearsWithExtra: 3 },
  // Shares and ETFs held long term count at the calculator's 25% estimate.
  zakat: {
    lines: [
      { name: "Cash", counted: 43210, zakat: 1080.25 },
      { name: "Shares and ETFs", counted: 16617, zakat: 415.42 },
      { name: "Crypto", counted: 13615, zakat: 340.38 },
    ],
    total: 1836, due: "8 February 2027", reminder: "1 February",
  },
});
