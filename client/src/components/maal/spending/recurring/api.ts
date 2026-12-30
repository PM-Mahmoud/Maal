// Client for the Session 2 – Recurring endpoints (routes/api.js):
//   GET    /api/v1/transactions/recurring   merged manual + detected
//   GET    /api/v1/transactions/bank-payments  scheduled payments and direct debits from the bank
//   POST   /api/v1/recurring-items          add a manual item
//   PATCH  /api/v1/recurring-items/:id      edit a manual item
//   DELETE /api/v1/recurring-items/:id      remove a manual item
//   POST   /api/v1/recurring-items/decisions          dismiss / confirm a detected row
//   DELETE /api/v1/recurring-items/decisions/:key     undo that
//   POST   /api/v1/recurring-items/cancellations      mark as cancelled (HEL-191)
//   DELETE /api/v1/recurring-items/cancellations/:key undo that
import type { CancelledItem, Frequency, RecurringInput, RecurringKind } from "../../../../../../shared/recurring.mjs";

export type { CancelledItem };

/** One row of GET /api/v1/transactions/recurring (detector fields + additive id/source/confirmed). */
export type RecurringItem = {
  id: string;
  kind: RecurringKind;
  merchant: string;
  /** The bank's own words for a detected item; `merchant` leaves out reference numbers. */
  description?: string;
  /** Set when the same words were found in two accounts: the account this one is in. */
  account_reference?: string | null;
  merchant_key?: string | null;
  averageAmount: number;
  cadence: Frequency;
  nextEstimate: string;
  /** Manual items: the date and linked transaction as saved. */
  savedDate?: string;
  transaction_id?: string | null;
  lastDate?: string | null;
  occurrences?: number | null;
  confidence?: number;
  category_group?: string | null;
  source: "manual" | "detected";
  confirmed?: boolean;
  /** Set when the member marked it cancelled but a charge came back after that day. */
  cancelledOn?: string;
  cameBackOn?: string;
};

export type ScheduledPayment = {
  id: string; name: string; account: string | null; amount: number | null; currency: string;
  frequency: string; next_date: string | null; final_date: string | null; skip_next: boolean;
};
export type DirectDebit = { id: string; name: string; account: string | null; amount: number | null; currency: string; last_date: string | null };
/** What the member's connected banks say is set up to leave their accounts. */
export type BankPayments = {
  scheduled: ScheduledPayment[]; direct_debits: DirectDebit[];
  /** Accounts holding less than the scheduled payments due from them in the next 31 days. */
  shortfalls: Array<{ id: string; account: string | null; balance: number; due: number; by: string }>;
};

async function json<T>(r: Response, fallback: string): Promise<T> {
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error((body && body.error) || fallback);
  return body as T;
}

const opts = (method: string, body?: unknown): RequestInit => ({
  method,
  credentials: "include",
  headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export async function listRecurring(): Promise<{ items: RecurringItem[]; cancelled: CancelledItem[]; manualError: boolean }> {
  const r = await fetch("/api/v1/transactions/recurring", { credentials: "include" });
  const j = await json<{ recurring?: RecurringItem[]; cancelled?: CancelledItem[]; manual_error?: boolean }>(r, "Couldn't load your recurring payments.");
  return {
    items: Array.isArray(j?.recurring) ? j.recurring : [],
    cancelled: Array.isArray(j?.cancelled) ? j.cancelled : [],
    manualError: Boolean(j?.manual_error),
  };
}

export async function listBankPayments(): Promise<BankPayments> {
  const r = await fetch("/api/v1/transactions/bank-payments", { credentials: "include" });
  const j = await json<Partial<BankPayments>>(r, "Couldn't load payments from your bank.");
  return {
    scheduled: Array.isArray(j?.scheduled) ? j.scheduled : [],
    direct_debits: Array.isArray(j?.direct_debits) ? j.direct_debits : [],
    shortfalls: Array.isArray(j?.shortfalls) ? j.shortfalls : [],
  };
}

/** "manual:12" → "12" (null for detected rows). */
export function manualRowId(item: Pick<RecurringItem, "id" | "source">): string | null {
  return item.source === "manual" && item.id.startsWith("manual:") ? item.id.slice(7) : null;
}

export async function createRecurringItem(input: RecurringInput) {
  const r = await fetch("/api/v1/recurring-items", opts("POST", input));
  return (await json<{ item: RecurringItem }>(r, "Couldn't save this recurring item.")).item;
}

export async function updateRecurringItem(rowId: string, patch: Partial<RecurringInput>) {
  const r = await fetch(`/api/v1/recurring-items/${encodeURIComponent(rowId)}`, opts("PATCH", patch));
  return (await json<{ item: RecurringItem }>(r, "Couldn't update this recurring item.")).item;
}

export async function deleteRecurringItem(rowId: string) {
  const r = await fetch(`/api/v1/recurring-items/${encodeURIComponent(rowId)}`, opts("DELETE"));
  await json(r, "Couldn't remove this recurring item.");
}

export async function decideDetected(sourceKey: string, status: "dismissed" | "confirmed") {
  const r = await fetch("/api/v1/recurring-items/decisions", opts("POST", { source_key: sourceKey, status }));
  await json(r, "Couldn't save that change.");
}

export async function undoDecision(sourceKey: string) {
  const r = await fetch(`/api/v1/recurring-items/decisions/${encodeURIComponent(sourceKey)}`, opts("DELETE"));
  await json(r, "Couldn't undo that change.");
}

/** Mark a recurring item cancelled from `cancelledOn` (the member's local day). */
export async function markCancelled(key: string, item: Pick<RecurringItem, "merchant" | "averageAmount" | "kind" | "cadence">, cancelledOn: string) {
  const r = await fetch("/api/v1/recurring-items/cancellations", opts("POST", {
    key, name: item.merchant, amount: item.averageAmount, kind: item.kind, cadence: item.cadence, cancelled_on: cancelledOn,
  }));
  await json(r, "Couldn't save that change.");
}

export async function undoCancelled(key: string) {
  const r = await fetch(`/api/v1/recurring-items/cancellations/${encodeURIComponent(key)}`, opts("DELETE"));
  await json(r, "Couldn't undo that change.");
}
