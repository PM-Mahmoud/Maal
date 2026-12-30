// Types for shared/home-accounts.mjs (pure Home dashboard money math).
declare module "*home-accounts.mjs" {
  export type HomeCategory = "cash" | "investments" | "super" | "other" | "debts";
  export type HomeAccountKind = "cash" | "investment" | "super" | "property" | "debt" | "other";
  export type HomeAccount = {
    id: string;
    historyKey: string;
    kind: HomeAccountKind;
    name: string;
    institution: string | null;
    categories: Record<HomeCategory, number>;
    balance: number;
    reference?: string | null;
    subtype?: string | null;
    source?: string | null;
    updatedAt?: string | null;
    owner?: string | null;
    accountReference?: string | null;
    returnPct?: number | null;
  };
  export type HomeTotals = Record<HomeCategory, number> & { netWorth: number };
  export type SeriesPoint = { date: string; value: number };
  export type HomeRange = "1W" | "1M" | "3M" | "6M" | "YTD" | "1Y" | "ALL";
  export type ChangeTone = "good" | "bad" | "flat";
  type Row = Record<string, unknown>;

  export type TypedAmounts = { cash: number; investments: number; super: number; home: number; homeLoan: number; debt: number; hecs: number };
  export const TYPED_EDIT: Record<string, string | null>;
  export function isTyped(account: Pick<HomeAccount, "id">): boolean;
  export const RANGES: HomeRange[];
  export function buildHomeAccounts(rows: {
    cash?: Row[]; investments?: Row[]; super?: Row[]; properties?: Row[]; debts?: Row[]; other?: Row[]; typed?: TypedAmounts | null; profileHecs?: number | string | null;
  }, opts?: { hidden?: boolean }): HomeAccount[];
  export function hasPartnerAccounts(accounts: HomeAccount[]): boolean;
  export function accountsFor(accounts: HomeAccount[], who?: "me" | "both"): HomeAccount[];
  export function filteredTotals(accounts: HomeAccount[], selectedIds?: string[] | null): HomeTotals;
  export function isPartialSelection(accounts: HomeAccount[], selectedIds: string[] | null): boolean;
  export function filteredSeries(
    snapshots: Array<{ date: string; netWorth: number; assets: number; cash: number; investments: number; super: number; debts: number }>,
    accounts: HomeAccount[],
    selectedIds?: string[] | null,
    accountHistory?: SeriesPoint[],
  ): SeriesPoint[];
  export function rangeStart(range: HomeRange, now?: Date): string | null;
  export function rangePhrase(range: string, points?: Array<{ date: string }>, now?: Date): string;
  export function sliceSeries(series: SeriesPoint[], range: HomeRange, now?: Date): SeriesPoint[];
  export function changeTone(change: number, opts?: { favourable?: "up" | "down" }): ChangeTone;
  export function seriesChange(series: Array<{ value: number }>): { change: number; pct: number | null };
  export function holdingReturn(value: unknown, costBasis: unknown): { gain: number | null; pct: number | null };
  export function monthSpending(
    transactions: Array<Record<string, unknown>>,
    year: number,
    month: number,
    today?: Date,
    excluded?: string[],
  ): { total: number; byDay: Array<number | null> };
  export function spendingHeat(amount: unknown): 0 | 1 | 2 | 3 | 4;
  export function monthToDateComparison(
    transactions: Array<Record<string, unknown>>,
    today?: Date,
    excluded?: string[],
  ): { current: number; previous: number; difference: number; previousMonth: number; previousYear: number; hasPrevious: boolean };
  export type AccountGroup = { key: string; kind: "institution" | HomeAccountKind; name: string; accounts: HomeAccount[]; total: number };
  export function groupAccounts(accounts: HomeAccount[], mode?: "institution" | "type"): AccountGroup[];
  export type SitsRow = { key: string; label: string; value: number; pct: number };
  export function whereItSits(accounts: HomeAccount[]): { assetsTotal: number; assets: SitsRow[]; debtsTotal: number; debts: SitsRow[] };
}
