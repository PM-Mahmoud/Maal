import { useCallback, useEffect, useState } from "react";
import { firstDayOfMonths } from "@/lib/transactions.functions";
import { getSpendingTotals, getTransactionRows, transactionsEdited } from "@/lib/spending-data";
import { isoDay } from "../../../../../../shared/spending-overview.mjs";
import { getBudgets, getSpendingSettings, type Budget, type SpendingSettings } from "../settings/api";

export type SpendTxn = {
  id?: string | number;
  /** On one part of a split transaction: the transaction it belongs to. */
  split_of?: string | number;
  description?: string;
  merchant?: string;
  amount?: number | string;
  post_date?: string;
  category?: string;
  category_group?: string;
  relationship_type?: string;
  institution?: string;
};

/** A row from GET /api/v1/transactions/recurring (services/transaction-rules.js). */
export type Recurring = {
  kind: "income" | "subscription" | "bill";
  merchant: string;
  averageAmount: number;
  cadence: "weekly" | "fortnightly" | "monthly" | "yearly";
  nextEstimate: string;
  lastDate?: string;
};

export async function listRecurring(): Promise<Recurring[]> {
  const r = await fetch("/api/v1/transactions/recurring", { credentials: "include" });
  if (!r.ok) throw new Error("Couldn't load recurring payments");
  const j = await r.json().catch(() => null);
  return Array.isArray(j?.recurring) ? j.recurring : [];
}

export type SpendingData = {
  /** Spending added up by category and day (@/lib/spending-data). */
  totals: SpendTxn[];
  /** The newest transactions themselves, hidden ones too. */
  latest: SpendTxn[];
  any: boolean;
  settings: SpendingSettings | null;
  budgets: Budget[];
  recurring: Recurring[];
  loading: boolean;
  /** Sections that failed to load (never silently shown as $0). */
  errors: { transactions?: boolean; latest?: boolean; settings?: boolean; budgets?: boolean; recurring?: boolean };
};

const MONTHS = 12;
/** The chart can compare with three months ago, and a usual month is drawn by day. */
const DAILY_MONTHS = 4;
/** More than are listed: Income looks among them for today's. */
const LATEST = 20;

/** Everything the Spending overview reads. */
export function useSpendingData() {
  const [data, setData] = useState<SpendingData>({
    totals: [], latest: [], any: false, settings: null, budgets: [], recurring: [], loading: true, errors: {},
  });

  const load = useCallback(async () => {
    const [txn, newest, set, bud, rec] = await Promise.allSettled([
      getSpendingTotals({ months: MONTHS, daily: DAILY_MONTHS }),
      getTransactionRows({ from: firstDayOfMonths(MONTHS), to: isoDay(new Date()), latest: LATEST }), getSpendingSettings(), getBudgets(), listRecurring(),
    ]);
    setData({
      totals: txn.status === "fulfilled" ? txn.value.rows : [],
      latest: newest.status === "fulfilled" ? newest.value.rows : [],
      any: txn.status === "fulfilled" && txn.value.any,
      settings: set.status === "fulfilled" ? set.value : null,
      budgets: bud.status === "fulfilled" ? bud.value.budgets : [],
      recurring: rec.status === "fulfilled" ? rec.value : [],
      loading: false,
      errors: {
        transactions: txn.status === "rejected",
        latest: newest.status === "rejected",
        settings: set.status === "rejected",
        budgets: bud.status === "rejected",
        recurring: rec.status === "rejected",
      },
    });
  }, []);

  useEffect(() => { void load(); }, [load]);
  const reload = useCallback(() => { transactionsEdited(); return load(); }, [load]);
  return { ...data, reload };
}
