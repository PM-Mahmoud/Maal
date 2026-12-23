/**
 * Accounts page (Figma page 22) — shared pure helpers.
 *
 * - account URL params: "cash:12" <-> "cash-12" and the table behind each kind
 * - labels: account type, owner, the "CommBank · Transaction · Alex" line
 * - the key a transaction carries for its account ("Include in spending")
 * - the balance change shown under the big figure
 *
 * Covered by test/account-detail.test.js. ESM so Vite bundles it; the CommonJS
 * tests load it with import(). BIGINT columns arrive as strings: num() first.
 */
import { debtKind } from "./debt-kind.mjs";
import { seriesChange, sliceSeries } from "./home-accounts.mjs";

export const KIND_TABLES = {
  cash: "cash_accounts",
  investment: "investments",
  super: "super_accounts",
  property: "properties",
  debt: "debts",
  other: "other_assets",
};

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** "cash:12" -> "cash-12" (URL-safe). */
export function accountParam(id) {
  return String(id || "").replace(":", "-");
}

/** "cash-12" -> { kind, table, rowId, id } or null. */
export function parseAccountParam(param) {
  const m = /^(cash|investment|super|property|debt|other)-(\d{1,18})$/.exec(String(param || ""));
  if (!m) return null;
  return { kind: m[1], table: KIND_TABLES[m[1]], rowId: m[2], id: `${m[1]}:${m[2]}` };
}

const SUBTYPE = {
  transaction: "Transaction", savings: "Savings", offset: "Offset", term_deposit: "Term deposit", cash: "Cash",
  etf: "ETF", stock: "Shares", share: "Shares", shares: "Shares", crypto: "Crypto", managed_fund: "Managed fund",
  hecs: "Study loan", help: "Study loan", credit_card: "Credit card", personal: "Personal loan", personal_loan: "Personal loan",
  car: "Car loan", car_loan: "Car loan", mortgage: "Home loan", vehicle: "Vehicle", collectible: "Valuables",
  metal: "Precious metals", insurance: "Insurance", private_investment: "Private investment",
  ppor: "Home", residential: "Home", investment: "Investment property", commercial: "Commercial property",
};
const KIND_LABEL = {
  cash: "Bank account", super: "Super fund", investment: "Investment", property: "Property", other: "Other asset", debt: "Debt",
};

/** "Transaction", "Savings", "Study loan" … */
export function accountTypeLabel(account) {
  if (!account) return "Account";
  if (account.kind === "super") return "Super fund";
  // A HECS-HELP loan saved as "Other" is still known by its name.
  if (account.kind === "debt" && debtKind({ kind: account.subtype, label: account.name }) === "hecs") return SUBTYPE.hecs;
  return (account.subtype && SUBTYPE[account.subtype]) || KIND_LABEL[account.kind] || "Account";
}

/** "Alex", "Sam" or "Shared"; null when no owner is set. */
export function ownerLabel(owner, { me = "You", partner = "Partner" } = {}) {
  if (owner === "me") return me;
  if (owner === "partner") return partner;
  if (owner === "shared") return "Shared";
  return null;
}

/** "CommBank · Transaction · Alex" (blank parts dropped, no repeats). */
export function accountSubtitle(account, names) {
  const parts = [];
  if (account?.institution && account.institution !== account.name) parts.push(account.institution);
  parts.push(accountTypeLabel(account));
  const owner = ownerLabel(account?.owner, names);
  if (owner) parts.push(owner);
  return [...new Set(parts)].join(" · ");
}

/** Entered by the member (no bank feed behind it). */
export function isManual(account) {
  return !account?.source || account.source === "manual";
}

const PROVIDER_REF = /^(?!(?:cash|investment|debt|super|property|other|manual):)[a-z][a-z0-9_-]*:[A-Za-z0-9_-]+$/;

/**
 * The key a transaction carries for this account (db/transactions.js), or
 * null when the account cannot have transactions (manual non-cash rows).
 */
export function spendingKey(account) {
  if (!account) return null;
  if (account.accountReference && PROVIDER_REF.test(account.accountReference)) return account.accountReference;
  if (account.kind === "cash") return account.id;
  return null;
}

/**
 * Change over a range for the balance card. The last point is pinned to the
 * live balance so the headline and the change agree. Debts are shown as
 * positive amounts owed, so a falling balance is good news.
 */
export function balanceChange(series, range, liveBalance, now = new Date()) {
  const visible = sliceSeries(series || [], range, now).map((p) => ({ date: p.date, value: num(p.value) }));
  if (visible.length) visible[visible.length - 1] = { ...visible[visible.length - 1], value: num(liveBalance) };
  return { points: visible, ...seriesChange(visible) };
}

// ---- HEL-313: Mark as closed (closures come from GET /api/v1/account-closures) ----

/** The Home id ("cash:7") of a closure row ({ table, id, closed_on }), or null. */
export function closureAccountId(closure) {
  if (!closure || typeof closure !== "object") return null;
  const kind = Object.keys(KIND_TABLES).find((k) => KIND_TABLES[k] === closure.table);
  if (!kind || !/^\d{1,18}$/.test(String(closure.id ?? ""))) return null;
  return `${kind}:${closure.id}`;
}

/** The closure for one Home account (matched by table and row id), or null. */
export function closureFor(account, closures) {
  if (!account || !Array.isArray(closures)) return null;
  return closures.find((c) => closureAccountId(c) === account.id) || null;
}

/**
 * Split the accounts left out of net worth into closed ones (with their close
 * date, newest first) and ones the member only hid. Closed accounts are always
 * out of net worth, so only the hidden list needs checking.
 */
export function splitClosedAccounts(hiddenAccounts, closures) {
  const closed = [];
  const hidden = [];
  for (const a of Array.isArray(hiddenAccounts) ? hiddenAccounts : []) {
    const c = closureFor(a, closures);
    if (c) closed.push({ account: a, closedOn: String(c.closed_on || "").slice(0, 10) });
    else hidden.push(a);
  }
  closed.sort((x, y) => (x.closedOn < y.closedOn ? 1 : x.closedOn > y.closedOn ? -1 : 0));
  return { closed, hidden };
}

/** "2026-12-18" -> "18 Dec 2026" (no timezone shift: the date is a calendar date). */
export function closedOnLabel(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const month = months[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : "";
}
