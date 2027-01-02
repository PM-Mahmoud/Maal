// The member's spending for a page to draw: totals the database has added up,
// or the transactions themselves where a page lists them.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { totalRows } from "../../../shared/spending-totals.mjs";
import { readRows } from "../../../shared/transaction-rows.mjs";
import { isoDay } from "../../../shared/spending-overview.mjs";
import { effectiveTransactions } from "../../../shared/transaction-splits.mjs";
import { firstDayOfMonths } from "./transactions.functions";
import type { SpendTxn } from "@/components/maal/spending/overview/useSpendingData";

/** What is listed: a range of days, one category of it, or its newest few. */
export type RowsQuery = { from: string; to: string; category?: string; latest?: number; allAccounts?: boolean };

async function read(url: string, fallback: string, signal?: AbortSignal) {
  const r = await fetch(url, { credentials: "include", signal });
  const body = await r.json().catch(() => null);
  if (r.ok && body) return body;
  throw new Error(r.status === 401 ? "Your session has expired — sign in again." : body?.error || fallback);
}

export type SpendingTotals = {
  /** Rows for shared/spending-overview.mjs and its neighbours: a category's total on one day or in one month, not a transaction. */
  rows: SpendTxn[];
  /** The member has transactions, hidden ones counted too. */
  any: boolean;
  /** The day of the newest transaction. */
  last: string | null;
};

/** This month and the `months - 1` before it, added up by month; by day for the newest `daily` months. */
export async function getSpendingTotals({ months, daily }: { months: number; daily?: number }): Promise<SpendingTotals> {
  const q = new URLSearchParams({ from: firstDayOfMonths(months), ...(daily && { daily: firstDayOfMonths(daily) }) });
  const body = await read(`/api/v1/spending/totals?${q}`, "Couldn't load your spending");
  return { rows: totalRows(body) as SpendTxn[], any: body.any, last: body.last };
}

/** Transactions, newest first. */
export async function getTransactionRows({ from, to, category, latest, allAccounts }: RowsQuery, signal?: AbortSignal): Promise<{ rows: SpendTxn[]; truncated: boolean; firstDay: string | null }> {
  const q = new URLSearchParams({ from, to, ...(category && { category }), ...(latest && { latest: String(latest) }), ...(allAccounts && { scope: "all" }) });
  return readRows(await read(`/api/v1/transactions/rows?${q}`, "Couldn't load transactions", signal)) as { rows: SpendTxn[]; truncated: boolean; firstDay: string | null };
}

/** The first and last day of a "YYYY-MM" month. */
export function monthDays(key: string): { from: string; to: string } {
  const [year, month] = key.split("-").map(Number);
  return { from: `${key}-01`, to: isoDay(new Date(year, month, 0)) };
}

const NO_ROWS: SpendTxn[] = [];
const EDITED = "maal:transactions-edited";
/** Transactions were edited: whatever lists some fetches them again. */
export const transactionsEdited = () => window.dispatchEvent(new Event(EDITED));

/**
 * Transactions a page needs for what is open on it; null asks for nothing.
 * After an edit they are fetched again with the old ones still on screen.
 */
export function useTransactionRows(query: RowsQuery | null) {
  const key = query && JSON.stringify(query);
  const [state, setState] = useState<{ key: string | null; rows: SpendTxn[]; error: boolean }>({ key: null, rows: [], error: false });
  const wanted = useRef(key);
  wanted.current = key;

  const load = useCallback(async (k: string, signal?: AbortSignal) => {
    const answer = await getTransactionRows(JSON.parse(k), signal)
      .then(({ rows }) => ({ key: k, rows, error: false }))
      .catch(() => ({ key: k, rows: [] as SpendTxn[], error: true }));
    if (!signal?.aborted && wanted.current === k) setState(answer);
  }, []);
  useEffect(() => {
    if (!key) return;
    const ac = new AbortController();
    void load(key, ac.signal);
    return () => ac.abort();
  }, [key, load]);

  useEffect(() => {
    const again = () => { if (wanted.current) void load(wanted.current); };
    window.addEventListener(EDITED, again);
    return () => window.removeEventListener(EDITED, again);
  }, [load]);
  const current = state.key === key;
  return { rows: current ? state.rows : NO_ROWS, loading: key !== null && !current, error: current && state.error };
}

/** The same without hidden transactions, and with split ones as their parts: what the totals count. */
export function useCountedRows(query: RowsQuery | null) {
  const answer = useTransactionRows(query);
  const rows = useMemo(() => effectiveTransactions(answer.rows) as SpendTxn[], [answer.rows]);
  return { ...answer, rows };
}
