// Types for shared/spending-budget.mjs (pure Spending › Budget maths).
declare module "*spending-budget.mjs" {
  export type GoalPart = { id: unknown; name: string; amount: number; need: number };
  export type OutlookMonth = { key: string; year: number; month: number; income: number; expenses: number; balance: number; projected: boolean };
  export function monthsUntil(date: string | null | undefined, today?: Date): number | null;
  export function goalSplit(goals: unknown[], savings: number, today?: Date): { parts: GoalPart[]; unassigned: number; over: number; total: number };
  export function monthElapsedPct(today?: Date): number;
  export function cashOutlook(input: { history: Array<{ key: string; year: number; month: number; income: number; expenses: number }>; cashToday: number; monthlyIncome: number; monthlyBudget: number; ahead?: number }): { months: OutlookMonth[]; cashToday: number; cashEnd: number; change: number; monthlySavings: number };
  export function budgetPace(input: { spent: number; budget: number; today?: Date }): { usedPct: number; elapsedPct: number; status: "under" | "ahead" | "over" } | null;
}
