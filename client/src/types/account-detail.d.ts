// Types for shared/account-detail.mjs (Accounts page helpers).
declare module "*account-detail.mjs" {
  import type { HomeAccount, SeriesPoint, HomeRange } from "*home-accounts.mjs";
  export type AccountKind = "cash" | "investment" | "super" | "property" | "debt" | "other";
  export const KIND_TABLES: Record<AccountKind, string>;
  export function accountParam(id: string): string;
  export function parseAccountParam(param: string): { kind: AccountKind; table: string; rowId: string; id: string } | null;
  export function accountTypeLabel(account: Partial<HomeAccount> | null | undefined): string;
  export function ownerLabel(owner: string | null | undefined, names?: { me?: string; partner?: string }): string | null;
  export function accountSubtitle(account: Partial<HomeAccount>, names?: { me?: string; partner?: string }): string;
  export function isManual(account: Partial<HomeAccount> | null | undefined): boolean;
  export function spendingKey(account: Partial<HomeAccount> | null | undefined): string | null;
  export function balanceChange(series: SeriesPoint[], range: HomeRange, liveBalance: number, now?: Date): { points: SeriesPoint[]; change: number; pct: number | null };
}
