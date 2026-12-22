export const HOME_SAMPLE: {
  assets: { super: number; investments: number; cash: number };
  spending: {
    budget: number;
    categories: { name: string; amount: number; colour: string }[];
    bill: { name: string; due: string; amount: number };
  };
  portfolio: { name: string; amount: number; pct: number; shade: number }[];
  equity: { granted: number; perQuarter: number; quarters: number; vestedQuarters: number; next: string };
  hecs: { balance: number; income: number; yearly: number; years: number; extraMonthly: number; yearsWithExtra: number };
  zakat: { lines: { name: string; counted: number; zakat: number }[]; total: number; due: string; reminder: string };
};
