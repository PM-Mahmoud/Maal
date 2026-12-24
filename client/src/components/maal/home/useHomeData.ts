import { useCallback, useEffect, useState } from "react";
import { handleUnauthenticated, supabase } from "@/integrations/api";
import { fetchProfile } from "@/lib/profile";
import { fetchSnapshots, type Snapshot } from "@/lib/snapshots";
import { listTransactions } from "@/lib/transactions.functions";
import { fetchMaalScore, type MaalScore } from "@/lib/maalScore";
import { homeBudgetSummary, type HomeBudgetSummary } from "../../../../../shared/home-budget.mjs";
import { getBudgets, getSpendingSettings } from "../spending/settings/api";
import { listRecurring } from "../spending/overview/useSpendingData";
import { buildHomeAccounts, type HomeAccount, type TypedAmounts } from "../../../../../shared/home-accounts.mjs";
import { listActiveGoals as listGoals } from "@/components/maal/goals/api";
import { ACCOUNTS_CHANGED_EVENT } from "../accounts/api";

export type HomeGoal = {
  id: string;
  name: string;
  category?: string | null;
  target_amount: number | string;
  current_amount: number | string;
  target_date?: string | null;
  created_at?: string | null;
};

export type Txn = {
  id?: string | number;
  description?: string;
  merchant?: string;
  amount?: number | string;
  post_date?: string;
  category?: string;
  category_label?: string;
  group?: string;
};

export type HomeEstimates = {
  cashRunwayMonths: number | null;
  taxImpact: { fiscalYear: string; total: number | null; standardDeduction?: number };
};

export type HomeData = {
  name: string;
  accounts: HomeAccount[];
  /** Accounts the member left out of net worth (Accounts tab). */
  hiddenAccounts: HomeAccount[];
  goals: HomeGoal[] | null;
  hasAssetOrLiabilityRows: boolean;
  investmentRows: Array<Record<string, any>>;
  snapshots: Snapshot[];
  transactions: Txn[];
  /** Categories the member doesn't count as spending; undefined uses the defaults. */
  excluded: string[] | undefined;
  score: MaalScore | null;
  estimates: HomeEstimates | null;
  budget: HomeBudgetSummary | null;
  /** Sections that failed to load (never silently shown as $0). */
  errors: { goals?: boolean; accounts?: boolean; history?: boolean; transactions?: boolean; score?: boolean; estimates?: boolean; budget?: boolean };
  loading: boolean;
  refreshedAt: Date | null;
};

const TABLES = [
  ["cash", "cash_accounts"],
  ["investments", "investments"],
  ["super", "super_accounts"],
  ["properties", "properties"],
  ["debts", "debts"],
  ["other", "other_assets"],
] as const;

type TableResult = { data: unknown; error: { message: string } | null };

/** Vested equity grants the user chose to show in net worth (Equity, HEL-156). */
async function fetchVisibleEquity(): Promise<Array<Record<string, any>>> {
  try {
    const response = await fetch("/api/v1/equity/net-worth", { credentials: "include" });
    if (!response.ok) return [];
    const body = await response.json() as { accounts?: Array<{ id: string; label: string; value: number }> } | null;
    return Array.isArray(body?.accounts) ? body.accounts : [];
  } catch {
    return [];
  }
}

/** Amounts typed in Financial health that no account holds. Null when they can't be read. */
async function fetchTypedAmounts(): Promise<TypedAmounts | null> {
  try {
    const response = await fetch("/api/v1/wealth-summary", { credentials: "include" });
    if (response.status === 401) handleUnauthenticated();
    if (!response.ok) return null;
    const body = await response.json() as { components?: { typed?: TypedAmounts } } | null;
    return body?.components?.typed ?? null;
  } catch {
    return null;
  }
}

export async function loadAccounts() {
  const [results, equity, typed] = await Promise.all([
    Promise.all(TABLES.map(([, table]) => supabase.from(table).select("*"))) as Promise<TableResult[]>,
    fetchVisibleEquity(),
    fetchTypedAmounts(),
  ]);
  const rows: Record<string, Array<Record<string, any>>> = {};
  let failed = !typed;
  results.forEach((res, i) => {
    if (res.error) failed = true;
    rows[TABLES[i][0]] = Array.isArray(res.data) ? (res.data as Array<Record<string, any>>) : [];
  });
  // Equity rows already carry an "equity:" id, so they never collide with other_assets ids.
  rows.other = [...rows.other, ...equity];
  return {
    accounts: buildHomeAccounts({ ...rows, typed }),
    hiddenAccounts: buildHomeAccounts(rows, { hidden: true }),
    hasAssetOrLiabilityRows: Object.values(rows).some((table) => table.length > 0),
    investmentRows: rows.investments,
    failed,
  };
}

