// shared/goals.mjs — pure maths behind the Goals page (/app/goals, Figma page
// 25): on track / behind, projected dates, money needed each month, the
// Monthly plan (goals split the Budget savings target), page totals,
// milestones, the progress chart and suggestions. No I/O, no DOM:
// test/goals-plan.test.js covers every function (CLAUDE.md: financial
// calculations need a deterministic test).
//
// A goal is the shape GET /api/v1/goals returns (db/goals.withProgress):
// { target_amount, current_amount, baseline_amount, monthly_amount|null,
//   target_date|null, created_at, source_type, source_ref, reached, archived }.
// Money is AUD; inputs may arrive as strings (Postgres NUMERIC).

const num = (v) => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const cents = (v) => Math.round(num(v) * 100);

/** Local date from "YYYY-MM-DD" or an ISO time; null when missing or invalid. */
export function toDate(v) {
  if (!v) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  const s = String(v);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s.slice(0, 10)) && s.length <= 10 ? new Date(s + "T00:00:00") : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** First of the month `n` months after `date`'s month. */
export function addMonths(date, n) {
  return new Date(date.getFullYear(), date.getMonth() + n, 1);
}

/** Whole calendar months from `from` to `to` (can be negative). */
export function monthsBetween(from, to) {
  return (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
}

/** Goals that pay down a debt: progress is the amount cleared, it starts at 0. */
export function isPayoff(goal) {
  return goal?.source_type === "debts" || (goal?.source_type === "account" && /^debt:/.test(String(goal?.source_ref || "")));
}

/** Goals filled from the member's savings (Saved so far, Monthly plan). */
export function isSavingsGoal(goal) {
  const s = goal?.source_type || "manual";
  if (s === "account") return !isPayoff(goal);
  return s === "manual" || s === "category" || s === "cash";
}

export function isActive(goal) {
  return !goal?.archived && !goal?.reached;
}

/** Amount still to go (never below 0). */
export function leftToGo(goal) {
  return Math.max(0, cents(goal?.target_amount) - cents(goal?.current_amount)) / 100;
}

/**
 * Goals on a total that grows with markets and contributions (super,
 * investments, net worth). A straight line from past gains would understate
 * compounding, so without a monthly amount they get no on track / behind
 * call: their status is "tracking" and the Forecast models them properly.
 */
export function isMarketGoal(goal) {
  const s = goal?.source_type;
  return s === "super" || s === "investments" || s === "net_worth";
}

/**
 * Monthly rate the goal is moving at: the monthly amount the member set, or
 * (for goals linked to cash, an account, a category or debts) what it has
 * gained per month since it was created. Manual and market goals without a
 * monthly amount have no rate (null).
 */
export function monthlyRate(goal, today = new Date()) {
  const set = goal?.monthly_amount;
  if (set != null && num(set) > 0) return num(set);
  const s = goal?.source_type || "manual";
  if (s === "manual" || isMarketGoal(goal)) return null;
  const start = toDate(goal?.created_at);
  if (!start) return null;
  const months = monthsBetween(start, today);
  if (months < 1) return null;
  const startValue = isPayoff(goal) ? 0 : num(goal?.baseline_amount);
  const gained = num(goal?.current_amount) - startValue;
  if (!(gained > 0)) return null;
  return Math.round((gained / months) * 100) / 100;
}

/** Month the goal is expected to be reached at its rate, or null. */
export function projectedDate(goal, today = new Date()) {
  const left = leftToGo(goal);
  if (left <= 0) return null;
  const rate = monthlyRate(goal, today);
  if (!rate) return null;
  return addMonths(today, Math.ceil(left / rate));
}

/** Monthly amount needed to reach the target by its date (next $10), or null. */
export function neededMonthly(goal, today = new Date()) {
  const due = toDate(goal?.target_date);
  const left = leftToGo(goal);
  if (!due || left <= 0) return null;
  const months = monthsBetween(today, due);
  if (months < 1) return null;
  return Math.ceil(left / months / 10) * 10;
}

/**
 * Can the member move this goal's finish? Only while it is active and has
 * money to go, and not for a market goal without a monthly amount, which gets
 * no straight line (see isMarketGoal).
 */
export function canPlan(goal, today = new Date()) {
  const key = goalStatus(goal, today).key;
  if (isMarketGoal(goal) && !(num(goal?.monthly_amount) > 0)) return false;
  return isActive(goal) && key !== "reached" && key !== "missing" && leftToGo(goal) > 0;
}

/**
 * The plan at a monthly amount: { monthly, months, date } where `date` is the
 * first of the month the goal is reached. Null without a positive amount.
 */
export function planForMonthly(goal, monthly, today = new Date()) {
  const m = cents(monthly);
  const left = cents(leftToGo(goal));
  if (m <= 0 || left <= 0) return null;
  const months = Math.ceil(left / m);
  return { monthly: m / 100, months, date: addMonths(today, months) };
}

/** The plan that finishes in the month of `date` (next $10 a month, at least one month from today). */
export function planForMonth(goal, date, today = new Date()) {
  const due = toDate(date);
  if (!due || leftToGo(goal) <= 0) return null;
  const months = Math.max(1, monthsBetween(today, due));
  const monthly = Math.ceil(cents(leftToGo(goal)) / months / 1000) * 10;
  return { monthly, months, date: addMonths(today, Math.ceil(cents(leftToGo(goal)) / (monthly * 100))) };
}

/**
 * Range for the monthly slider: from a slow plan (10 years, or a third of the
 * starting amount when that is lower) to three times the starting amount or
 * done in three months, whichever is lower. Steps are round numbers.
 */
export function planBounds(goal, today = new Date()) {
  const left = leftToGo(goal);
  const start = monthlyRate(goal, today) || neededMonthly(goal, today) || Math.ceil(left / 24 / 10) * 10;
  const step = start >= 2000 ? 50 : start >= 200 ? 10 : 5;
  const snap = (v) => Math.max(step, Math.round(v / step) * step);
  const min = snap(Math.min(left / 120, start / 3));
  const max = Math.max(min + step, snap(Math.max(start, Math.min(start * 3, left / 3))));
  return { start, min, max, step };
}

/**
 * Status chip on a goal card.
 * key: "reached" | "on_track" | "behind" | "no_date" | "tracking" (market goals, see isMarketGoal)
 *   | "missing" (the account it follows was removed)
 *   | "not_started" (nothing saved and no monthly amount, so there is no plan to be on track with)
 * A goal whose target date has passed is behind, whatever its rate.
 * projected: Date | null (expected month at its rate)
 * need: monthly amount to reach it by the target date, or null
 */
export function goalStatus(goal, today = new Date()) {
  const need = neededMonthly(goal, today);
  if (goal?.reached || (num(goal?.target_amount) > 0 && leftToGo(goal) <= 0)) return { key: "reached", projected: null, need: null };
  if (goal?.source_missing) return { key: "missing", projected: null, need: null };
  const projected = projectedDate(goal, today);
  const due = toDate(goal?.target_date);
  if (isPastDue(goal, today)) return { key: "behind", projected, need: null };
  if (!projected && isMarketGoal(goal)) return { key: "tracking", projected: null, need };
  if (!due) return { key: projected ? "on_track" : "no_date", projected, need: null };
  if (projected) {
    const dueMonth = new Date(due.getFullYear(), due.getMonth(), 1);
    return { key: projected > dueMonth ? "behind" : "on_track", projected, need };
  }
  // No rate yet: compare progress with the time used since the goal started.
  const start = toDate(goal?.created_at);
  const target = num(goal?.target_amount);
  const early = num(goal?.current_amount) > 0 ? "on_track" : "not_started";
  if (start && due > start && target > 0) {
    const used = Math.max(0, Math.min(1, (today - start) / (due - start)));
    const done = num(goal?.current_amount) / target;
    return { key: done < used - 0.05 ? "behind" : early, projected: null, need };
  }
  return { key: early, projected: null, need };
}

/**
 * Monthly plan: how the Budget savings target is split across active goals
 * by the monthly amounts the member set. `unassigned` is negative when the
 * goals ask for more than the savings target.
 * Returns { parts: [{ id, name, amount }], assigned, savings, unassigned }.
 */
export function monthlyPlan(goals, savings) {
  const parts = [];
  for (const g of Array.isArray(goals) ? goals : []) {
    if (!isActive(g)) continue;
    const a = cents(g.monthly_amount);
    if (a > 0) parts.push({ id: g.id, name: String(g.name || "Goal"), amount: a / 100 });
  }
  const assigned = parts.reduce((s, p) => s + cents(p.amount), 0);
  const pool = cents(savings);
  return { parts, assigned: assigned / 100, savings: pool / 100, unassigned: (pool - assigned) / 100 };
}

/** Header stats: active goals, how many are on track or behind, saved so far, planned this month. */
export function goalsSummary(goals, today = new Date()) {
  let active = 0, onTrack = 0, behind = 0, saved = 0, planned = 0;
  for (const g of Array.isArray(goals) ? goals : []) {
    if (g.archived) continue;
    if (g.reached) continue;
    active++;
    const s = goalStatus(g, today).key;
    if (s === "behind") behind++; else if (s === "on_track") onTrack++;
    planned += cents(g.monthly_amount);
  }
  saved = savedOnce(goals);
  return { active, onTrack, behind, saved: saved / 100, planned: planned / 100 };
}

/**
 * Cents saved across savings goals, counting each balance once. Goals on the
 * same account share one balance, and a goal on total cash already holds every
 * bank account.
 */
function savedOnce(goals) {
  const accounts = new Map();
  let cash = null, other = 0;
  for (const g of Array.isArray(goals) ? goals : []) {
    if (g.archived || !isSavingsGoal(g)) continue;
    const c = cents(g.current_amount);
    if (g.source_type === "account") accounts.set(g.source_ref, c);
    else if (g.source_type === "cash") cash = c;
    else other += c;
  }
  return other + (cash ?? [...accounts.values()].reduce((a, c) => a + c, 0));
}

/** Active goals that already count this account's balance (`exceptId` = the goal being edited). */
export function goalsOnAccount(goals, key, exceptId = null) {
  return (Array.isArray(goals) ? goals : [])
    .filter((g) => isActive(g) && g.source_type === "account" && g.source_ref === key && String(g.id) !== String(exceptId));
}

/** The account a new goal starts on: the first no other active goal follows, else the first. */
export function defaultAccount(accounts, goals) {
  const list = Array.isArray(accounts) ? accounts : [];
  return list.find((a) => !goalsOnAccount(goals, a.key).length) ?? list[0] ?? null;
}

/** True once a goal's target date has gone by (the day itself still counts). */
export function isPastDue(goal, today = new Date()) {
  const due = toDate(goal?.target_date);
  return !!due && due < new Date(today.getFullYear(), today.getMonth(), today.getDate());
}

/**
 * Average monthly expenses over full months only. `rows` are monthly totals
 * [{ key: "YYYY-MM", expenses }]; `firstDay` and `lastDay` are the member's first
 * and last transactions ("YYYY-MM-DD"). Months outside them hold no data (an
 * import that stopped in June says nothing about July). The first month is left
 * out when the records start after its first week, the last when they stop
 * before its last week or so, and so is `currentKey` (still running). With no
 * full month yet, it averages what there is.
 */
export function averageFullMonths(rows, firstDay, lastDay, currentKey = null) {
  if (!firstDay || !lastDay) return 0;
  const from = String(firstDay).slice(0, 7), to = String(lastDay).slice(0, 7);
  const day = (iso) => Number(String(iso).slice(8, 10));
  const data = (Array.isArray(rows) ? rows : []).filter((r) => r.key >= from && r.key <= to);
  const full = data.filter((r) => r.key !== currentKey && (r.key !== from || day(firstDay) <= 7) && (r.key !== to || day(lastDay) >= 22));
  const use = full.length ? full : data;
  return use.length ? Math.round(use.reduce((a, r) => a + num(r.expenses), 0) / use.length) : 0;
}

/** 25 / 50 / 75 / 100% milestones with whether each is reached and its expected month. */
export function goalMilestones(goal, today = new Date()) {
  const target = num(goal?.target_amount);
  const current = num(goal?.current_amount);
  const rate = monthlyRate(goal, today);
  return [25, 50, 75, 100].map((pct) => {
    const amount = Math.round(target * pct) / 100;
    const reached = target > 0 && current >= amount;
    const est = !reached && rate ? addMonths(today, Math.ceil((amount - current) / rate)) : null;
    return { pct, amount, reached, est };
  });
}

/**
 * Points for the progress chart. `history` (optional) is [{ date, value }]
 * of the goal's own progress (oldest first); without it the line runs from
 * the goal's start to today. The projection carries on at the goal's rate
 * until it reaches the target (at most 40 years). Values are progress
 * amounts, dates ISO "YYYY-MM-DD".
 */
export function progressSeries(goal, today = new Date(), history = null) {
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const current = num(goal?.current_amount);
  const target = num(goal?.target_amount);
  let past = (Array.isArray(history) ? history : [])
    .map((p) => ({ date: String(p.date).slice(0, 10), value: Math.max(0, num(p.value)) }))
    .filter((p) => toDate(p.date) && p.date < iso(today));
  if (!past.length) {
    const start = toDate(goal?.created_at);
    const startValue = isPayoff(goal) || goal?.source_type === "category" || goal?.source_type === "manual" ? 0 : num(goal?.baseline_amount);
    if (start && start < today) past = [{ date: iso(start), value: Math.min(startValue, current) }];
  }
  past = [...past, { date: iso(today), value: current }];
  const projected = [];
  const rate = monthlyRate(goal, today);
  if (rate && target > current) {
    const months = Math.min(480, Math.ceil((target - current) / rate));
    projected.push({ date: iso(today), value: current });
    projected.push({ date: iso(addMonths(today, months)), value: target });
  }
  return { past, projected };
}

/** Six months of expenses, rounded up to the next $100 (Emergency fund hint). */
export function emergencyTarget(monthlyExpenses, months = 6) {
  const m = num(monthlyExpenses);
  if (!(m > 0)) return 0;
  return Math.ceil((m * months) / 100) * 100;
}

/**
 * Up to three general suggestions (Figma "Suggestions"): never personal
 * advice, only from the member's own figures.
 * ctx: { unassigned, monthlyExpenses, debts: [{ name, balance }] }
 * Returns [{ id, title, text, kind, amount? }].
 */
export function goalSuggestions(goals, ctx = {}) {
  const list = (Array.isArray(goals) ? goals : []).filter((g) => !g.archived);
  const has = (cat) => list.some((g) => g.category === cat);
  const out = [];
  const unassigned = num(ctx.unassigned);
  if (unassigned >= 50 && list.some(isActive)) {
    out.push({ id: "unassigned", kind: "other", amount: unassigned, title: `Give your unassigned ${fmt(unassigned)} a goal`, text: "From your Budget savings target" });
  }
  if (!has("emergency")) {
    const t = emergencyTarget(ctx.monthlyExpenses);
    out.push({ id: "emergency", kind: "emergency", amount: t || undefined, title: "Build an emergency fund", text: t ? `Six months of expenses is ${fmt(t)}` : "A cash buffer for surprises" });
  }
  const debt = (Array.isArray(ctx.debts) ? ctx.debts : []).filter((d) => num(d.balance) > 0).sort((a, b) => num(b.balance) - num(a.balance))[0];
  if (debt && !has("debt")) {
    out.push({ id: "debt", kind: "debt", amount: num(debt.balance), title: `Pay off ${debt.name}`, text: `${fmt(num(debt.balance))} to go` });
  }
  if (!has("home")) out.push({ id: "home", kind: "home", title: "Save for a home deposit", text: "Save towards your first or next home" });
  if (!has("education")) out.push({ id: "education", kind: "education", title: "Save for education", text: "Plan ahead for school or uni costs" });
  return out.slice(0, 3);
}

function fmt(n) {
  return `$${Math.round(num(n)).toLocaleString("en-AU")}`;
}
