import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/api";
import { getCategoryGroups, type CategoryGroup } from "@/lib/transactions-depth.functions";
import { accountEnding, accountNames } from "../../../../../../shared/transactions-list.mjs";
import { getReportTransactions } from "../reports/api";

/**
 * A row from GET /api/v1/reports/transactions (only the user's own rows; the
 * server filters by user_id). Same row fields as GET /api/v1/transactions.
 */
export type Txn = {
  id: string | number;
  description?: string;
  merchant?: string;
  amount?: number | string;
  post_date?: string;
  status?: string | null;
  account_reference?: string | null;
  category_group?: string | null;
  category?: string | null;
  category_source?: "manual" | "rule" | "auto" | "learned" | string | null;
  category_confidence?: number | string | null;
  relationship_type?: string | null;
  /** The member entered or imported it, so they may edit and delete it. */
  own_entry?: boolean;
  /** From an account with "Include in spending" off. */
  account_excluded?: boolean;
  // Optional flags from the Transaction detail part (read defensively).
  hidden?: boolean;
  reviewed?: boolean;
  reviewed_at?: string | null;
  merchant_name?: string | null;
  description_override?: string | null;
  tags?: Array<{ id: string | number; name: string; color?: string }>;
};

/** What the Account column shows for an account_reference. */
export type AccountInfo = { key: string; label: string; institution: string | null; fullName?: string; cashAccountId?: string };

export type TransactionsData = {
  rows: Txn[];
  /** The server stopped at its 20,000-row cap for this range. */
  truncated: boolean;
  accounts: Map<string, AccountInfo>;
  groups: CategoryGroup[];
  loading: boolean;
  /** A failed request is an error, never an empty list. */
  error: string | null;
};

/** Name an account from the user's accounts; unknown refs fall back to "Account ••1234". */
export function describeAccount(key: string, known: Map<string, AccountInfo>): AccountInfo {
  if (key === "manual") return { key, label: "Manual entry", institution: null };
  return known.get(key) || { key, label: `Account ••${accountEnding(key)}`, institution: null };
}

async function loadAccountNames(): Promise<Map<string, AccountInfo>> {
  // Names are cosmetic: without them the column falls back to the reference.
  const rows = async (table: "cash_accounts" | "debts") => {
    try {
      const res = (await supabase.from(table).select("*")) as { data: unknown };
      return Array.isArray(res.data) ? (res.data as Array<Record<string, any>>) : [];
    } catch { return []; }
  };
  const [cash, debts] = await Promise.all([rows("cash_accounts"), rows("debts")]);
  return accountNames(cash, debts);
}

/**
 * Transactions for one date range (at most 3 years; see fetchRange in
 * shared/transactions-list.mjs) plus account names and the category taxonomy.
 * Changing the range refetches; reload() refetches the current range (after an
 * add, a category change or a detail edit). A response for an older request
 * never overwrites a newer one.
 */
export function useTransactionsData(from: string, to: string) {
  const [data, setData] = useState<TransactionsData>({
    rows: [], truncated: false, accounts: new Map(), groups: [], loading: true, error: null,
  });
  const range = useRef({ from, to });
  range.current = { from, to };
  const seq = useRef(0);
  const inflight = useRef<AbortController | null>(null);

  const loadRows = useCallback(async () => {
    const id = ++seq.current;
    inflight.current?.abort();
    const ac = new AbortController();
    inflight.current = ac;
    const { from: f, to: t } = range.current;
    try {
      const res = await getReportTransactions(f, t, ac.signal, true);
      if (id !== seq.current) return;
      setData((d) => ({ ...d, rows: res.transactions as Txn[], truncated: res.truncated, loading: false, error: null }));
    } catch (err: any) {
      if (id !== seq.current || err?.name === "AbortError") return;
      setData((d) => ({ ...d, loading: false, error: err?.message || "Couldn’t load your transactions." }));
    }
  }, []);

  // Account names and the taxonomy don't depend on the range, so load them once.
  useEffect(() => {
    void Promise.allSettled([loadAccountNames(), getCategoryGroups()]).then(([acc, grp]) => {
      setData((d) => ({
        ...d,
        accounts: acc.status === "fulfilled" ? acc.value : d.accounts,
        groups: grp.status === "fulfilled" ? grp.value : d.groups,
      }));
    });
  }, []);

  useEffect(() => { void loadRows(); }, [loadRows, from, to]);
  useEffect(() => () => inflight.current?.abort(), []);

  return { ...data, reload: loadRows };
}
