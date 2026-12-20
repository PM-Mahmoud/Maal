// lib/quick-score.js — the free /score calculator.
//
// ONE formula for both sides: the browser loads this same file from
// GET /score/quick-score.js (routes/score.js) and shows its result on screen,
// and the server recomputes from the raw answers before emailing anyone their
// score, so the emailed number can't be spoofed by a crafted request.
// test/quick-score.test.js pins the numbers. Keep it plain ES2018 with no
// requires, so it runs unbundled in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HMQuickScore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
'use strict';

// Super a single homeowner needs at each age to reach ASFA's comfortable lump
// sum ($630,000 at 67). Ages 25 to 65: ASFA Super Balance Detective, as published
// by CFS (cfs.com.au/super/how-much-super-should-i-have, accessed April 2026).
// Age 67: ASFA Retirement Standard, via moneysmart.gov.au. Review each year.
const ASFA_BENCHMARKS = {
  25: 27500, 30: 70500, 35: 118000, 40: 178000, 45: 239000,
  50: 313500, 55: 399000, 60: 496500, 65: 604500, 67: 630000,
};
const PROTECTION_ESTIMATE = 55; // no insurance questions yet → fixed estimate

const PILLAR_META = [
  { key: 'savings', label: 'Savings & Net Worth', weight: 25 },
  { key: 'debt', label: 'Debt Management', weight: 25 },
  { key: 'super', label: 'Superannuation', weight: 20 },
  { key: 'trajectory', label: 'Wealth Trajectory', weight: 15 },
  { key: 'protection', label: 'Protection & Insurance', weight: 15 },
];

const HELPING_COPY = {
  savings: 'ahead of where your age and income would suggest',
  debt: 'well managed relative to what you own',
  super: 'tracking well against the ASFA benchmark for your age',
  trajectory: 'growing faster than your income alone would suggest',
};
const DRAGGING_COPY = {
  savings: 'behind where your age and income would suggest',
  debt: 'a large share of what you own',
  super: 'behind the ASFA benchmark for your age',
  trajectory: 'not yet keeping pace with your income',
};
const NEXT_STEP_COPY = {
  savings: 'How building a cash buffer changes your net worth over time.',
  debt: 'Whether paying down debt faster, or investing the difference, gets you further.',
  super: 'Whether extra super contributions could close the gap to the ASFA benchmark for your age.',
  trajectory: 'How consistent investing compounds over the next 10, 20, 30 years.',
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// Money answers: finite, non-negative, capped at $1B so nonsense can't blow up.
function money(v) {
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n, 0, 1e9) : 0;
}

function sanitiseInputs(raw) {
  const r = raw || {};
  const age = Number(r.age);
  return {
    age: Number.isFinite(age) && age > 0 ? clamp(Math.round(age), 16, 100) : 35,
    income: money(r.income),
    assets: money(r.assets),
    debts: money(r.debts),
    superBalance: money(r.superBalance),
  };
}

// Same bands as the in-app HelloMaal Score (lib/maal-score.js) and the
// score bands on /score (Figma page 03).
function scoreBand(v) {
  if (v >= 80) return 'Excellent';
  if (v >= 65) return 'Strong';
  if (v >= 50) return 'Steady';
  if (v >= 35) return 'Stretched';
  return 'At risk';
}

function computeQuickScore(raw) {
  const inp = sanitiseInputs(raw);
  const { age, income, assets, debts, superBalance } = inp;
  const netWorth = assets - debts;

  const savingsTarget = income * (age / 5);
  const savings = Math.max(0, savingsTarget > 0 ? Math.min(100, (netWorth / savingsTarget) * 100) : 50);

  const debtRatio = assets > 0 ? debts / assets : 1;
  const debt = Math.max(0, Math.min(100, (1 - debtRatio) * 100));

  let benchmark = 0;
  Object.keys(ASFA_BENCHMARKS).map(Number).sort((a, b) => a - b)
    .forEach((a) => { if (age >= a) benchmark = ASFA_BENCHMARKS[a]; });
  if (!benchmark) benchmark = ASFA_BENCHMARKS[25]; // under 25
  const sup = Math.max(0, Math.min(100, (superBalance / benchmark) * 100));

  const trajectory = Math.max(0, income > 0 ? Math.min(100, (assets / (income * 3)) * 100) : 50);

  const raws = { savings, debt, super: sup, trajectory, protection: PROTECTION_ESTIMATE };
  const total = Math.round(savings * 0.25 + debt * 0.25 + sup * 0.20 + trajectory * 0.15 + PROTECTION_ESTIMATE * 0.15);
  const pillars = PILLAR_META.map((p) => ({ ...p, score: Math.round(raws[p.key]) }));

  // Narrative excludes Protection (fixed estimate, not based on their answers).
  const real = pillars.filter((p) => p.key !== 'protection');
  const asc = real.slice().sort((a, b) => a.score - b.score);
  const desc = real.slice().sort((a, b) => b.score - a.score);
  let helping = desc.filter((p) => p.score >= 60).slice(0, 2);
  if (!helping.length) helping = [desc[0]];
  const dragging = asc.filter((p) => p.score < 70).slice(0, 2);

  return {
    inputs: inp,
    total,
    band: scoreBand(total),
    netWorth,
    pillars,
    helping: helping.map((p) => `${p.label} is ${HELPING_COPY[p.key]}.`),
    holdingBack: dragging.map((p) => `${p.label} is ${DRAGGING_COPY[p.key]}.`),
    // Same sentences split into label + rest, so the page can bold the label.
    helpingParts: helping.map((p) => ({ label: p.label, text: ` is ${HELPING_COPY[p.key]}.` })),
    holdingBackParts: dragging.map((p) => ({ label: p.label, text: ` is ${DRAGGING_COPY[p.key]}.` })),
    nextSteps: asc.slice(0, 3).map((p) => NEXT_STEP_COPY[p.key]),
  };
}

return { computeQuickScore, sanitiseInputs, scoreBand, ASFA_BENCHMARKS };
}));
