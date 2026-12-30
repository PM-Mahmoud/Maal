// Reads the server's error body (when present) into an Error so callers can
// distinguish a failure from a valid empty result. Auth failures get an
// explicit session message unless the server supplied one.
async function readError(r: Response, fallback: string): Promise<Error> {
  let msg = fallback;
  if (r.status === 401 || r.status === 403) msg = "Your session has expired — sign in again.";
  try { const j = await r.json(); if (j?.error) msg = String(j.error); } catch { /* body wasn't JSON */ }
  return new Error(msg);
}

/** The first day (YYYY-MM-DD) of the month `months - 1` before this one. */
export function firstDayOfMonths(months: number): string {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);
  return `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}-01`;
}
/** Every transaction in this month and the `months - 1` before it. */
export async function listTransactions({ months }: { months: number }): Promise<unknown[]> {
  const r = await fetch(`/api/v1/transactions?from=${firstDayOfMonths(months)}`, { credentials: 'include' });
  if (!r.ok) throw await readError(r, "Couldn't load transactions");
  const j = await r.json().catch(() => null);
  return Array.isArray(j) ? j : [];
}
/** Change the date or amount of a transaction the member entered. */
export async function updateOwnTransaction(id: string | number, patch: { amount?: number; post_date?: string }): Promise<void> {
  const r = await fetch(`/api/v1/transactions/${encodeURIComponent(String(id))}`, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  if (!r.ok) throw await readError(r, "Couldn't save that change.");
}
/** Delete transactions the member entered; the server takes 200 at a time. Returns how many went. */
export async function deleteOwnTransactions(ids: Array<string | number>): Promise<number> {
  let deleted = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const r = await fetch('/api/v1/transactions/bulk-delete', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids.slice(i, i + 200) }) });
    if (!r.ok) throw await readError(r, "Couldn't delete those transactions.");
    deleted += Number((await r.json().catch(() => null))?.deleted) || 0;
  }
  return deleted;
}
export async function addTransaction(data?: unknown): Promise<unknown> {
  const r = await fetch('/api/v1/transactions', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  if (!r.ok) throw await readError(r, "Couldn't add the transaction");
  return r.json().catch(() => null);
}