async function fetchHomeEstimates(): Promise<HomeEstimates> {
  const response = await fetch("/api/v1/home-insights", { credentials: "include" });
  if (response.status === 401) handleUnauthenticated();
  if (!response.ok) throw new Error("Estimate request failed.");
  const estimates = await response.json() as HomeEstimates | null;
  if (!estimates?.taxImpact) throw new Error("Estimate response is incomplete.");
  return estimates;
}

/** Everything the Home page reads, from the existing endpoints. */
export function useHomeData() {
  const [data, setData] = useState<HomeData>({
    name: "", accounts: [], hiddenAccounts: [], goals: null, hasAssetOrLiabilityRows: false, investmentRows: [], snapshots: [], transactions: [], excluded: undefined, score: null, estimates: null, budget: null,
    errors: {}, loading: true, refreshedAt: null,
  });

  const load = useCallback(async () => {
    setData((d) => ({ ...d, loading: true }));
    const [userRes, profRes, accRes, snapRes, txnRes, scoreRes, estimateRes, budgetRes, settingsRes, goalsRes, recurringRes] = await Promise.allSettled([
      supabase.auth.getUser(),
      fetchProfile(),
      loadAccounts(),
      fetchSnapshots(3660),
      listTransactions({ months: 12 }),
      fetchMaalScore(),
      fetchHomeEstimates(),
      getBudgets(),
      getSpendingSettings(),
      listGoals(),
      listRecurring(),
    ]);
    const prof = profRes.status === "fulfilled" ? profRes.value : null;
    const email = userRes.status === "fulfilled" ? userRes.value.data?.user?.email : "";
    const acc = accRes.status === "fulfilled" ? accRes.value : null;
    const transactions = txnRes.status === "fulfilled" ? (txnRes.value as Txn[]) : [];
    const hasBudgetData = budgetRes.status === "fulfilled" && Array.isArray(budgetRes.value?.budgets)
      && txnRes.status === "fulfilled" && settingsRes.status === "fulfilled"
      && Array.isArray(settingsRes.value?.excluded_groups);
    const budget = hasBudgetData
      ? homeBudgetSummary({
          transactions, ...budgetRes.value, excluded: settingsRes.value.excluded_groups,
          includeUpcoming: settingsRes.value.include_upcoming,
          recurring: recurringRes.status === "fulfilled" ? recurringRes.value : [],
        })
      : null;
    setData({
      name: prof?.display_name || (email ? email.split("@")[0] : ""),
      accounts: acc?.accounts ?? [],
      hiddenAccounts: acc?.hiddenAccounts ?? [],
      goals: goalsRes.status === "fulfilled" ? (goalsRes.value as HomeGoal[]) : [],
      hasAssetOrLiabilityRows: acc?.hasAssetOrLiabilityRows ?? false,
      investmentRows: acc?.investmentRows ?? [],
      snapshots: snapRes.status === "fulfilled" ? snapRes.value : [],
      transactions,
      excluded: settingsRes.status === "fulfilled" ? settingsRes.value.excluded_groups : undefined,
      budget,
      score: scoreRes.status === "fulfilled" ? scoreRes.value : null,
      estimates: estimateRes.status === "fulfilled" ? estimateRes.value : null,
      errors: {
        goals: goalsRes.status === "rejected",
        accounts: !acc || acc.failed,
        history: snapRes.status === "rejected",
        transactions: txnRes.status === "rejected",
        score: scoreRes.status === "rejected",
        estimates: estimateRes.status === "rejected",
        budget: !hasBudgetData,
      },
      loading: false,
      refreshedAt: new Date(),
    });
  }, []);

  useEffect(() => { void load(); }, [load]);
  // Add account / account settings changed something: reload balances.
  useEffect(() => {
    const onChange = () => { void load(); };
    window.addEventListener(ACCOUNTS_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(ACCOUNTS_CHANGED_EVENT, onChange);
  }, [load]);

  return { ...data, reload: load };
}
