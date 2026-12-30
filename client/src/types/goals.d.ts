// Types for shared/goals.mjs (pure Goals page maths, Figma page 25).
declare module "*goals.mjs" {
  type G = Record<string, any>;
  export type StatusKey = "reached" | "on_track" | "behind" | "no_date" | "tracking" | "missing" | "not_started";
  export type GoalStatus = { key: StatusKey; projected: Date | null; need: number | null };
  export type PlanPart = { id: unknown; name: string; amount: number };
  export type Milestone = { pct: number; amount: number; reached: boolean; est: Date | null };
  export type Point = { date: string; value: number };
  export type Suggestion = { id: string; kind: string; title: string; text: string; amount?: number };
  export function toDate(v: unknown): Date | null;
  export function addMonths(date: Date, n: number): Date;
  export function monthsBetween(from: Date, to: Date): number;
  export function isPayoff(goal: G | null | undefined): boolean;
  export function isSavingsGoal(goal: G | null | undefined): boolean;
  export function isMarketGoal(goal: G | null | undefined): boolean;
  export function isActive(goal: G | null | undefined): boolean;
  export function leftToGo(goal: G | null | undefined): number;
  export function monthlyRate(goal: G | null | undefined, today?: Date): number | null;
  export function projectedDate(goal: G | null | undefined, today?: Date): Date | null;
  export function neededMonthly(goal: G | null | undefined, today?: Date): number | null;
  export type GoalPlan = { monthly: number; months: number; date: Date };
  export function canPlan(goal: G | null | undefined, today?: Date): boolean;
  export function planForMonthly(goal: G, monthly: number, today?: Date): GoalPlan | null;
  export function planForMonth(goal: G, date: Date | string, today?: Date): GoalPlan | null;
  export function planBounds(goal: G, today?: Date): { start: number; min: number; max: number; step: number };
  export function goalStatus(goal: G | null | undefined, today?: Date): GoalStatus;
  export function monthlyPlan(goals: G[], savings: number): { parts: PlanPart[]; assigned: number; savings: number; unassigned: number };
  export function goalsSummary(goals: G[], today?: Date): { active: number; onTrack: number; behind: number; saved: number; planned: number };
  export function goalsOnAccount(goals: G[], key: string, exceptId?: string | null): G[];
  export function defaultAccount<T extends { key: string }>(accounts: T[], goals: G[]): T | null;
  export function isPastDue(goal: G | null | undefined, today?: Date): boolean;
  export function averageFullMonths(rows: { key: string; expenses: number }[], firstDay: string | null, lastDay: string | null, currentKey?: string | null): number;
  export function goalMilestones(goal: G, today?: Date): Milestone[];
  export function progressSeries(goal: G, today?: Date, history?: Point[] | null): { past: Point[]; projected: Point[] };
  export function emergencyTarget(monthlyExpenses: number, months?: number): number;
  export function goalSuggestions(goals: G[], ctx?: { unassigned?: number; monthlyExpenses?: number; debts?: { name: string; balance: number }[] }): Suggestion[];
}
