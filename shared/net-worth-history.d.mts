/** Changes from day to day, comma-separated: whole cents, and days for `days`. */
export type PackedHistory = { from: string | null; days: string; netWorth: string; assets: string; investments: string; debts: string };
export type HistoryDay = { date: string; netWorth: number; assets: number; investments: number; debts: number };
export function packHistory(days: Array<{ date: string | Date } & Record<string, unknown>>): PackedHistory;
export function unpackHistory(packed: PackedHistory | null | undefined): HistoryDay[];
