import { useCallback, useEffect, useState } from "react";
import { handleUnauthenticated, supabase } from "@/integrations/api";
import type { Snapshot } from "@/lib/snapshots";
import { toMaalScore, type MaalScore } from "@/lib/maalScore";
import type { HomeBudgetSummary } from "../../../../../shared/home-budget.mjs";
import type { HomeSpending as SpendingFigures } from "../../../../../shared/home-spending.mjs";
import { unpackHistory, type PackedHistory } from "../../../../../shared/net-worth-history.mjs";
import { isoDay } from "../../../../../shared/spending-overview.mjs";
import { buildHomeAccounts, type HomeAccount, type TypedAmounts } from "../../../../../shared/home-accounts.mjs";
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

/** The member's spending, and whether there is anything to add up. */
export type HomeSpending = SpendingFigures & { any: boolean };

export type HomeEstimates = {
  cashRunwayMonths: number | null;
  taxImpact: { fiscalYear: string; total: number | null; standardDeduction?: number };
};

export type HomeFamily = {
  household: { id: string; others: (string | null)[] } | null;
  invite: { id: string; from: string | null } | null;
};

export type HomeData = {
  name: string;
  accounts: HomeAccount[];
  /** Accounts the member left out of net worth (Accounts tab). */
  hiddenAccounts: HomeAccount[];
  /** The newest three. */
  goals: HomeGoal[] | null;
  goalCount: number;
  hasAssetOrLiabilityRows: boolean;
  investmentRows: Array<Record<string, any>>;
  snapshots: Snapshot[];
  spending: HomeSpending | null;
  score: MaalScore | null;
  estimates: HomeEstimates | null;
  budget: HomeBudgetSummary | null;
  /** Who they share with, or an invite waiting for them (HEL-406). */
  family: HomeFamily | null;
  /** Sections that failed to load (never silently shown as $0). */
  errors: { goals?: boolean; accounts?: boolean; history?: boolean; spending?: boolean; score?: boolean; estimates?: boolean; budget?: boolean };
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

type Row = Record<string, any>;
type Rows = Record<string, Row[]>;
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

/** The account rows alone, for pages that don't load Home. */
export async function loadAccounts() {
  const [results, equity, typed] = await Promise.all([
    Promise.all(TABLES.map(([, table]) => supabase.from(table).select("*"))) as Promise<TableResult[]>,
    fetchVisibleEquity(),
    fetchTypedAmounts(),
  ]);
  const rows: Rows = {};
  let failed = !typed;
  results.forEach((res, i) => {
    if (res.error) failed = true;
    rows[TABLES[i][0]] = Array.isArray(res.data) ? (res.data as Row[]) : [];
  });
  // Equity rows already carry an "equity:" id, so they never collide with other_assets ids.
  rows.other = [...rows.other, ...equity];
  return { ...toHomeAccounts(rows, typed), failed };
}

function toHomeAccounts(rows: Rows, typed: TypedAmounts | null) {
  return {
    accounts: buildHomeAccounts({ ...rows, typed }),
    hiddenAccounts: buildHomeAccounts(rows, { hidden: true }),
    hasAssetOrLiabilityRows: Object.values(rows).some((table) => table.length > 0),
    investmentRows: rows.investments,
  };
}

/** GET /api/v1/home/page (services/home.js). A section that failed is null and named in `errors`. */
type HomeResponse = {
  name: string | null;
  accounts: Record<(typeof TABLES)[number][0], Row[]> | null;
  equity: Row[] | null;
  typed: TypedAmounts | null;
  history: PackedHistory | null;
  spending: HomeSpending | null;
  score: Record<string, unknown> | null;
  estimates: HomeEstimates | null;
  budget: HomeBudgetSummary | null;
  goals: { count: number; newest: HomeGoal[] } | null;
  family: HomeFamily | null;
  errors: string[];
};

/** Null when Home can't be read at all; every section then shows as failed. */
async function fetchHome(): Promise<Partial<HomeResponse> | null> {
  try {
    const response = await fetch(`/api/v1/home/page?today=${isoDay(new Date())}`, { credentials: "include" });
    if (response.status === 401) handleUnauthenticated();
    return response.ok ? await response.json() as HomeResponse : null;
  } catch {
    return null;
  }
}

/** Everything the Home page reads, from one request. */
export function useHomeData() {
  const [data, setData] = useState<HomeData>({
    name: "", accounts: [], hiddenAccounts: [], goals: null, goalCount: 0, hasAssetOrLiabilityRows: false, investmentRows: [], snapshots: [], spending: null, score: null, estimates: null, budget: null, family: null,
    errors: {}, loading: true, refreshedAt: null,
  });

  const load = useCallback(async () => {
    setData((d) => ({ ...d, loading: true }));
    const [user, response] = await Promise.all([supabase.auth.getUser(), fetchHome()]);
    const home = response ?? {};
    const email = user.data.user?.email ?? "";
    const acc = home.accounts
      ? toHomeAccounts({ ...home.accounts, other: [...home.accounts.other, ...(home.equity ?? [])] }, home.typed ?? null) : null;
    setData({
      name: home.name || (email ? email.split("@")[0] : ""),
      accounts: acc?.accounts ?? [],
      hiddenAccounts: acc?.hiddenAccounts ?? [],
      goals: home.goals?.newest ?? [],
      goalCount: home.goals?.count ?? 0,
      hasAssetOrLiabilityRows: acc?.hasAssetOrLiabilityRows ?? false,
      investmentRows: acc?.investmentRows ?? [],
      snapshots: unpackHistory(home.history),
      spending: home.spending ?? null,
      budget: home.budget ?? null,
      score: home.score ? toMaalScore(home.score) : null,
      estimates: home.estimates ?? null,
      family: home.family ?? null,
      errors: {
        goals: !home.goals,
        accounts: !acc || !home.typed,
        history: !home.history,
        spending: !home.spending,
        score: !home.score,
        estimates: !home.estimates,
        budget: !response || home.errors?.includes("budget"),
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
