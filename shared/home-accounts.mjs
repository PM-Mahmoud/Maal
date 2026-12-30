/**
 * Home dashboard money math — shared pure functions.
 *
 * SINGLE SOURCE OF TRUTH for how the Home net-worth card turns the user's
 * account rows (cash_accounts, investments, super_accounts, properties, debts,
 * other_assets) and daily net-worth snapshots into:
 *   - the per-account list shown in "Filter accounts",
 *   - the headline total for the selected accounts,
 *   - the chart series for the selected accounts and range,
 *   - the change figure under the headline,
 *   - the month's spending calendar.
 *
 * Covered by test/home-accounts.test.js (deterministic, no DB). ESM (.mjs) so
 * Vite bundles it natively; the CommonJS test suite loads it with import().
 *
 * Postgres BIGINT columns arrive as strings, so every amount goes through
 * num() before arithmetic.
 */

import { typedHecs } from "./debt-kind.mjs";
import { superName } from "./super-name.mjs";
import { countsAsSpend, txnDay } from "./spending-overview.mjs";
import { effectiveTransactions } from "./transaction-splits.mjs";

const CATEGORIES = ["cash", "investments", "super", "other", "debts"];

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Where each row that stands for an amount typed in Financial health is edited (?edit=). */
export const TYPED_EDIT = {
  "profile:cash": "cash_spending", "profile:super": "super_savings", "profile:investments": null, "profile:home": "debt_credit",
  "profile:home_loan": "debt_credit", "profile:debt": "debt_credit", "profile:hecs": "income_tax",
};
/** True for a row that stands for an amount typed in Financial health, not an account. */
export const isTyped = (account) => Object.hasOwn(TYPED_EDIT, account.id);

function emptyCategories() {
  return { cash: 0, investments: 0, super: 0, other: 0, debts: 0 };
}

/**
 * Normalise raw table rows into Home accounts. Each account carries the amount
 * it contributes to each snapshot category; `balance` is its net contribution
 * to net worth (debts negative, property = value - mortgage).
 *
 * @param {{cash?:object[], investments?:object[], super?:object[], properties?:object[], debts?:object[], other?:object[], typed?:object|null, profileHecs?:number|string|null}} rows
 *   typed: the amounts typed in Financial health that no account holds
 *   (`components.typed` from /api/v1/wealth-summary). Each shows as its own row
 *   until the member adds that kind of account. profileHecs: the HECS-HELP
 *   balance alone, for callers without `typed`.
 */
export function buildHomeAccounts(rows = {}, { hidden = false } = {}) {
  const out = [];
  const push = (row, id, kind, name, institution, categories, extra = {}) => {
    // Default: accounts counted in net worth. { hidden: true }: only the ones
    // the member left out of it (Home Accounts tab, "Hidden from net worth").
    if ((row.include_in_net_worth === false) !== hidden) return;
    extra = {
      subtype: row.account_type || row.kind || row.property_type || null, source: row.source || null, updatedAt: row.updated_at || row.created_at || null,
      owner: row.owner || null, accountReference: row.account_reference ? String(row.account_reference) : null, ...extra,
    };
    const c = { ...emptyCategories(), ...categories };
    const balance = c.cash + c.investments + c.super + c.other - c.debts;
    // Linked providers can replace row IDs on every sync. Use their stable
    // reference for history while retaining the UI's existing filter IDs.
    const reference = String(row.account_reference || "");
    const historyKey = /^(?!(?:cash|investment|debt|super|property|other|manual):)[a-z][a-z0-9_-]*:[A-Za-z0-9_-]+$/.test(reference) ? reference : id;
    out.push({ id, historyKey, kind, name, institution: institution || null, categories: c, balance, ...extra });
  };
  for (const r of rows.cash || []) {
    push(r, `cash:${r.id}`, "cash", r.label || "Bank account", r.institution || r.label, { cash: num(r.balance) }, {
      reference: r.account_ending || null,
    });
  }
  for (const r of rows.investments || []) {
    push(r, `investment:${r.id}`, "investment", r.name || r.ticker || "Investment", r.platform || r.institution || r.name, { investments: num(r.value) }, {
      returnPct: holdingReturn(r.value, r.cost_basis).pct,
    });
  }
  for (const r of rows.super || []) {
    push(r, `super:${r.id}`, "super", superName(r) || "Super account", r.fund_name || r.label, { super: num(r.balance) });
  }
  for (const r of rows.properties || []) {
    push(r, `property:${r.id}`, "property", r.label || "Property", null, { other: num(r.value), debts: num(r.mortgage_balance) });
  }
  for (const r of rows.debts || []) {
    push(r, `debt:${r.id}`, "debt", r.label || "Debt", r.lender || r.institution || r.label, { debts: num(r.balance) });
  }
  for (const r of rows.other || []) {
    push(r, `other:${r.id}`, "other", r.label || "Other asset", null, { other: num(r.value) });
  }
  const typed = rows.typed || { hecs: typedHecs(rows.debts, rows.profileHecs) };
  const pushTyped = (key, subtype, kind, name, categories) => {
    if (Object.values(categories).some((v) => v > 0)) push({ kind: subtype, source: "profile" }, `profile:${key}`, kind, name, null, categories);
  };
  pushTyped("cash", null, "cash", "Cash and savings", { cash: num(typed.cash) });
  pushTyped("investments", null, "investment", "Investments", { investments: num(typed.investments) });
  pushTyped("super", null, "super", "Super", { super: num(typed.super) });
  const home = num(typed.home);
  if (home > 0) pushTyped("home", null, "property", "Home", { other: home, debts: num(typed.homeLoan) });
  else pushTyped("home_loan", "mortgage", "debt", "Home loan", { debts: num(typed.homeLoan) });
  pushTyped("debt", null, "debt", "Cards and loans", { debts: num(typed.debt) });
  pushTyped("hecs", "hecs", "debt", "HECS-HELP", { debts: num(typed.hecs) });
  return out;
}

