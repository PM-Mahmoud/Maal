// Accounts page (Figma page 22) + Add account flow: typed calls.
//   POST/PATCH/DELETE /api/v1/<table>        manual accounts (user-scoped server-side)
//   PATCH /api/v1/account-preferences/...     rename / show in net worth (any row)
//   GET/PUT /api/v1/account-spending          include in spending
//   GET /api/v1/transactions?account=<key>    one account's transactions
//   GET/POST /api/v1/account-closures         Mark as closed / Reopen (HEL-193)
import { supabase, handleUnauthenticated } from "@/integrations/api";

export type ManualKind =
  | "bank" | "property" | "super" | "shares" | "crypto" | "vehicle" | "insurance" | "valuables" | "cash" | "debt" | "other";
export type BankAccountType = "transaction" | "savings" | "credit_card" | "offset";
export type Owner = "me" | "partner" | "shared";
export type AccountDetail = "" | "everyday" | "online_saver" | "bonus_saver" | "high_interest" | "term_deposit" | "offset";

export const BANK_TYPES: { value: BankAccountType; label: string }[] = [
  { value: "transaction", label: "Transaction" },
  { value: "savings", label: "Savings" },
  { value: "credit_card", label: "Credit card" },
  { value: "offset", label: "Offset" },
];

export const ACCOUNT_DETAILS: { value: AccountDetail; label: string }[] = [
  { value: "", label: "None" },
  { value: "everyday", label: "Everyday" },
  { value: "online_saver", label: "Online saver" },
  { value: "bonus_saver", label: "Bonus saver" },
  { value: "high_interest", label: "High interest" },
  { value: "term_deposit", label: "Term deposit" },
];

export type PropertyType = "ppor" | "investment";
export const PROPERTY_TYPES: { value: PropertyType; label: string }[] = [
  { value: "ppor", label: "Home" }, { value: "investment", label: "Investment property" },
];

export interface ManualInput {
  kind: ManualKind;
  name: string;
  amount: string;
  startDate: string;
  includeInNetWorth: boolean;
  accountType?: BankAccountType;
  propertyType?: PropertyType;
  owner?: Owner;
  detail?: AccountDetail;
  institution?: string;
}

/** Whole dollars (the asset tables store BIGINT dollars). Strips $ and commas. */
export function parseDollars(raw: string): number {
  const n = Number(String(raw).replace(/[$A,\s]/g, ""));
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.abs(n));
}

/** The table and row a manual entry becomes. Pure: tested via the flow. */
export function manualPayload(input: ManualInput): { table: string; body: Record<string, unknown> } {
  const label = input.name.trim().slice(0, 120);
  const amount = parseDollars(input.amount);
  const base = { start_date: input.startDate || null, include_in_net_worth: input.includeInNetWorth };
  const institution = input.institution?.trim() || null;
  switch (input.kind) {
    case "bank":
      return input.accountType === "credit_card"
        ? { table: "debts", body: { ...base, label: label || "Credit card", kind: "credit_card", balance: amount, owner: input.owner || null, institution, source: "manual" } }
        : { table: "cash_accounts", body: {
            ...base, label: label || "Bank account", account_type: input.accountType || "transaction", balance: amount,
            owner: input.owner || null, account_detail: input.detail || null, institution, source: "manual",
          } };
    case "cash":
      return { table: "cash_accounts", body: { ...base, label: label || "Cash", account_type: "cash", balance: amount, source: "manual" } };
    case "super":
      return { table: "super_accounts", body: { ...base, label: label || "Super fund", fund_name: label || null, balance: amount, source: "manual" } };
    case "property":
      return { table: "properties", body: { ...base, label: label || "Property", property_type: input.propertyType || "ppor", value: amount, source: "manual" } };
    case "shares":
      return { table: "investments", body: { ...base, name: label || "Shares and ETFs", kind: "etf", value: amount, cost_basis: amount, source: "manual" } };
    case "crypto":
      return { table: "investments", body: { ...base, name: label || "Crypto", kind: "crypto", value: amount, cost_basis: amount, source: "manual" } };
    case "debt":
      return { table: "debts", body: { ...base, label: label || "Debt", kind: "other", balance: amount, source: "manual" } };
    case "vehicle":
      return { table: "other_assets", body: { ...base, label: label || "Vehicle", kind: "vehicle", value: amount } };
    case "insurance":
      return { table: "other_assets", body: { ...base, label: label || "Insurance", kind: "insurance", value: amount } };
    case "valuables":
      return { table: "other_assets", body: { ...base, label: label || "Valuables", kind: "collectible", value: amount } };
    case "other":
      return { table: "other_assets", body: { ...base, label: label || "Asset", kind: "other", value: amount } };
  }
}

