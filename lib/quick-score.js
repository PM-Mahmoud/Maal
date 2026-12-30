// lib/quick-score.js — the free /score calculator.
//
// Same formula as the signed-in HelloMaal Score (lib/score-formula.js), fed
// with six answers. They say nothing about cash, spending or cover, so
// Liquidity and Risk protection are left out and the result is an estimate.
//
// The browser loads this file and lib/score-formula.js from /score/ (see
// routes/score.js) and shows the result on screen; the server works it out
// again from the raw answers before emailing anyone their score, so the
// emailed number can't be spoofed by a crafted request.
// test/quick-score.test.js pins the numbers. Keep it plain ES2018 with no
// other requires, so it runs unbundled in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./score-formula'));
  else root.HMQuickScore = factory(root.HMScoreFormula);
}(typeof self !== 'undefined' ? self : this, function (formula) {
'use strict';

// Used by lib/score-engine.js, not by the score below.
// Super balance needed at each age to be on track for ASFA's comfortable
// retirement at 67. Shape: ASFA Research Note, November 2023, "required
// balances to be on track", $65,000 wage, compulsory contributions only
// (22: $8k, 25: $29k, 30: $68k, 35: $112k, 40: $162k, 45: $220k, 50: $284k,
// 55: $360k, 60: $444k, 65: $542k, 66: $565k, 67: $595k). Scaled by
// 630/595 to ASFA's February 2026 comfortable single lump sum of $630,000
// (shared/au-constants.json → asfa) and rounded to the nearest $1,000.
// test/quick-score.test.js recomputes this table from those two sources.
const ASFA_ON_TRACK_SOURCE = { 22: 8000, 25: 29000, 30: 68000, 35: 112000, 40: 162000, 45: 220000, 50: 284000, 55: 360000, 60: 444000, 65: 542000, 66: 565000, 67: 595000 };
const ASFA_ON_TRACK = { 22: 8000, 25: 31000, 30: 72000, 35: 119000, 40: 172000, 45: 233000, 50: 301000, 55: 381000, 60: 470000, 65: 574000, 66: 598000, 67: 630000 };
const ON_TRACK_AGES = Object.keys(ASFA_ON_TRACK).map(Number).sort((a, b) => a - b);

// Target for an exact age: straight line between the table's ages, the
// first row below 22 and the $630,000 goal from 67 on.
function superTargetForAge(age) {
  const first = ON_TRACK_AGES[0];
  const last = ON_TRACK_AGES[ON_TRACK_AGES.length - 1];
  if (!(age > first)) return ASFA_ON_TRACK[first];
  if (age >= last) return ASFA_ON_TRACK[last];
  let i = 0;
  while (ON_TRACK_AGES[i + 1] <= age) i++;
  const a0 = ON_TRACK_AGES[i];
  const a1 = ON_TRACK_AGES[i + 1];
  const t = (age - a0) / (a1 - a0);
  return Math.round(ASFA_ON_TRACK[a0] + t * (ASFA_ON_TRACK[a1] - ASFA_ON_TRACK[a0]));
}

// What each sentence below is about. The part's own name doesn't read as one ("Super on track is behind…").
const SUBJECT = { debt: 'Your debt', super: 'Your super', wealth: 'Your net worth' };
const HELPING_COPY = {
  debt: 'comfortable for what you earn',
  super: 'on track, or close to it, for a comfortable retirement',
  wealth: 'at or above the middle for Australians your age',
};
const DRAGGING_COPY = {
  debt: 'high for what you earn',
  super: 'behind what a comfortable retirement needs',
  wealth: 'below the middle for Australians your age',
};
const NEXT_STEP_COPY = {
  debt: 'Which debt costs you the most, and how much sooner it clears with a little extra each month.',
  super: 'Whether extra super contributions could close the gap to a comfortable retirement.',
  wealth: 'How steady saving and investing builds net worth over the next 10, 20 and 30 years.',
  liquidity: 'How many months of expenses your cash would cover. It’s the biggest part of the full score.',
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// Money answers: finite, non-negative, capped at $1B so nonsense can't blow up.
function money(v) {
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n, 0, MAX_MONEY) : 0;
}

const MAX_MONEY = 1e9;
const ASK = {
  age: 'Enter your age, from 16 to 100.',
  income: 'Enter your yearly income, or 0 if you have none.',
  assets: 'Enter what you own, or 0 if nothing.',
  debts: 'Enter what you owe, or 0 if nothing.',
  hecs: 'Enter your HECS-HELP debt, or 0 if you have none.',
  superBalance: 'Enter your super balance, or 0 if you have none.',
};

// One typed answer: { value } or { error }. Reads "90,000", "$90,000", "90k"
// and "1.2m"; anything else is asked again, never turned into another number.
function readAnswer(key, raw) {
  // Anyone can post here, so only short text or a number is looked at.
  const plain = typeof raw === 'number' || typeof raw === 'string' ? String(raw) : '';
  if (plain.length > 30) return { error: ASK[key] };
  const text = plain.trim();
  if (key === 'age') {
    const age = /^\d{1,3}$/.test(text) ? Number(text) : NaN;
    return age >= 16 && age <= 100 ? { value: age } : { error: ASK.age };
  }
  if (!text) return { error: ASK[key] };
  if (/^\$?\s*[-−–]/.test(text)) return { error: 'Enter 0 or more, without a minus sign.' };
  const m = /^\$?\s*(\d[\d,\s]*(?:\.\d*)?|\.\d+)\s*(k|m)?$/i.exec(text);
  if (!m) return { error: 'Use numbers only, like 90,000 or 90k.' };
  const times = { k: 1e3, m: 1e6 }[(m[2] || '').toLowerCase()] || 1;
  const value = Math.round(Number(m[1].replace(/[,\s]/g, '')) * times * 100) / 100;
  return value <= MAX_MONEY ? { value } : { error: 'That looks too high. Check the amount.' };
}

// All six answers: { inputs, errors }, errors keyed by question. HECS-HELP may
// be left out: most people have none, and the form starts it at 0.
function readAnswers(raw) {
  const r = raw || {};
  const inputs = {};
  const errors = {};
  for (const key of Object.keys(ASK)) {
    const blank = r[key] === undefined || r[key] === null || r[key] === '';
    const answer = readAnswer(key, key === 'hecs' && blank ? 0 : r[key]);
    if (answer.error) errors[key] = answer.error;
    else inputs[key] = answer.value;
  }
  return { inputs, errors };
}

function sanitiseInputs(raw) {
  const r = raw || {};
  const age = Number(r.age);
  return {
    age: Number.isFinite(age) && age > 0 ? clamp(Math.round(age), 16, 100) : 35,
    income: money(r.income),
    assets: money(r.assets),
    debts: money(r.debts),
    hecs: money(r.hecs),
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
  const { age, income, assets, debts, hecs, superBalance } = inp;
  // One debt figure can't say which part is a home loan. Debt covered by what
  // the person owns is judged on repayments, like a home loan; the rest counts
  // as other debt.
  const homeLoan = Math.min(debts, assets);
  const parts = formula.scoreParts({
    // Savings are part of what the person owns, so cash of 0 here isn't a gap.
    age, income, noIncome: income <= 0, working: income > 0, cash: 0, property: assets, homeLoan, debt: debts - homeLoan, hecs, superBalance,
  });
  // With no income, any debt is out of reach of repayments.
  if (parts.debt.score === null) parts.debt = { score: 0 };
  const total = Math.round(formula.combine(parts));
  const pillars = formula.PART_KEYS.map((key) => ({
    key, label: formula.LABELS[key], weight: Math.round(formula.WEIGHTS[key] * 100),
    included: parts[key].score !== null, score: parts[key].score === null ? null : Math.round(parts[key].score),
  }));

  const real = pillars.filter((p) => p.included);
  const asc = real.slice().sort((a, b) => a.score - b.score);
  const desc = real.slice().sort((a, b) => b.score - a.score);
  const helping = desc.filter((p) => p.score >= 65).slice(0, 2);
  const dragging = asc.filter((p) => p.score < 65).slice(0, 2);
  const sentence = (p, copy) => ({ label: SUBJECT[p.key], text: ` is ${copy[p.key]}.` });
  const helpingParts = helping.map((p) => sentence(p, HELPING_COPY));
  const holdingBackParts = dragging.map((p) => sentence(p, DRAGGING_COPY));

  return {
    inputs: inp,
    total,
    band: scoreBand(total),
    estimate: true,
    measured: real.length,
    netWorth: assets + superBalance - debts - hecs,
    pillars,
    helping: helpingParts.map((p) => p.label + p.text),
    holdingBack: holdingBackParts.map((p) => p.label + p.text),
    // Same sentences split into label + rest, so the page can bold the label.
    helpingParts,
    holdingBackParts,
    nextSteps: [NEXT_STEP_COPY.liquidity, ...asc.slice(0, 2).map((p) => NEXT_STEP_COPY[p.key])],
  };
}

return { computeQuickScore, readAnswer, readAnswers, sanitiseInputs, scoreBand, superTargetForAge, ASFA_ON_TRACK, ASFA_ON_TRACK_SOURCE };
}));