/** null / undefined selection means "all accounts". Unknown ids are ignored. */
function isSelected(selectedIds, id) {
  if (!selectedIds) return true;
  return selectedIds.includes(id);
}

/** Is any account the partner's own? Without one, "yours" and "both" are the same. */
export function hasPartnerAccounts(accounts) {
  return (accounts || []).some((a) => a.owner === "partner");
}

/**
 * Whose money: "both" is every account; "me" leaves out the ones that are the
 * partner's own. Shared accounts count in full either way, because no split is
 * stored for them.
 */
export function accountsFor(accounts, who = "both") {
  return who === "me" ? (accounts || []).filter((a) => a.owner !== "partner") : accounts || [];
}

/** Category totals and net worth for the selected accounts. */
export function filteredTotals(accounts, selectedIds = null) {
  const t = emptyCategories();
  for (const a of accounts) {
    if (!isSelected(selectedIds, a.id)) continue;
    for (const k of CATEGORIES) t[k] += num(a.categories[k]);
  }
  return { ...t, netWorth: t.cash + t.investments + t.super + t.other - t.debts };
}

/** Canonical captured amount per account, in AUD cents before aggregation. */
export function accountSnapshotValues(accounts) {
  const netWorth = new Map();
  for (const account of accounts) {
    const key = account.historyKey;
    netWorth.set(key, (netWorth.get(key) || 0) + Math.round(num(account.balance) * 100));
  }
  return [...netWorth].map(([account_key, cents]) => ({ account_key, net_worth: cents / 100 }));
}

/** True when the selection is a strict subset of the accounts. */
export function isPartialSelection(accounts, selectedIds) {
  if (!selectedIds) return false;
  return accounts.some((a) => !selectedIds.includes(a.id));
}

/** The filtered chart starts with the first captured point for its selection. */
export function filteredSeries(snapshots, accounts, selectedIds = null, accountHistory = []) {
  if (isPartialSelection(accounts, selectedIds)) {
    return accountHistory.map((s) => ({ date: s.date, value: num(s.value) }));
  }
  return snapshots.map((s) => ({ date: s.date, value: num(s.netWorth) }));
}

/**
 * Unrealised gain on a holding: value - cost basis, and percent of cost.
 * pct is null without a positive cost basis (no made-up returns).
 */
export function holdingReturn(value, costBasis) {
  const v = num(value);
  const c = num(costBasis);
  if (c <= 0) return { gain: null, pct: null };
  const gain = Math.round((v - c) * 100) / 100;
  return { gain, pct: Math.round((gain / c) * 10000) / 100 };
}

export const RANGES = ["1W", "1M", "3M", "YTD", "1Y", "ALL"];

