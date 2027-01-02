export const HOME_MONTHS: number;
export type HomeSpending = {
  total: number;
  /** Against a usual month by today; null until there is a full month. */
  usual: number | null;
  comparison: ReturnType<typeof import("./home-accounts.mjs").monthToDateComparison>;
  /** Oldest first. */
  months: Array<{ key: string; year: number; month: number; expenses: number }>;
};
export function homeSpending(rows: unknown[], today?: Date, excluded?: string[]): HomeSpending;
