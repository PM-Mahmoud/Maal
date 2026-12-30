// Types for shared/typed-money.mjs, shared/manual-account.mjs and shared/debt-kind.mjs.
declare module "*debt-kind.mjs" {
  export type DebtBucket = "hecs" | "mortgage" | "creditCards" | "loans" | "otherDebts";
  export function debtKind(debt: { kind?: unknown; label?: unknown }): DebtBucket;
}
declare module "*typed-money.mjs" {
  export const MAX_TYPED_MONEY: number;
  export function readMoney(raw: unknown): number | null | undefined;
  export function checkMoney(raw: unknown, opts?: { label?: string; required?: boolean; allowNegative?: boolean }): { value: number | null; error: string | null };
  export function maskMoney(text: string): string;
}
declare module "*manual-account.mjs" {
  export type ManualEntryInput = {
    kind: string; name: string; amount: string; startDate: string; includeInNetWorth: boolean;
    accountType?: string; propertyType?: string; debtType?: string; owner?: string; detail?: string; institution?: string;
    address?: string;
    homeLoan?: string;
  };
  export function canBeOverdrawn(kind: string, accountType?: string): boolean;
  export function manualEntry(input: ManualEntryInput, amountLabel?: string):
    { error: string } | { error?: undefined; table: string; body: Record<string, unknown> };
}
