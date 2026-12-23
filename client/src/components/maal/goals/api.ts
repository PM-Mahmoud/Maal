// Goals page (Figma page 25): typed calls and the data hook.
//   GET  /api/v1/goals?all=1        every goal (archived too) with live progress
//   GET  /api/v1/goals/context      accounts with live balances + totals
//   POST /api/v1/goals              create (or update with id)
//   PATCH/DELETE /api/v1/goals/:id  change or delete one goal
// Progress is derived server-side (lib/goal-progress.js, tested); the page
// maths (status, plan, milestones) is shared/goals.mjs (tested).
import { useCallback, useEffect, useMemo, useState } from "react";
import { getSettingsProfile } from "@/components/maal/settings/api";
import { averageMonthlyIncome, savingsTarget } from "../../../../../shared/spending-breakdown.mjs";
import { averageFullMonths } from "../../../../../shared/goals.mjs";
import { monthlyCashFlow, shiftMonth, txnDay } from "../../../../../shared/spending-overview.mjs";
import { useBreakdownData } from "../spending/breakdown/useBreakdownData";

export type Owner = "me" | "partner" | "shared";
export type SourceType = "manual" | "net_worth" | "cash" | "super" | "investments" | "debts" | "account" | "category";

export type Goal = {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  source_type: SourceType;
  source_ref: string | null;
  target_amount: number;
  current_amount: number;
  baseline_amount: number;
  target_date: string | null;
  owner: Owner;
  monthly_amount: number | null;
  show_in_forecast: boolean;
  archived: boolean;
  archived_at: string | null;
  reached: boolean;
  reached_at: string | null;
  progress_pct: number;
  /** The account this goal follows has been removed. */
  source_missing?: boolean;
  created_at: string;
};

export type GoalAccount = { key: string; kind: "cash" | "debt"; name: string; institution: string | null; type: string | null; balance: number; owner: string | null };
export type GoalContext = {
  accounts: GoalAccount[];
  totals: { cash: number; investments: number; super: number; debts: number; net_worth: number };
  hasAccounts: boolean;
};

export type GoalInput = Partial<Pick<Goal,
  "name" | "category" | "source_type" | "source_ref" | "target_amount" | "current_amount" | "target_date" |
  "owner" | "monthly_amount" | "show_in_forecast">> & { archived?: boolean; reached?: boolean };

export const GOALS_CHANGED_EVENT = "maal:goals-changed";

async function read<T>(r: Response, fallback: string): Promise<T> {
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error((body && body.error) || fallback);
  return body as T;
}
const send = (method: string, body?: unknown): RequestInit => ({
  method, credentials: "include",
  headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

function changed() { window.dispatchEvent(new Event(GOALS_CHANGED_EVENT)); }

export async function fetchGoals(): Promise<Goal[]> {
  const r = await fetch("/api/v1/goals?all=1", { credentials: "include" });
  const j = await read<unknown>(r, "Your goals couldn’t load.");
  return Array.isArray(j) ? (j as Goal[]).map((g) => ({ ...g, id: String(g.id) })) : [];
}

export async function fetchGoalContext(): Promise<GoalContext> {
  const r = await fetch("/api/v1/goals/context", { credentials: "include" });
  return read<GoalContext>(r, "Your accounts couldn’t load.");
}

export async function createGoal(input: GoalInput): Promise<Goal> {
  const g = await read<Goal>(await fetch("/api/v1/goals", send("POST", input)), "We couldn’t create that goal.");
  changed();
  return { ...g, id: String(g.id) };
}

export async function updateGoal(id: string, input: GoalInput): Promise<Goal> {
  const g = await read<Goal>(await fetch(`/api/v1/goals/${encodeURIComponent(id)}`, send("PATCH", input)), "We couldn’t save that.");
  changed();
  return { ...g, id: String(g.id) };
}

/** `keepalive` lets the request finish while the page is closing. */
export async function deleteGoal(id: string, { keepalive = false } = {}): Promise<void> {
  await read(await fetch(`/api/v1/goals/${encodeURIComponent(id)}`, { ...send("DELETE"), keepalive }), "We couldn’t delete that goal.");
  changed();
}

export type OwnerNames = { me: string; partner: string | null };

/**
 * Everything the Goals page and goal detail read: goals, accounts, owner
 * names, and from Spending the Budget savings target, average monthly
 * expenses and the transactions (category activity).
 */
export function useGoalsData() {
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [error, setError] = useState(false);
  const [ctx, setCtx] = useState<GoalContext | null>(null);
  const [names, setNames] = useState<OwnerNames>({ me: "You", partner: null });
  const spending = useBreakdownData();

  const reload = useCallback(async () => {
    try {
      const [g, c] = await Promise.all([fetchGoals(), fetchGoalContext().catch(() => null)]);
      setGoals(g); setError(false);
      if (c) setCtx(c);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    const on = () => { void reload(); };
    window.addEventListener(GOALS_CHANGED_EVENT, on);
    return () => window.removeEventListener(GOALS_CHANGED_EVENT, on);
  }, [reload]);
  useEffect(() => {
    getSettingsProfile().then((p) => {
      setNames({ me: (p.display_name || "You").split(" ")[0], partner: p.partner?.name ? p.partner.name.split(" ")[0] : null });
    }).catch(() => {});
  }, []);

  const today = useMemo(() => new Date(), []);
  const budget = useMemo(() => {
    const overall = spending.budgets.find((b) => !b.category_group);
    const income = averageMonthlyIncome(spending.transactions, today, 3);
    const amount = overall ? Number(overall.monthly_amount) : 0;
    const prev = shiftMonth(today.getFullYear(), today.getMonth(), 1);
    const rows = monthlyCashFlow(spending.transactions, prev.year, prev.month, 3, spending.settings?.excluded_groups);
    const firstDay = spending.transactions.reduce<string | null>((min, t) => { const d = txnDay(t); return d && (!min || d < min) ? d : min; }, null);
    const expenses = averageFullMonths(rows, firstDay);
    return {
      set: !!overall,
      savings: overall ? savingsTarget(income, amount).savings : 0,
      expenses,
    };
  }, [spending.budgets, spending.transactions, spending.settings, today]);

  return {
    goals, error, ctx, names, reload, today,
    savings: budget.savings, budgetSet: budget.set, monthlyExpenses: budget.expenses,
    transactions: spending.transactions, categories: spending.custom, spendingLoading: spending.loading,
    reloadCategories: spending.reloadCategories,
  };
}

export type GoalsData = ReturnType<typeof useGoalsData>;

/** Active goals only (Home, Budget, onboarding checklist): GET /api/v1/goals. */
export async function listActiveGoals(): Promise<Goal[]> {
  const r = await fetch("/api/v1/goals", { credentials: "include" });
  const j = await read<unknown>(r, "Your goals couldn’t load.");
  return Array.isArray(j) ? (j as Goal[]) : [];
}
