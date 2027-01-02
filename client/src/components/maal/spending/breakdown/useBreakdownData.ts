import { useCallback, useEffect, useState } from "react";
import { getSpendingTotals, transactionsEdited } from "@/lib/spending-data";
import { getBudgets, getSpendingSettings, type Budget, type SpendingSettings } from "../settings/api";
import type { SpendTxn } from "../overview/useSpendingData";
import { getSpendingCategories, type CategoryGroupDef, type CustomCategory } from "./api";

export type BreakdownData = {
  /** Spending added up by category and month (@/lib/spending-data), for the maths in shared/. */
  totals: SpendTxn[];
  any: boolean;
  /** The day of the newest transaction. */
  lastDay: string | null;
  settings: SpendingSettings | null;
  budgets: Budget[];
  custom: CustomCategory[];
  groups: CategoryGroupDef[];
  loading: boolean;
  /** Sections that failed (never shown as $0). */
  errors: { transactions?: boolean; budgets?: boolean; categories?: boolean };
};

/** How far back these pages go, this month included. */
export const MONTHS = 36;

/** Everything Breakdown & budget reads. `reload(part)` refreshes one part after an edit. */
export function useBreakdownData() {
  const [data, setData] = useState<BreakdownData>({
    totals: [], any: false, lastDay: null, settings: null, budgets: [], custom: [], groups: [], loading: true, errors: {},
  });

  const load = useCallback(async () => {
    const [txn, set, bud, cat] = await Promise.allSettled([
      getSpendingTotals({ months: MONTHS }), getSpendingSettings(), getBudgets(), getSpendingCategories(),
    ]);
    setData({
      totals: txn.status === "fulfilled" ? txn.value.rows : [],
      any: txn.status === "fulfilled" && txn.value.any,
      lastDay: txn.status === "fulfilled" ? txn.value.last : null,
      settings: set.status === "fulfilled" ? set.value : null,
      budgets: bud.status === "fulfilled" ? bud.value.budgets : [],
      custom: cat.status === "fulfilled" ? cat.value.categories : [],
      groups: cat.status === "fulfilled" ? cat.value.groups : [],
      loading: false,
      errors: {
        transactions: txn.status === "rejected",
        budgets: bud.status === "rejected",
        categories: cat.status === "rejected",
      },
    });
  }, []);

  const reloadBudgets = useCallback(async () => {
    try {
      const b = await getBudgets();
      setData((d) => ({ ...d, budgets: b.budgets, errors: { ...d.errors, budgets: false } }));
    } catch {
      setData((d) => ({ ...d, errors: { ...d.errors, budgets: true } }));
    }
  }, []);

  const reloadCategories = useCallback(async () => {
    try {
      const c = await getSpendingCategories();
      setData((d) => ({ ...d, custom: c.categories, groups: c.groups, errors: { ...d.errors, categories: false } }));
    } catch {
      setData((d) => ({ ...d, errors: { ...d.errors, categories: true } }));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  const reload = useCallback(() => { transactionsEdited(); return load(); }, [load]);
  return { ...data, reload, reloadBudgets, reloadCategories };
}
