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
  export type ClosureRow = { account_key?: string; table: string; id: string | number; closed_on: string };
  export function closureAccountId(closure: ClosureRow | null | undefined): string | null;
  export function closureFor<C extends ClosureRow>(account: { id: string } | null | undefined, closures: C[] | null | undefined): C | null;
  export function splitClosedAccounts<A extends { id: string }>(hiddenAccounts: A[], closures: ClosureRow[] | null | undefined): { closed: { account: A; closedOn: string }[]; hidden: A[] };
  export function closedOnLabel(iso: string | null | undefined): string;
}
