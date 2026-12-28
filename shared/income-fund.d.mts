export const FACTS_AS_AT: string;
export const FUND_FACTS: {
  targetPa: number; minimum: number; topUpMinimum: number; noticeDays: number; earlyFeePct: number; earlyFeeMonths: number;
  managementFee: string; performanceFee: string; incomeDays: string; joinFromDay: number;
};
export const MONTH_STEPS: readonly { from: number; to: number; text: string }[];
export function sydneyDate(now?: Date): string;
export function daysInMonth(iso: string): number;
export function monthStep(iso: string): 0 | 1 | 2;
export function stepDates(iso: string): [string, string, string];
export function monthName(iso: string): string;
export function shortMonth(ym: string): string;
export function longDate(iso: string): string;
export function shortDate(iso: string, withYear?: boolean): string;
export function daysBetween(a: string, b: string): number;
export function annualise(gain: number, invested: number, days: number): number | null;
export type RawHolding = {
  asAt: string; startDate: string; invested: number | string; value: number | string;
  unitsHeld?: number | string; unitPrice?: number | string; unitPriceDate?: string;
  incomePaid?: number | string; reinvested?: number | string; incomeAccount?: string | null;
  months?: { month: string; value: number | string; income: number | string }[];
};
export type HoldingSummary = {
  asAt: string; startDate: string; invested: number; value: number; growth: number; totalGain: number;
  incomePaid: number; reinvested: number; incomeTotal: number; totalReturnPa: number | null; incomeReturnPa: number | null;
  unitsHeld: number; unitPrice: number; unitPriceDate: string; incomeAccount: string | null;
  months: { month: string; value: number; income: number }[];
};
export function summariseHolding(holding: RawHolding | null | undefined): HoldingSummary | null;
export function chartScale(values: number[], steps?: number): { min: number; max: number; step: number };
export function safeHttpsUrl(v: unknown): string | null;
export const WAITLIST_SERVICES: readonly ("tax" | "financial-planner" | "credit-score")[];