/** Inclusive start date (YYYY-MM-DD) for a range, or null for ALL. */
export function rangeStart(range, now = new Date()) {
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  switch (range) {
    case "1W": d.setUTCDate(d.getUTCDate() - 7); break;
    case "1M": d.setUTCMonth(d.getUTCMonth() - 1); break;
    case "3M": d.setUTCMonth(d.getUTCMonth() - 3); break;
    case "6M": d.setUTCMonth(d.getUTCMonth() - 6); break;
    case "YTD": return `${now.getFullYear()}-01-01`;
    case "1Y": d.setUTCFullYear(d.getUTCFullYear() - 1); break;
    default: return null;
  }
  return d.toISOString().slice(0, 10);
}

/** Points on or after the range start. */
export function sliceSeries(series, range, now = new Date()) {
  const start = rangeStart(range, now);
  if (!start) return series.slice();
  return series.filter((p) => String(p.date).slice(0, 10) >= start);
}

const RANGE_WORDS = { "1W": "this week", "1M": "this month", "3M": "in 3 months", YTD: "this year", "1Y": "in the past year", ALL: "all time" };

/**
 * Words after a chart change: "this month", or "since 25 Dec" when the first of
 * `points` is more than two days after the range starts, because the change
 * then covers less time than the range says.
 */
export function rangePhrase(range, points, now = new Date()) {
  const start = rangeStart(range, now);
  const first = String(points?.[0]?.date ?? "").slice(0, 10);
  const days = (Date.parse(first) - Date.parse(start)) / 86400000;
  if (!(days > 2)) return RANGE_WORDS[range] ?? "";
  return `since ${new Date(first).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "UTC",
    ...(first.slice(0, 4) !== String(now.getFullYear()) && { year: "numeric" }) })}`;
}

/**
 * Change across a series: last minus first, and percent of |first|.
 * pct is null when there's nothing to compare (fewer than 2 points or a zero
 * opening value), so the UI never shows a made-up percentage.
 */
export function seriesChange(series) {
  if (!series || series.length < 2) return { change: 0, pct: null };
  const first = num(series[0].value);
  const last = num(series[series.length - 1].value);
  const change = Math.round((last - first) * 100) / 100;
  const pct = first !== 0 ? Math.round((change / Math.abs(first)) * 10000) / 100 : null;
  return { change, pct };
}

/**
 * Colour tone for a change. `favourable` says which direction is good news:
 * "up" for net worth and assets, "down" for a liability balance, so a falling
 * debt reads green. Returns "good", "bad" or "flat" (no change or not a number).
 */
export function changeTone(change, { favourable = "up" } = {}) {
  const c = Number(change);
  if (!Number.isFinite(c) || c === 0) return "flat";
  const rising = c > 0;
  return rising === (favourable !== "down") ? "good" : "bad";
}

/**
 * Spending for one calendar month from signed transactions (negative = money
 * out), by the same rules as the Spending pages: hidden transactions and hidden
 * split parts are left out, and so is any category in `excluded` (the member's
 * "counts as spending" switches; Income, Credit Card Payments and Transfers
 * when not given). Refunds are not netted off.
 * Returns the total spent and an array of per-day totals (index 0 = day 1).
 * Days after `today` (in the current month) are null so the calendar can show
 * them as not-yet-happened.
 */
export function monthSpending(transactions, year, month /* 0-11 */, today = new Date(), excluded) {
  const days = new Date(year, month + 1, 0).getDate();
  const byDay = Array.from({ length: days }, () => 0);
  let total = 0;
  const isCurrent = today.getFullYear() === year && today.getMonth() === month;
  for (const t of effectiveTransactions(transactions)) {
    const day = txnDay(t);
    if (!day) continue;
    const [y, m, d] = day.split("-").map(Number);
    if (y !== year || m !== month + 1) continue;
    if (isCurrent && d > today.getDate()) continue;
    if (!countsAsSpend(t, excluded)) continue;
    const amt = -num(t.amount);
    byDay[d - 1] += amt;
    total += amt;
  }
  const result = byDay.map((v, i) => (isCurrent && i + 1 > today.getDate() ? null : Math.round(v * 100) / 100));
  return { total: Math.round(total * 100) / 100, byDay: result };
}

/**
 * Spending calendar heat level for one day (DESIGN.md section 7): 0 = nothing
 * spent, 1 under $50, 2 from $50, 3 from $150, 4 from $500.
 */
