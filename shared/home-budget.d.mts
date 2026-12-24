export type HomeBudgetSummary = {
  budget: number;
  spent: number;
  /** Bills still due this month, when the member counts them; otherwise 0. */
  upcoming: number;
  /** spent + upcoming: what the card measures against the budget. */
  used: number;
  overBudget: Array<{ group: string; over: number }>;
};

export function homeBudgetSummary(input: {
  transactions: unknown[];
  budgets: Array<{ category_group: string | null; monthly_amount: number }>;
  total: number;
  excluded?: string[];
  recurring?: unknown[];
  includeUpcoming?: boolean;
  today?: Date;
}): HomeBudgetSummary | null;
