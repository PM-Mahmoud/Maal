// shared/spending-budget.mjs — pure maths behind Spending › Budget
// (/app/spending/budget, Figma page 21 "Budget · Set"). No I/O, no DOM:
// test/spending-budget.test.js covers every function (CLAUDE.md: financial
// calculations need a deterministic test).
//
// Money is AUD; inputs may arrive as strings (Postgres NUMERIC/BIGINT).

const num = (v) => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const cents = (v) => Math.round(num(v) * 100);
const pad2 = (n) => String(n).padStart(2, "0");

/** Whole months from `today` to `date` ("YYYY-MM-DD"), at least 1; null if no or past date. */
export function monthsUntil(date, today = new Date()) {
  if (!date) return null;
  const d = new Date(String(date).slice(0, 10) + "T00:00:00");
  if (Number.isNaN(d.getTime())) return null;
  const months = (d.getFullYear() - today.getFullYear()) * 12 + (d.getMonth() - today.getMonth());
  if (d < new Date(today.getFullYear(), today.getMonth(), today.getDate())) return null;
  return Math.max(1, months);
}

/**
 * Split a monthly savings target across goals (Budget "Suggested split").
 * Goals with a monthly amount set on the Goals page (Monthly plan) get exactly
 * that amount. Every other unfinished goal with a future target date needs
 * (target − saved) ÷ months left, rounded up to the next $10; when those
 * needs add up to more than what's left of the savings target, each gets the
 * same share of it (whole dollars, rounded down). Whatever is left is
 * "unassigned" (never below 0); when the amounts the member set add up to more
 * than the savings target, `over` is the difference. Archived or reached goals
 * get nothing.
 * Returns { parts: [{ id, name, amount, need }], unassigned, over, total }.
 */
export function goalSplit(goals, savings, today = new Date()) {
  const pool = Math.max(0, cents(savings));
  const fixed = [];
  const wants = [];
  for (const g of Array.isArray(goals) ? goals : []) {
    if (g.archived || g.reached) continue;
    const target = cents(g.target_amount ?? g.target);
    const saved = cents(g.current_amount ?? g.current);
    const left = target - saved;
    if (g.monthly_amount != null && g.monthly_amount !== "") {
      const set = cents(g.monthly_amount);
      if (set > 0 && left > 0) fixed.push({ id: g.id, name: String(g.name || "Goal"), amount: set / 100, need: set / 100 });
      continue;
    }
    const months = monthsUntil(g.target_date, today);
    if (!(left > 0) || !months) continue;
    const need = Math.ceil(left / months / 1000) * 1000; // next $10, in cents
    wants.push({ id: g.id, name: String(g.name || "Goal"), need });
  }
  const fixedTotal = fixed.reduce((a, p) => a + cents(p.amount), 0);
  const rest = Math.max(0, pool - fixedTotal);
  const totalNeed = wants.reduce((a, w) => a + w.need, 0);
  const scale = totalNeed > rest && totalNeed > 0 ? rest / totalNeed : 1;
  const parts = [...fixed, ...wants.map((w) => {
    const c = scale === 1 ? w.need : Math.floor((w.need * scale) / 100) * 100;
    return { id: w.id, name: w.name, amount: c / 100, need: w.need / 100 };
  })];
  const used = parts.reduce((a, p) => a + cents(p.amount), 0);
  return { parts, unassigned: Math.max(0, pool - used) / 100, over: Math.max(0, used - pool) / 100, total: pool / 100 };
}

/** Share of the month gone on `today` (0–100, whole number). */
export function monthElapsedPct(today = new Date()) {
  const days = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  return Math.round((today.getDate() / days) * 100);
}

/**
 * Cash flow outlook (Budget page). `history` = monthlyCashFlow() rows ending
 * with the current month (oldest first). Past month-end cash balances are
 * worked back from today's cash: balance at the end of month k = cash today −
 * the net of every later month (the current month counts what has happened so
 * far). Projected months each add average income − the set budget.
 * Returns { months: [{ key, year, month, income, expenses, balance, projected }],
 *   cashToday, cashEnd, change, monthlySavings }.
 */
export function cashOutlook({ history, cashToday, monthlyIncome, monthlyBudget, ahead = 5 }) {
  const rows = Array.isArray(history) ? history : [];
  const today = cents(cashToday);
  const inc = Math.max(0, cents(monthlyIncome));
  const bud = Math.max(0, cents(monthlyBudget));
  const save = inc - bud;
  const months = [];
  let later = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    months.unshift({
      key: r.key, year: r.year, month: r.month,
      income: cents(r.income) / 100, expenses: cents(r.expenses) / 100,
      balance: (today - later) / 100, projected: false,
    });
    later += cents(r.income) - cents(r.expenses);
  }
  const last = rows[rows.length - 1];
  let y = last ? last.year : new Date().getFullYear();
  let m = last ? last.month : new Date().getMonth();
  let bal = today;
  for (let k = 1; k <= ahead; k++) {
    m += 1;
    if (m > 11) { m = 0; y += 1; }
    bal += save;
    months.push({ key: `${y}-${pad2(m + 1)}`, year: y, month: m, income: inc / 100, expenses: bud / 100, balance: bal / 100, projected: true });
  }
  return { months, cashToday: today / 100, cashEnd: bal / 100, change: (bal - today) / 100, monthlySavings: save / 100 };
}

/**
 * Budget summary sentence parts, from the member's own figures only.
 * Returns { usedPct, elapsedPct, status: "under" | "ahead" | "over", savings }.
 * "ahead" = spending faster than the month is passing (more than 10 points).
 */
export function budgetPace({ spent, budget, today = new Date() }) {
  const b = num(budget);
  if (!(b > 0)) return null;
  const usedPct = Math.round((num(spent) / b) * 100);
  const elapsedPct = monthElapsedPct(today);
  const status = num(spent) > b ? "over" : usedPct > elapsedPct + 10 ? "ahead" : "under";
  return { usedPct, elapsedPct, status };
}