export function spendingHeat(amount) {
  const v = num(amount);
  if (v <= 0) return 0;
  if (v >= 500) return 4;
  if (v >= 150) return 3;
  if (v >= 50) return 2;
  return 1;
}

/**
 * Month-to-date spending against the same days of last month ("$312 less than
 * this time in November"). Last month is cut at today's day of the month, or
 * at its own last day when it is shorter.
 */
export function monthToDateComparison(transactions, today = new Date(), excluded) {
  const year = today.getFullYear();
  const month = today.getMonth();
  const current = monthSpending(transactions, year, month, today, excluded).total;
  const prevYear = month === 0 ? year - 1 : year;
  const prevMonth = month === 0 ? 11 : month - 1;
  // A "today" after last month ends, so every one of its days counts.
  const prev = monthSpending(transactions, prevYear, prevMonth, new Date(year, month, 1), excluded);
  const upTo = Math.min(today.getDate(), prev.byDay.length);
  let previous = 0;
  for (let i = 0; i < upTo; i++) previous += prev.byDay[i] || 0;
  previous = Math.round(previous * 100) / 100;
  return {
    current,
    previous,
    difference: Math.round((current - previous) * 100) / 100,
    previousMonth: prevMonth,
    previousYear: prevYear,
    hasPrevious: prev.total > 0,
  };
}

const TYPE_GROUPS = {
  cash: "Cash", super: "Super", investment: "Investments", property: "Property", other: "Other assets", debt: "Debts",
};
// Figma 155:1847: Cash, Investments, Super, then Property, Other assets, Debts.
const TYPE_ORDER = ["cash", "investment", "super", "property", "other", "debt"];

/**
 * Groups Home accounts for the Accounts tab. "institution": bank accounts by
 * institution (biggest first), everything else by type. "type": every account
 * by type. Each group carries its accounts and its net total.
 */
export function groupAccounts(accounts, mode = "institution") {
  const groups = new Map();
  for (const a of accounts || []) {
    const byInstitution = mode === "institution" && a.kind === "cash" && a.institution;
    const key = byInstitution ? `inst:${a.institution}` : `type:${a.kind}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key, kind: byInstitution ? "institution" : a.kind,
        name: byInstitution ? a.institution : TYPE_GROUPS[a.kind] || "Other assets",
        accounts: [], total: 0,
      });
    }
    const g = groups.get(key);
    g.accounts.push(a);
    g.total = Math.round((g.total + num(a.balance)) * 100) / 100;
  }
  const rank = (g) => (g.kind === "institution" ? -1 : TYPE_ORDER.indexOf(g.kind));
  return [...groups.values()].sort((x, y) => rank(x) - rank(y) || (x.kind === "institution" ? y.total - x.total : 0));
}

/**
 * "Where it sits": assets split by category and debts by account, each with a
 * whole-number share. Shares are of total assets and of total debts. Cash that
 * is overdrawn overall is money owed, so it is listed with the debts.
 */
export function whereItSits(accounts) {
  const t = filteredTotals(accounts || [], null);
  const positive = [t.cash, t.investments, t.super, t.other].filter((v) => v > 0);
  const assetsTotal = Math.round(positive.reduce((s, v) => s + v, 0) * 100) / 100;
  const share = (v, total) => (total > 0 ? Math.round((v / total) * 100) : 0);
  const assets = [
    { key: "super", label: "Super", value: t.super },
    { key: "investments", label: "Investments", value: t.investments },
    { key: "cash", label: "Cash", value: t.cash },
    { key: "other", label: "Property and other", value: t.other },
  ].filter((a) => a.value > 0).map((a) => ({ ...a, pct: share(a.value, assetsTotal) }));
  const debtRows = (accounts || []).filter((a) => num(a.categories?.debts) > 0)
    .map((a) => ({ key: a.id, label: a.kind === "property" ? `${a.name} loan` : a.name, value: num(a.categories.debts) }))
    .concat(t.cash < 0 ? [{ key: "overdrawn", label: "Overdrawn cash", value: -t.cash }] : [])
    .sort((x, y) => y.value - x.value);
  const debtsTotal = Math.round(debtRows.reduce((s, d) => s + d.value, 0) * 100) / 100;
  return {
    assetsTotal,
    assets,
    debtsTotal,
    debts: debtRows.map((d) => ({ ...d, pct: share(d.value, debtsTotal) })),
  };
}

