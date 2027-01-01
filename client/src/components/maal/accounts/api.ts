// Accounts page (Figma page 22) + Add account flow: typed calls.
//   POST/PATCH/DELETE /api/v1/<table>        manual accounts (user-scoped server-side)
//   PATCH /api/v1/account-preferences/...     rename / show in net worth (any row)
//   GET/PUT /api/v1/account-spending          include in spending
//   GET /api/v1/transactions?account=<key>    one account's transactions
//   GET/POST /api/v1/account-closures         Mark as closed / Reopen (HEL-193)
import { supabase, handleUnauthenticated } from "@/integrations/api";
import { manualEntry } from "../../../../../shared/manual-account.mjs";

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

export type DebtType = "credit_card" | "hecs" | "mortgage" | "personal" | "car" | "other";
export const DEBT_TYPES: { value: DebtType; label: string }[] = [
  { value: "credit_card", label: "Credit card" }, { value: "hecs", label: "Study loan (HECS-HELP)" }, { value: "mortgage", label: "Home loan" },
  { value: "personal", label: "Personal loan" }, { value: "car", label: "Car loan" }, { value: "other", label: "Other" },
];

export interface ManualInput {
  kind: ManualKind;
  name: string;
  amount: string;
  startDate: string;
  includeInNetWorth: boolean;
  accountType?: BankAccountType;
  propertyType?: PropertyType;
  address?: string;
  homeLoan?: string;
  debtType?: DebtType;
  owner?: Owner;
  detail?: AccountDetail;
  institution?: string;
}

async function readError(r: Response, fallback: string) {
  if (r.status === 401) handleUnauthenticated();
  try { const j = await r.json(); if (j?.error) return new Error(String(j.error)); } catch { /* not JSON */ }
  return new Error(fallback);
}

/** Saves an account typed in by hand and returns its name. Throws the sentence to show when it can't. */
export async function saveManual(input: ManualInput, amountLabel?: string): Promise<string> {
  const entry = manualEntry(input, amountLabel);
  if (entry.error !== undefined) throw new Error(entry.error);
  const { table, body } = entry;
  const r = await fetch(`/api/v1/${table}`, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw await readError(r, "We couldn’t save that. Please try again.");
  return String(body.label ?? body.name);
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
export function openAddAccount(start: "add" | "manual" | "brokers" = "add") {
  window.dispatchEvent(new CustomEvent(OPEN_ADD_ACCOUNT_EVENT, { detail: { start } }));
}