async function readError(r: Response, fallback: string) {
  if (r.status === 401) handleUnauthenticated();
  try { const j = await r.json(); if (j?.error) return new Error(String(j.error)); } catch { /* not JSON */ }
  return new Error(fallback);
}

export async function saveManual(input: ManualInput) {
  const { table, body } = manualPayload(input);
  const r = await fetch(`/api/v1/${table}`, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw await readError(r, "We couldn’t save that. Please try again.");
  return r.json().catch(() => ({}));
}

export type AccountRow = Record<string, any>;

export async function getAccountRow(table: string, rowId: string): Promise<AccountRow | null> {
  const { data, error } = await supabase.from(table).select("*").eq("id", rowId).single();
  if (error) throw new Error(error.message || "We couldn’t load this account.");
  return (data as AccountRow) ?? null;
}

export async function updateAccountRow(table: string, rowId: string, patch: Record<string, unknown>): Promise<AccountRow | null> {
  const { data, error } = await supabase.from(table).update(patch).eq("id", rowId).single();
  if (error) throw new Error(error.message || "We couldn’t save that.");
  return (data as AccountRow) ?? null;
}

export async function deleteAccountRow(table: string, rowId: string) {
  const { error } = await supabase.from(table).delete().eq("id", rowId);
  if (error) throw new Error(error.message || "We couldn’t delete this account.");
}

export async function setPreference(table: string, rowId: string, body: { display_name?: string; include_in_net_worth?: boolean }) {
  const r = await fetch(`/api/v1/account-preferences/${table}/${rowId}`, {
    method: "PATCH", credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw await readError(r, "We couldn’t update this account.");
  return r.json() as Promise<AccountRow>;
}

export async function getSpendingExclusions(): Promise<string[]> {
  const r = await fetch("/api/v1/account-spending", { credentials: "include" });
  if (!r.ok) throw await readError(r, "We couldn’t load this setting.");
  const j = await r.json();
  return Array.isArray(j?.excluded) ? j.excluded : [];
}

export async function setSpendingInclusion(accountKey: string, include: boolean): Promise<string[]> {
  const r = await fetch("/api/v1/account-spending", {
    method: "PUT", credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account_key: accountKey, include }),
  });
  if (!r.ok) throw await readError(r, "We couldn’t update this account.");
  const j = await r.json();
  return Array.isArray(j?.excluded) ? j.excluded : [];
}

export type AccountClosure = { account_key: string; table: string; id: string; closed_on: string };

export async function getClosures(): Promise<AccountClosure[]> {
  const r = await fetch("/api/v1/account-closures", { credentials: "include" });
  if (!r.ok) throw await readError(r, "We couldn’t load your closed accounts.");
  const j = await r.json();
  return Array.isArray(j?.closed) ? j.closed : [];
}

export async function closeAccount(table: string, rowId: string): Promise<AccountClosure> {
  const r = await fetch(`/api/v1/account-closures/${table}/${rowId}/close`, { method: "POST", credentials: "include" });
  if (!r.ok) throw await readError(r, "We couldn’t close this account.");
  const j = await r.json();
  return j.closure as AccountClosure;
}

export async function reopenAccount(table: string, rowId: string): Promise<{ include_in_net_worth: boolean }> {
  const r = await fetch(`/api/v1/account-closures/${table}/${rowId}/reopen`, { method: "POST", credentials: "include" });
  if (!r.ok) throw await readError(r, "We couldn’t reopen this account.");
  const j = await r.json();
  return { include_in_net_worth: j?.include_in_net_worth !== false };
}

export type AccountTxn = {
  id: string | number; description?: string; merchant_name?: string | null; amount: number | string; post_date?: string;
  category_group?: string | null; category?: string | null;
};

export async function getAccountTransactions(accountKey: string): Promise<AccountTxn[]> {
  const r = await fetch(`/api/v1/transactions?account=${encodeURIComponent(accountKey)}`, { credentials: "include" });
  if (!r.ok) throw await readError(r, "We couldn’t load transactions.");
  const j = await r.json();
  return Array.isArray(j) ? j : [];
}

export type SeriesPoint = { date: string; value: number };

export async function getAccountHistory(historyKey: string): Promise<SeriesPoint[]> {
  const r = await fetch("/api/v1/snapshots/accounts", {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account_keys: [historyKey] }),
  });
  if (!r.ok) throw await readError(r, "Account history is unavailable.");
  const j = await r.json();
  return Array.isArray(j) ? j : [];
}

// ---- Add account dialog: open from anywhere ----
export const OPEN_ADD_ACCOUNT_EVENT = "maal:open-add-account";
export const ACCOUNTS_CHANGED_EVENT = "maal:accounts-changed";
export function openAddAccount(start: "add" | "manual" = "add") {
  window.dispatchEvent(new CustomEvent(OPEN_ADD_ACCOUNT_EVENT, { detail: { start } }));
}
