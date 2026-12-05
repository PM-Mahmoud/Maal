// Types for shared/hecs-tracker.mjs (HEL-209 HECS-HELP tracker maths).
declare module "*hecs-tracker.mjs" {
  type HecsRules = { minThreshold: number; band1To: number; band1Rate: number; band2Rate: number; tenPercentAbove: number; topRate: number; indexationRate: number };
  export type HecsBand = "below" | "band1" | "band2" | "tenPercent";
  export type HecsTracker = {
    fy: string;
    balance: number;
    indexation: { date: string; rate: number; amount: number; balanceAfter: number };
    repayment: { income: number; amount: number; band: HecsBand; minThreshold: number; band1To: number; band1Rate: number; band2Rate: number; tenPercentAbove: number; topRate: number };
    payoff: { fy: string | null; years: number | null; totalRepaid: number; horizonYears: number; indexationRate: number; incomeGrowth: number };
  };
  export const PAYOFF_HORIZON_YEARS: number;
  export function nextIndexationDate(asOf: string): string;
  export function repaymentBand(income: number, rules: HecsRules): HecsBand;
  export function computeHecsTracker(input: {
    balance: number;
    income: number;
    asOf: string;
    incomeGrowth?: number;
    getConstants: (date: string) => { fy: string; hecs: HecsRules };
    computeHecsRepayment: (income: number, balance: number, date: string) => { annualRepayment: number };
  }): HecsTracker;
}
