export const HOME_SAMPLE: {
  assets: { super: number; investments: number; cash: number };
  spending: {
    budget: number;
    categories: { name: string; amount: number; colour: string }[];
    bill: { name: string; dueInDays: number; amount: number };
  };
  portfolio: { name: string; amount: number; pct: number; shade: number }[];
  equity: { granted: number; perQuarter: number; quarters: number; vestedQuarters: number };
  hecs: { balance: number; income: number; yearly: number; years: number; extraMonthly: number; yearsWithExtra: number };
  zakat: { lines: { name: string; counted: number; zakat: number }[]; total: number };
  score: {
    total: number; change: number; parts: { name: string; points: number }[];
    member: { age: number; incomeProtection: boolean; will: boolean; attorney: boolean };
  };
  willSteps: string[];
};
export function sampleDates(today?: Date): { zakatDue: string; zakatReminder: string; nextVest: string };
