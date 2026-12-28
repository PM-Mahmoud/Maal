// lib/goal-progress.js — PURE derivation of a goal's live progress.
//
// PR 7 turns goals from static numbers the user types into figures DERIVED from
// their real financials. This module is deliberately pure (no DB, no I/O) so the
// money math is covered by deterministic tests (test/goal-progress.test.js) per
// the repo's financial-calculation rule.
//
// A goal points at one aggregate `source` of the user's live position:
//   net_worth | cash | super | investments | debts   (or 'manual' = no source)
// Live source values come from db/snapshots.snapshotValuesFromProfile(), i.e.
// { netWorth, cash, super, investments, debts }.
//
// Target can be an absolute dollar amount OR a percentage of the source's
// baseline value (captured at creation) — matching the goals UI's "% of Source"
// control: a percent target is `baseline * pct/100` (e.g. 50% of Source, or 120%
// to mean "grow to 1.2× today").

const SOURCE_KEYS = {
  net_worth: 'netWorth',
  cash: 'cash',
  super: 'super',
  investments: 'investments',
  debts: 'debts',
};

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function round2(n) {
  return Math.round((num(n) + Number.EPSILON) * 100) / 100;
}

// Live value of an aggregate source. Debts come back as a positive magnitude
// (what you owe), matching snapshotValuesFromProfile's debtsTotal.
function liveSourceValue(sourceType, financials, sourceRef) {
  if (sourceType === 'account') {
    const accounts = (financials && financials.accounts) || {};
    return Math.max(0, num(accounts[sourceRef]));
  }
  if (sourceType === 'category') {
    const categories = (financials && financials.categories) || {};
    return Math.max(0, num(categories[sourceRef]));
  }
  const key = SOURCE_KEYS[sourceType];
  if (!key) return 0;
  return Math.max(0, num(financials && financials[key]));
}

// True when a goal follows one account and that account is no longer there.
// `accounts` is absent when balances couldn't load, which is not the same thing.
function isSourceMissing(goal, financials) {
  const accounts = financials && financials.accounts;
  return Boolean(goal && goal.source_type === 'account' && goal.source_ref && accounts && accounts[goal.source_ref] === undefined);
}

// Whether the live figure behind a pay-off goal is known. Without it a missing
// balance would read as $0 owing, and the goal as paid off.
function hasLiveDebt(goal, financials) {
  const f = financials || {};
  const v = goal.source_type === 'debts' ? f.debts : (f.accounts || {})[goal.source_ref];
  return v !== undefined && v !== null;
}

function finalize(current, target) {
  const c = Math.max(0, num(current));
  const t = Math.max(0, num(target));
  const pct = t > 0 ? Math.min(100, Math.max(0, Math.round((c / t) * 100))) : 0;
  return {
    current_amount: round2(c),
    target_amount: round2(t),
    pct,
    reached: t > 0 && c >= t,
  };
}

// Resolve the target dollar figure for a goal given its baseline source value.
function resolveTarget(goal, baseline) {
  if ((goal.target_kind || 'amount') === 'percent') {
    return Math.max(0, baseline * (num(goal.target_pct) / 100));
  }
  return Math.max(0, num(goal.target_amount));
}

// deriveGoalProgress(goal, financials) -> { current_amount, target_amount, pct, reached }
//
// goal: { source_type, target_kind, target_amount, target_pct, baseline_amount,
//         current_amount }  (current_amount is the manual fallback)
// financials: { netWorth, cash, super, investments, debts }
function deriveGoalProgress(goal, financials) {
  const g = goal || {};
  const sourceType = g.source_type || 'manual';
  const baseline = num(g.baseline_amount);

  const linked = SOURCE_KEYS[sourceType] || ((sourceType === 'account' || sourceType === 'category') && g.source_ref);
  // MANUAL — no live source; the user maintains current_amount by hand.
  if (sourceType === 'manual' || !linked) {
    return finalize(num(g.current_amount), Math.max(0, num(g.target_amount)));
  }

  const live = liveSourceValue(sourceType, financials, g.source_ref);

  // PAY OFF (all debts, or one debt account "debt:<id>") — progress is how
  // much of the baseline debt is cleared, so it rises as the live debt falls.
  // Target is the amount you intend to pay down (default: the whole baseline;
  // or pct% of it).
  if (sourceType === 'debts' || isDebtAccount(g)) {
    const target = resolveTarget(g, baseline) || (g.target_kind === 'percent' ? 0 : baseline);
    const cleared = hasLiveDebt(g, financials) ? Math.max(0, baseline - live) : 0; // paid down since creation
    return finalize(Math.min(cleared, target || cleared), target);
  }

  // GROW / SAVE / INVEST (net_worth/cash/super/investments) — current is the live
  // source value; target is an absolute $ or a % of the baseline.
  return finalize(live, resolveTarget(g, baseline));
}

// One debt account ("debt:<id>") counts like the debts total: paid down.
function isDebtAccount(goal) {
  return goal && goal.source_type === 'account' && /^debt:/.test(String(goal.source_ref || ''));
}

// ONE ACCOUNT ("cash:<id>") — current is that account's live balance.
// ONE CATEGORY — current is the net total moved into the category: every
// transaction tagged with it, money out counting up and money back down.
// Both fall through to the GROW / SAVE branch above.

// Which aggregate source a goal category defaults to (used when the client sends
// a category but not an explicit source_type — keeps old create payloads working).
function defaultSourceForCategory(category) {
  switch (category) {
    case 'debt': return 'debts';
    case 'retirement': return 'super';
    case 'invest': return 'investments';
    case 'net_worth': return 'net_worth';
    case 'emergency':
    case 'home':
    case 'education':
    case 'travel': return 'cash';
    default: return 'manual';
  }
}

module.exports = {
  deriveGoalProgress,
  defaultSourceForCategory,
  liveSourceValue,
  isDebtAccount,
  isSourceMissing,
  SOURCE_KEYS,
};
